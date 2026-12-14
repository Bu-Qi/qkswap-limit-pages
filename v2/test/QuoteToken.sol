// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// Local fixture only. A taxed transfer emits one recipient event and two tax events.
/// The tax recipients and rate do not model the live CCT implementation.
contract QuoteTestToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public bps;
    bool public extra;
    address public silentCaller;
    address public rejectTo;
    address public callback;
    bytes public hook;
    bool public blocked;
    event Transfer(address indexed from, address indexed to, uint256 amount);
    function setRate(uint256 rate, bool onTop) external { bps = rate; extra = onTop; }
    function silent(address account) external { silentCaller = account; }
    function reject(address account) external { rejectTo = account; }
    function reenter(address target, bytes calldata data) external { callback = target; hook = data; }
    function mint(address to, uint256 n) external { balanceOf[to] += n; }
    function approve(address to, uint256 n) external returns (bool) {
        allowance[msg.sender][to] = n;
        return true;
    }
    function transfer(address to, uint256 n) external returns (bool) {
        return _move(msg.sender, to, n);
    }
    function transferFrom(address from, address to, uint256 n) external returns (bool) {
        allowance[from][msg.sender] -= n;
        return _move(from, to, n);
    }
    function _move(address from, address to, uint256 n) private returns (bool) {
        if (to == rejectTo) return false;
        uint256 tax = n * bps / 10000;
        uint256 net = extra ? n : n - tax;
        balanceOf[from] -= net + tax;
        balanceOf[to] += net;
        emit Transfer(from, to, net);
        if (tax > 0) {
            balanceOf[address(11)] += tax / 2;
            balanceOf[address(12)] += tax - tax / 2;
            emit Transfer(from, address(11), tax / 2);
            emit Transfer(from, address(12), tax - tax / 2);
        }
        if (callback != address(0)) {
            (bool ok, bytes memory d) = callback.call(hook);
            require(!ok && d.length == 4 && bytes4(d) == bytes4(keccak256("Locked()")), "lock test");
            blocked = true;
        }
        if (msg.sender == silentCaller) assembly ("memory-safe") { return(0, 0) }
        return true;
    }
}
