// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface Token {
    function balanceOf(address who) external view returns (uint256);
    function transferFrom(address from, address to, uint256 n) external returns (bool);
}
interface Factory { function getPair(address a, address b) external view returns (address); }
interface Pair {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function getReserves() external view returns (uint112, uint112, uint32);
    function swap(uint256 a, uint256 b, address to, bytes calldata data) external;
}
interface ExtraDebitToken {
    function transfer_fee(address sender, uint256 n) external view returns (uint256);
}

/// Approved EOA makers. One independent executor. No platform balance, fee or withdrawal.
/// A signature commits the maximum wallet cost, the net exchange rate and the size.
/// Sell amounts and progress are denominated in nominal transferFrom units.
contract PrivateLimit {
    struct Order {
        address maker;
        uint64 epoch;
        address tokenIn;
        address tokenOut;
        uint128 sellAmount;
        uint128 maxDebit;
        uint128 minReceive;
        uint128 minPart;
        uint48 deadline;
        uint256 salt;
    }
    struct Execution {
        uint128 part;
        uint128 alreadySold;
        uint256 quoteFloor;
        uint64 lastBlock;
        address[] path;
    }
    bytes32 public constant TYPEHASH = keccak256("Order(address maker,uint64 epoch,address tokenIn,address tokenOut,uint128 sellAmount,uint128 maxDebit,uint128 minReceive,uint128 minPart,uint48 deadline,uint256 salt)");
    bytes32 private constant DOMAIN = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    uint256 private constant HALF_N = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;
    address public immutable admin;
    // Odd epochs grant access. Removing and re-adding never revives old orders.
    mapping(address => uint64) public epoch;
    event Membership(address indexed wallet, bool enabled, uint64 epoch);
    address public immutable executor;
    address public immutable factory;
    address public immutable extraDebitToken;
    mapping(address => mapping(address => bool)) public market;
    mapping(address => bool) public bridge;
    mapping(bytes32 => uint128) public sold;
    mapping(bytes32 => bool) public cancelled;
    mapping(bytes32 => bool) public placed;
    event Placed(bytes32 indexed key, address indexed maker, Order order);
    uint256 private lockState = 1;
    error Access(); error BadMarket(); error Terms(); error BadSignature();
    error Stale(); error BadRoute(); error Busy(); error TransferFailed();
    error DebitExceeded(); error BelowLimit(uint256 debit, uint256 net); error PriceMoved();
    event Cancelled(bytes32 indexed digest);
    event Filled(bytes32 indexed digest, uint128 part, uint128 remaining, uint256 debit, uint256 net, bytes32 route);
    modifier lock() {
        if (lockState != 1) revert Busy();
        lockState = 2;
        _;
        lockState = 1;
    }

    constructor(address manager, address worker, address dexFactory, address usdt,
                address wqki, address luc, address cct, address[] memory initial) {
        if (manager == address(0) || worker == address(0) || worker == manager ||
            dexFactory.code.length == 0 || usdt.code.length == 0) revert BadMarket();
        admin = manager; executor = worker; factory = dexFactory; extraDebitToken = luc;
        address[3] memory coins = [wqki, luc, cct];
        for (uint256 i; i < 3; ++i) {
            address t = coins[i];
            if (t == usdt || t.code.length == 0 || market[t][usdt]) revert BadMarket();
            market[t][usdt] = true; market[usdt][t] = true;
        }
        bridge[wqki] = true;
        if (initial.length != 0) _setMembers(initial,true);
    }
    function allowed(address wallet) public view returns (bool) {
        return epoch[wallet] % 2 == 1;
    }
    function setMembers(address[] calldata wallets, bool enable) external lock {
        if (msg.sender != admin) revert Access();
        _setMembers(wallets,enable);
    }
    function _setMembers(address[] memory wallets, bool enable) private {
        if (wallets.length == 0 || wallets.length > 32) revert Terms();
        for (uint256 i; i < wallets.length; ++i) {
            address who = wallets[i];
            if (who == address(0) || who == executor || who == address(this) ||
                (enable && who.code.length != 0) || allowed(who) == enable) revert Access();
            uint64 generation = ++epoch[who];
            emit Membership(who,enable,generation);
        }
    }
    function digest(Order calldata o) public view returns (bytes32) {
        bytes32 separator = keccak256(abi.encode(DOMAIN, keccak256("QKI Private Limit"),
            keccak256("2"), block.chainid, address(this)));
        return keccak256(abi.encodePacked(hex"1901", separator, keccak256(abi.encode(TYPEHASH, o))));
    }
    function place(Order calldata o) external lock returns (bytes32 key) {
        if (msg.sender != o.maker || !allowed(o.maker) || epoch[o.maker] != o.epoch) revert Access();
        if (!market[o.tokenIn][o.tokenOut]) revert BadMarket();
        if (o.deadline <= block.timestamp || o.salt == 0 || o.sellAmount == 0 ||
            o.minReceive == 0 || o.maxDebit < o.sellAmount || o.minPart == 0 ||
            o.minPart > o.sellAmount || (o.tokenIn != extraDebitToken && o.maxDebit != o.sellAmount))
            revert Terms();
        key = digest(o);
        if (placed[key] || cancelled[key]) revert Stale();
        placed[key] = true;
        emit Placed(key, o.maker, o);
    }
    function cancel(Order calldata o) external lock {
        if (msg.sender != o.maker) revert Access();
        bytes32 key = digest(o);
        cancelled[key] = true;
        emit Cancelled(key);
    }
    function _check(bytes32 key, bytes calldata signature, address maker) private view {
        if (signature.length != 65) revert BadSignature();
        bytes32 r; bytes32 s; uint8 v;
        assembly ("memory-safe") {
            r := calldataload(signature.offset)
            s := calldataload(add(signature.offset, 32))
            v := byte(0, calldataload(add(signature.offset,64)))
        }
        if (uint256(s) > HALF_N || v < 27 || v > 28 || ecrecover(key, v, r, s) != maker)
            revert BadSignature();
    }
    function _pools(address[] calldata path, address maker) private view returns (address[] memory pools) {
        uint256 n = path.length;
        pools = new address[](n-1);
        for (uint256 i; i < n; ++i) {
            for (uint256 j; j < i; ++j) if (path[i] == path[j]) revert BadRoute();
            if (i > 0 && i+1 < n && !bridge[path[i]]) revert BadRoute();
            if (i+1 == n) break;
            address a = path[i]; address b = path[i+1];
            address p = Factory(factory).getPair(a,b);
            if (p.code.length == 0 || p == maker || p == executor || p == address(this)) revert BadRoute();
            address u = Pair(p).token0(); address v = Pair(p).token1();
            if (!((u == a && v == b) || (u == b && v == a))) revert BadRoute();
            for (uint256 j; j < i; ++j) if (pools[j] == p) revert BadRoute();
            pools[i] = p;
        }
    }
    /// When the pair is charged on top of an outgoing transfer, limit the
    /// requested output to keep the pair's total debit within the V2 quote.
    function _outAmount(address token, address pair, uint256 budget) private view returns (uint256) {
        if (token != extraDebitToken) return budget;
        ExtraDebitToken t = ExtraDebitToken(token);
        uint256 fee = t.transfer_fee(pair, budget);
        if (fee == 0) return budget;
        uint256 x = budget * budget / (budget + fee);
        uint256 lo; uint256 hi = budget;
        if (x + t.transfer_fee(pair, x) <= budget) {
            lo = x;
            if (x + 1 + t.transfer_fee(pair, x+1) > budget) return x;
        } else hi = x;
        while (lo + 1 < hi) {
            x = (lo + hi) / 2;
            if (x + t.transfer_fee(pair, x) <= budget) lo = x;
            else hi = x;
        }
        return lo;
    }
    function _swap(address[] calldata path, uint128 amount, address maker) private {
        address[] memory pools = _pools(path, maker);
        address first = pools[0];
        uint256 beforePool = Token(path[0]).balanceOf(first);
        (bool ok, bytes memory ret) = path[0].call(abi.encodeCall(Token.transferFrom,(maker, first, amount)));
        if (!ok || (ret.length != 0 && (ret.length != 32 || !abi.decode(ret, (bool))))) revert TransferFailed();
        uint256 nominal = amount;
        for (uint256 i; i < pools.length; ++i) {
            Pair p = Pair(pools[i]);
            bool zeroIn = p.token0() == path[i];
            uint256 bal = Token(path[i]).balanceOf(pools[i]);
            // CCT may settle its own tax during transfer. Re-read reserves after
            // each incoming transfer, excluding any excess already in the pair.
            (uint112 r0, uint112 r1,) = p.getReserves();
            (uint256 rin, uint256 rout) = zeroIn ? (r0, r1) : (r1, r0);
            uint256 floor = beforePool > rin ? beforePool : rin;
            if (bal <= floor || rin == 0 || rout == 0) revert BadRoute();
            uint256 credit = bal - floor;
            uint256 x = (credit > nominal ? nominal : credit) * 997;
            nominal = _outAmount(path[i+1], pools[i], x * rout / (rin * 1000 + x));
            if (nominal == 0) revert BadRoute();
            address dest = i+1 == pools.length ? maker : pools[i+1];
            if (dest != maker) beforePool = Token(path[i+1]).balanceOf(dest);
            p.swap(zeroIn ? 0 : nominal, zeroIn ? nominal : 0, dest, "");
        }
    }
    function fill(Order calldata o, bytes calldata signature, Execution calldata x)
        external lock returns (uint256 debit, uint256 net)
    {
        address maker = o.maker;
        if (msg.sender != executor || !allowed(maker) || epoch[maker] != o.epoch) revert Access();
        if (!market[o.tokenIn][o.tokenOut]) revert BadMarket();
        if (o.sellAmount == 0 || o.minReceive == 0 || o.maxDebit < o.sellAmount ||
            o.minPart == 0 || o.minPart > o.sellAmount ||
            (o.tokenIn != extraDebitToken && o.maxDebit != o.sellAmount)) revert Terms();
        if (x.path.length < 2 || x.path.length > 3 || x.path[0] != o.tokenIn ||
            x.path[x.path.length-1] != o.tokenOut) revert BadRoute();
        bytes32 key = digest(o);
        if (block.chainid == 20181205) {
            if (!placed[key] || signature.length != 0) revert BadSignature();
        } else if (signature.length == 0) {
            if (!placed[key]) revert BadSignature();
        } else _check(key, signature, maker);
        if (cancelled[key] || block.timestamp >= o.deadline || block.number > x.lastBlock ||
            x.alreadySold != sold[key] || x.part < o.minPart || x.part > o.sellAmount - x.alreadySold) revert Stale();
        uint128 next = x.alreadySold + x.part;
        uint128 left = o.sellAmount - next;
        if (left != 0 && left < o.minPart) revert Terms();
        sold[key] = next;
        uint256 beforeIn = Token(o.tokenIn).balanceOf(maker);
        uint256 beforeOut = Token(o.tokenOut).balanceOf(maker);
        _swap(x.path, x.part, maker);
        uint256 afterIn = Token(o.tokenIn).balanceOf(maker);
        uint256 afterOut = Token(o.tokenOut).balanceOf(maker);
        if (afterIn >= beforeIn || afterOut <= beforeOut) revert TransferFailed();
        debit = beforeIn - afterIn;
        net = afterOut - beforeOut;
        if (debit < x.part || debit > uint256(o.maxDebit) * x.part / o.sellAmount) revert DebitExceeded();
        if (net < (uint256(o.minReceive) * debit + o.maxDebit - 1) / o.maxDebit) revert BelowLimit(debit, net);
        if (net < x.quoteFloor) revert PriceMoved();
        emit Filled(key,x.part,left,debit,net,keccak256(abi.encode(x.path)));
    }
}
