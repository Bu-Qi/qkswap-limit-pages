// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface IQFToken {
    function balanceOf(address owner) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}
interface IQFFactory {
    function getPair(address a, address b) external view returns (address);
}
interface IQFPair {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function getReserves() external view returns (uint112, uint112, uint32);
    function swap(uint256 out0, uint256 out1, address to, bytes calldata data) external;
}

/// @notice One direct QKSwap pair. Settlement is always in USDT or WQKI.
/// When both are present USDT wins in both directions.
/// Neither the operator nor the maker can redirect another account's credit.
contract QKSwapUnifiedOrders {
    struct Order {
        address maker;
        address tokenIn;
        address tokenOut;
        address referrer;
        uint128 amountIn;  // exact total wallet debit
        uint128 minOut;    // total minimum wallet credit AFTER taxes and service fees
        uint128 minFill;
        uint48 deadline;
        uint128 salt;
    }
    struct Progress {
        uint136 status;    // 0 unused, 1 done, 2 cancelled, else remaining + 2
        uint16 carry;      // sum of quote bases modulo 500, for cumulative rounding
    }

    // One storage slot per quote, including the platform's portion of the debt.
    // Every cast below is bounded by the total debt check in _credit.
    struct Ledger { uint128 owed; uint128 platform; }

    address public immutable factory;
    address public immutable executor;
    address public immutable treasury;
    address public immutable usdt;
    address public immutable wqki;
    mapping(bytes32 => Progress) private progress;
    mapping(address token => mapping(address beneficiary => uint256)) private rewards;
    mapping(address token => Ledger) private accounts;
    uint256 private unlocked = 1;

    event OrderPlaced(bytes32 indexed id, address indexed maker, address indexed referrer, Order order);
    event OrderCancelled(bytes32 indexed id, uint256 remaining);
    // Distinct topic from the V2 sell-side event. reward is INCLUDED in fee.
    event OrderFilled(bytes32 indexed id, address indexed feeToken, uint256 part,
        uint256 remaining, uint256 netOut, uint256 quoteBase, uint256 fee, uint256 reward);
    event Claimed(address indexed token, address indexed beneficiary, uint256 amount);
    error InvalidOrder();
    error Unauthorized();
    error InvalidPair();
    error Stale();
    error BelowLimit();
    error Expired();
    error InvalidPart();
    error TransferFailed();
    error NothingToClaim();
    error Locked();

    modifier lock() {
        if (unlocked != 1) revert Locked();
        unlocked = 2;
        _;
        unlocked = 1;
    }

    constructor(address factory_, address executor_, address treasury_,
                address usdt_, address wqki_) {
        if (factory_.code.length == 0 ||
            usdt_.code.length == 0 || wqki_.code.length == 0 ||
            usdt_ == wqki_ ||
            executor_ == address(0) || treasury_ == address(0) ||
            treasury_ == address(this) ||
            treasury_ == usdt_ || treasury_ == wqki_ || treasury_ == factory_)
            revert InvalidOrder();
        factory = factory_;
        executor = executor_;
        treasury = treasury_;
        usdt = usdt_;
        wqki = wqki_;
    }

    function orderId(Order calldata o) public view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this), o));
    }

    function state(bytes32 id) external view returns (uint256) { return progress[id].status; }
    function feeCarry(bytes32 id) external view returns (uint16) { return progress[id].carry; }

    function totalOwed(address token) external view returns (uint256) { return accounts[token].owed; }
    function claimable(address token, address beneficiary) public view returns (uint256) {
        return beneficiary == treasury ? accounts[token].platform : rewards[token][beneficiary];
    }

    function _isQuote(address t) private view returns (bool) { return t == usdt || t == wqki; }

    /// @dev The same resolver is used at placement, execution and by the UI.
    function feeTokenFor(address a, address b) public view returns (address) {
        if (a == b || a == address(this) || b == address(this) ||
            a.code.length == 0 || b.code.length == 0) revert InvalidPair();
        if (a == usdt || b == usdt) return usdt;
        if (a == wqki || b == wqki) return wqki;
        revert InvalidPair();
    }

    function placeOrder(Order calldata o) external lock returns (bytes32 id) {
        if (msg.sender != o.maker) revert Unauthorized();
        if (o.minOut == 0 || o.deadline <= block.timestamp || o.minFill > o.amountIn ||
            o.minFill == 0 || o.referrer == o.maker || o.referrer == address(this) ||
            o.referrer == o.tokenIn || o.referrer == o.tokenOut ||
            _isQuote(o.referrer) || o.referrer == factory)
            revert InvalidOrder();
        address quote = feeTokenFor(o.tokenIn, o.tokenOut);
        if (o.tokenIn == quote && o.minFill < _minBase(o.referrer)) revert InvalidPart();
        _pair(o);
        id = orderId(o);
        if (progress[id].status != 0) revert Stale();
        progress[id].status = uint136(o.amountIn) + 2;
        emit OrderPlaced(id, o.maker, o.referrer, o);
    }

    function cancelOrder(Order calldata o) external lock {
        if (msg.sender != o.maker) revert Unauthorized();
        bytes32 id = orderId(o);
        uint256 saved = progress[id].status;
        if (saved <= 2) revert Stale();
        progress[id] = Progress(2, 0);
        emit OrderCancelled(id, saved - 2);
    }

    function _minBase(address referrer) private pure returns (uint256) {
        return referrer == address(0) ? 100 : 500;
    }

    // All amounts are in quote atoms. floor(total/100) and floor(total/500)
    // are charged incrementally. Using a residue avoids storing unbounded sums.
    function _fees(uint256 base, uint256 carry, address referrer)
        private pure returns (uint256 fee, uint256 reward, uint16 next)
    {
        if (base < _minBase(referrer)) revert InvalidPart();
        uint256 sum = base + carry;
        fee = sum / 100 - carry / 100;
        reward = referrer == address(0) ? 0 : sum / 500;
        next = uint16(sum % 500);
    }

    function fillOrder(Order calldata o, uint128 part, uint128 expectedRemaining)
        external lock returns (uint256 netOut)
    {
        if (msg.sender != executor) revert Unauthorized();
        if (block.timestamp > o.deadline) revert Expired();
        bytes32 id = orderId(o);
        Progress memory p = progress[id];
        if (expectedRemaining == 0 || p.status != uint256(expectedRemaining) + 2) revert Stale();
        if (part > expectedRemaining || part < o.minFill) revert InvalidPart();
        uint256 left = expectedRemaining - part;
        if (left != 0 && left < o.minFill) revert InvalidPart();

        address quote = feeTokenFor(o.tokenIn, o.tokenOut);
        bool sell = o.tokenOut == quote;
        uint256 vault = _bal(quote, address(this));
        Ledger memory ledger = accounts[quote];
        if (vault < ledger.owed) revert TransferFailed();
        uint256 beforeIn = _bal(o.tokenIn, o.maker);
        uint256 beforeOut = _bal(o.tokenOut, o.maker);
        uint256 base;
        uint256 expectedOut;
        uint256 fee;
        uint256 reward;
        uint16 next;

        if (sell) {
            // Exactly one maker -> pool asset transfer, including its own tax.
            // The pool sends the quote to us. Keep only this fill's service fee.
            base = _swap(o, part, address(this));
            if (_bal(quote, address(this)) != vault + base) revert TransferFailed();
            (fee, reward, next) = _fees(base, p.carry, o.referrer);
            _send(quote, o.maker, base - fee);
        } else {
            // The order includes the quote fee. The pool sends the taxed asset
            // directly to the maker, never to this contract or the beneficiaries.
            base = part;
            (fee, reward, next) = _fees(base, p.carry, o.referrer);
            _pull(quote, o.maker, address(this), fee);
            expectedOut = _swap(o, base - fee, o.maker);
        }
        if (_bal(o.tokenIn, o.maker) + part != beforeIn ||
            _bal(quote, address(this)) != vault + fee) revert TransferFailed();
        uint256 afterOut = _bal(o.tokenOut, o.maker);
        if (afterOut <= beforeOut) revert BelowLimit();
        netOut = afterOut - beforeOut;
        if (sell && netOut != base - fee) revert TransferFailed();
        // The USDT -> WQKI leg also pays out a standard settlement token.
        if (!sell && _isQuote(o.tokenOut) && netOut != expectedOut) revert TransferFailed();
        if (netOut < (uint256(o.minOut) * part + o.amountIn - 1) / o.amountIn) revert BelowLimit();

        progress[id] = left == 0 ? Progress(1, 0) : Progress(uint136(left + 2), next);
        _credit(ledger, quote, o.referrer, fee, reward);
        emit OrderFilled(id, quote, part, left, netOut, base, fee, reward);
    }

    function _credit(Ledger memory ledger, address token, address referrer,
                     uint256 fee, uint256 reward) private {
        uint256 owed = uint256(ledger.owed) + fee;
        if (owed > type(uint128).max) revert TransferFailed();
        uint256 forOthers = referrer == treasury ? 0 : reward;
        accounts[token] = Ledger(uint128(owed), uint128(uint256(ledger.platform) + fee - forOthers));
        if (forOthers != 0) rewards[token][referrer] += forOthers;
    }

    /// @notice Withdraw all of msg.sender's credit for one currency to msg.sender.
    /// A failed claim cannot affect trades or other payees. There is no sweep.
    function claim(address token) external lock returns (uint256 amount) {
        if (!_isQuote(token)) revert InvalidPair();
        Ledger memory ledger = accounts[token];
        amount = msg.sender == treasury ? ledger.platform : rewards[token][msg.sender];
        if (amount == 0) revert NothingToClaim();
        uint256 vault = _bal(token, address(this));
        uint256 beforeUser = _bal(token, msg.sender);
        if (vault < ledger.owed) revert TransferFailed();
        if (msg.sender == treasury) ledger.platform = 0;
        else delete rewards[token][msg.sender];
        ledger.owed = uint128(uint256(ledger.owed) - amount);
        accounts[token] = ledger;
        _send(token, msg.sender, amount);
        if (_bal(token, address(this)) + amount != vault ||
            _bal(token, msg.sender) != beforeUser + amount) revert TransferFailed();
        emit Claimed(token, msg.sender, amount);
    }

    function _pair(Order calldata o) private view returns (IQFPair pair, bool sell0) {
        address a = IQFFactory(factory).getPair(o.tokenIn, o.tokenOut);
        if (a.code.length == 0 || a == o.referrer || a == treasury ||
            a == o.maker || a == address(this)) revert InvalidPair();
        pair = IQFPair(a);
        address first = pair.token0();
        sell0 = first == o.tokenIn;
        if ((!sell0 && first != o.tokenOut) || pair.token1() != (sell0 ? o.tokenOut : o.tokenIn))
            revert InvalidPair();
    }

    function _swap(Order calldata o, uint256 amount, address to) private returns (uint256 out) {
        (IQFPair pair, bool sell0) = _pair(o);
        uint256 beforePool = _bal(o.tokenIn, address(pair));
        _pull(o.tokenIn, o.maker, address(pair), amount);
        uint256 afterPool = _bal(o.tokenIn, address(pair));
        // Asset tax settlement can update the reserves during transferFrom.
        (uint112 r0, uint112 r1,) = pair.getReserves();
        (uint256 rin, uint256 rout) = sell0 ? (r0, r1) : (r1, r0);
        uint256 start = beforePool > rin ? beforePool : rin;
        if (afterPool <= start || rin == 0 || rout == 0) revert InvalidPair();
        uint256 credit = afterPool - start;
        if (_isQuote(o.tokenIn) && (credit != amount || afterPool != beforePool + amount))
            revert TransferFailed();
        uint256 x = (credit > amount ? amount : credit) * 997;
        out = x * rout / (rin * 1000 + x);
        if (out == 0) revert BelowLimit();
        pair.swap(sell0 ? 0 : out, sell0 ? out : 0, to, "");
    }

    function _bal(address token, address owner) private view returns (uint256) {
        return IQFToken(token).balanceOf(owner);
    }
    function _pull(address token, address from, address to, uint256 n) private {
        _call(token, abi.encodeCall(IQFToken.transferFrom, (from, to, n)));
    }
    function _send(address token, address to, uint256 n) private {
        _call(token, abi.encodeCall(IQFToken.transfer, (to, n)));
    }
    function _call(address token, bytes memory payload) private {
        (bool ok, bytes memory data) = token.call(payload);
        if (!ok || (data.length != 0 && (data.length != 32 || !abi.decode(data, (bool)))))
            revert TransferFailed();
    }
}
