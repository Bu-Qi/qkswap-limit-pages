// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

contract TestToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public taxBps;
    bool public extraDebit;
    event Transfer(address indexed from, address indexed to, uint256 amount);

    constructor(uint256 tax) { taxBps = tax; }
    function mint(address account, uint256 amount) external {
        balanceOf[account] += amount;
        emit Transfer(address(0), account, amount);
    }
    function setExtraDebit(bool value) external { extraDebit = value; }
    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }
    function transfer(address to, uint256 amount) external returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }
    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        allowance[from][msg.sender] -= amount;
        _move(from, to, amount);
        return true;
    }
    function _move(address from, address to, uint256 amount) private {
        uint256 tax = amount * taxBps / 10_000;
        uint256 credit = extraDebit ? amount : amount - tax;
        balanceOf[from] -= extraDebit ? amount + tax : amount;
        balanceOf[to] += credit;
        emit Transfer(from, to, credit);
        if (tax > 0) emit Transfer(from, address(0), tax);
    }
}

contract TestPair {
    address public immutable token0;
    address public immutable token1;
    uint112 private r0;
    uint112 private r1;
    constructor(address a, address b) { token0 = a; token1 = b; }
    function getReserves() external view returns (uint112, uint112, uint32) { return (r0, r1, 0); }
    function sync() external { _sync(); }
    function _sync() private {
        r0 = uint112(TestToken(token0).balanceOf(address(this)));
        r1 = uint112(TestToken(token1).balanceOf(address(this)));
    }
    function swap(uint256 out0, uint256 out1, address to, bytes calldata) external {
        require(out0 < r0 && out1 < r1 && (out0 > 0 || out1 > 0), "LIQUIDITY");
        if (out0 > 0) TestToken(token0).transfer(to, out0);
        if (out1 > 0) TestToken(token1).transfer(to, out1);
        uint256 b0 = TestToken(token0).balanceOf(address(this));
        uint256 b1 = TestToken(token1).balanceOf(address(this));
        uint256 in0 = b0 > r0 - out0 ? b0 - (r0 - out0) : 0;
        uint256 in1 = b1 > r1 - out1 ? b1 - (r1 - out1) : 0;
        require((b0 * 1000 - in0 * 3) * (b1 * 1000 - in1 * 3) >= uint256(r0) * r1 * 1_000_000, "K");
        _sync();
    }
}

contract TestFactory {
    mapping(address => mapping(address => address)) public getPair;
    function setPair(address a, address b, address pair) external {
        getPair[a][b] = pair;
        getPair[b][a] = pair;
    }
}

contract TestRouter {
    address public immutable factory;
    constructor(address factory_) { factory = factory_; }
    function getAmountOut(uint256 input, uint256 rIn, uint256 rOut) external pure returns (uint256) {
        uint256 feeAdjusted = input * 997;
        return feeAdjusted * rOut / (rIn * 1000 + feeAdjusted);
    }
}
