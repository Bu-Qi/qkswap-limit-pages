// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface IToken {
    function balanceOf(address who) external view returns (uint256);
    function transferFrom(address from,address to,uint256 amount) external returns (bool);
}
interface IFactory {
    function getPair(address a,address b) external view returns (address);
}
interface IPair {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function getReserves() external view returns (uint112,uint112,uint32);
    function swap(uint256 a,uint256 b,address recipient,bytes calldata data) external;
}

/// A single QKSwap V2 pair. Only the maker creates or cancels an order.
/// Commit the full terms once; fills supply the identical terms from the event.
contract QKSwapLimitOrders {
    struct Order {
        address maker;
        address tokenIn;
        address tokenOut;
        address referrer;
        uint128 amountIn;   // gross debit, including the service fee
        uint128 minOut;     // minimum net received for this entire amount
        uint128 minFill;    // set equal to amountIn to disallow partial fills
        uint48 deadline;
        uint128 salt;
    }

    address public immutable factory;
    address public immutable executor;
    address public immutable treasury;
    // 0 = never used, 1 = completed, 2 = cancelled, otherwise remaining + 2.
    mapping(bytes32 => uint256) public state;
    uint256 private unlocked = 1;

    event OrderPlaced(bytes32 indexed id,address indexed maker,address indexed referrer,Order order);
    event OrderCancelled(bytes32 indexed id,uint256 remaining);
    event OrderFilled(bytes32 indexed id,uint256 part,uint256 remaining,uint256 netOut,uint256 fee,uint256 reward);
    error InvalidOrder();
    error Unauthorized();
    error InvalidPair();
    error Stale();
    error BelowLimit();
    error Expired();
    error InvalidPart();
    error TransferFailed();
    error Locked();

    modifier lock() {
        if (unlocked != 1) revert Locked();
        unlocked = 2;
        _;
        unlocked = 1;
    }

    constructor(address factory_,address executor_,address treasury_) {
        if (factory_.code.length == 0 || executor_ == address(0) || treasury_ == address(0)
            || treasury_ == address(this)) revert InvalidOrder();
        factory = factory_;
        executor = executor_;
        treasury = treasury_;
    }

    function placeOrder(Order calldata o) external lock returns (bytes32 id) {
        if (msg.sender != o.maker) revert Unauthorized();
        if (o.minOut == 0 || o.deadline <= block.timestamp || o.minFill > o.amountIn ||
            o.minFill < (o.referrer == address(0) ? 100 : 500) ||
            o.referrer == o.maker || o.referrer == address(this) ||
            o.tokenIn == address(0) || o.tokenOut == address(0) || o.tokenIn == o.tokenOut)
            revert InvalidOrder();
        address pair = IFactory(factory).getPair(o.tokenIn,o.tokenOut);
        if (pair == address(0) || pair == o.referrer || pair == treasury || pair == o.maker)
            revert InvalidPair();
        id = keccak256(abi.encode(o));
        if (state[id] != 0) revert Stale();
        state[id] = uint256(o.amountIn) + 2;
        emit OrderPlaced(id,o.maker,o.referrer,o);
    }

    function cancelOrder(Order calldata o) external lock {
        if (msg.sender != o.maker) revert Unauthorized();
        bytes32 id = keccak256(abi.encode(o));
        uint256 saved = state[id];
        if (saved <= 2) revert Stale();
        state[id] = 2;
        emit OrderCancelled(id,saved - 2);
    }

    function fillOrder(Order calldata o,uint128 part,uint128 expectedRemaining)
        external lock returns (uint256 netOut)
    {
        if (msg.sender != executor) revert Unauthorized();
        if (block.timestamp > o.deadline) revert Expired();
        bytes32 id = keccak256(abi.encode(o));
        if (expectedRemaining == 0 || state[id] != uint256(expectedRemaining) + 2) revert Stale();
        if (part > expectedRemaining || part < o.minFill) revert InvalidPart();
        uint256 left = expectedRemaining - part;
        if (left != 0 && left < o.minFill) revert InvalidPart();
        state[id] = left == 0 ? 1 : left + 2;

        // Round cumulative amounts down so extra splits cannot evade fees.
        uint256 sold = o.amountIn - expectedRemaining;
        uint256 fee = (sold + part) / 100 - sold / 100;
        uint256 reward = o.referrer == address(0) ? 0 : (sold + part) / 500 - sold / 500;
        IToken input = IToken(o.tokenIn);
        IToken output = IToken(o.tokenOut);
        uint256 beforeIn = input.balanceOf(o.maker);
        uint256 beforeOut = output.balanceOf(o.maker);
        uint256 retained = o.maker == treasury ? fee - reward : 0;
        if (fee > reward && o.maker != treasury) _pay(input,o.maker,treasury,fee - reward);
        if (reward != 0) _pay(input,o.maker,o.referrer,reward);
        _swap(o,input,part - fee);

        if (input.balanceOf(o.maker) + part - retained != beforeIn) revert TransferFailed();
        uint256 afterOut = output.balanceOf(o.maker);
        if (afterOut <= beforeOut) revert BelowLimit();
        netOut = afterOut - beforeOut;
        // Ceil(minOut * part / amountIn), using full precision for uint128 inputs.
        if (netOut < (uint256(o.minOut) * part + o.amountIn - 1) / o.amountIn) revert BelowLimit();
        emit OrderFilled(id,part,left,netOut,fee,reward);
    }

    function _swap(Order calldata o,IToken input,uint256 netIn) private {
        IPair pair = IPair(IFactory(factory).getPair(o.tokenIn,o.tokenOut));
        address first = pair.token0();
        bool sell0 = first == o.tokenIn;
        if (pair.token1() != (sell0 ? o.tokenOut : o.tokenIn) ||
            (!sell0 && first != o.tokenOut)) revert InvalidPair();
        uint256 beforePool = input.balanceOf(address(pair));
        _pay(input,o.maker,address(pair),netIn);
        uint256 afterPool = input.balanceOf(address(pair));
        (uint112 r0,uint112 r1,) = pair.getReserves();
        (uint256 rin,uint256 rout) = sell0 ? (r0,r1) : (r1,r0);
        // Exclude any pre-existing surplus. Cap by the actual post-tax transfer.
        uint256 base = beforePool > rin ? beforePool : rin;
        if (afterPool <= base || rin == 0 || rout == 0) revert InvalidPair();
        uint256 credited = afterPool - base;
        uint256 adjusted = (credited > netIn ? netIn : credited) * 997;
        uint256 amount = adjusted * rout / (rin * 1000 + adjusted);
        if (amount == 0) revert BelowLimit();
        pair.swap(sell0 ? 0 : amount,sell0 ? amount : 0,o.maker,"");
    }

    function _pay(IToken token,address maker,address recipient,uint256 amount) private {
        (bool ok,bytes memory data) = address(token).call(
            abi.encodeCall(IToken.transferFrom,(maker,recipient,amount))
        );
        if (!ok || (data.length != 0 && !abi.decode(data,(bool)))) revert TransferFailed();
    }
}
