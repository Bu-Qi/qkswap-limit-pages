// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import "../contracts/QKSwapQuoteFeeOrders.sol";

interface IWrappedProbe {
    function deposit() external payable;
}
interface IRouterProbe {
    function swapExactTokensForTokensSupportingFeeOnTransferTokens(
        uint256 amount, uint256 minimum, address[] calldata path, address to, uint256 until
    ) external;
}
contract TestPayee {
    function collect(QKSwapQuoteFeeOrders book, address quote) external {
        book.claim(quote);
    }
}

/// @dev Only for eth_call with an ephemeral account. Never send this as a transaction.
/// The two simulated trades use the same reserves sequentially within the same call.
contract ReadOnlyRoundTrip {
    address constant W = 0x835F6dF988B6f51c9477D49e96aDBbc644ba97a2;
    address constant U = 0xDF0e293CC3c7bA051763FF6b026DA0853D446E38;
    address constant C = 0xE8377eCb0F32f0C16025d5cF360D6C9e2EA66Adf;
    address constant F = 0x4cB5B19e8316743519072170886355B0e2C717cF;
    address constant R = 0x3c91FD5247B050A1536F24D012a17a618EEFbfCA;

    struct Results {
        uint256 budget;
        uint256 assetReceived;
        uint256 saleNet;
        uint256 saleGross;
        uint256 referral;
        uint256 platform;
        uint256 buyGas;
        uint256 sellGas;
        uint256 claimGas;
    }

    function _approve(address token, address to, uint256 n) private {
        (bool ok, bytes memory d) = token.call(abi.encodeWithSignature("approve(address,uint256)", to, n));
        require(ok && (d.length == 0 || abi.decode(d, (bool))), "simulation approval");
    }

    function probe(bool useUSDT) external returns (Results memory r) {
        TestPayee platform = new TestPayee();
        TestPayee ref = new TestPayee();
        QKSwapQuoteFeeOrders book = new QKSwapQuoteFeeOrders(F, address(this), address(platform), C, U, W);
        address quote = useUSDT ? U : W;
        IWrappedProbe(W).deposit{value: 2 ether}();
        if (useUSDT) {
            _approve(W, R, 1 ether);
            address[] memory path = new address[](2);
            path[0] = W;
            path[1] = U;
            IRouterProbe(R).swapExactTokensForTokensSupportingFeeOnTransferTokens(
                1 ether, 1, path, address(this), block.timestamp + 60
            );
        }
        uint128 budget = useUSDT ? 1_000_000 : uint128(1 ether);
        r.budget = budget;
        _approve(quote, address(book), budget);
        QKSwapQuoteFeeOrders.Order memory o = QKSwapQuoteFeeOrders.Order(
            address(this), quote, C, address(ref), budget, 1, budget, uint48(block.timestamp + 60), 1
        );
        book.placeOrder(o);
        uint256 g = gasleft();
        r.assetReceived = book.fillOrder(o, budget, budget);
        r.buyGas = g - gasleft();
        require(book.claimable(quote, address(ref)) == budget / 500, "buy reward");
        require(book.totalOwed(quote) == budget / 100, "buy fee");
        require(r.assetReceived <= type(uint128).max && r.assetReceived > 0, "amount");
        uint128 sell = uint128(r.assetReceived);
        _approve(C, address(book), sell);
        o = QKSwapQuoteFeeOrders.Order(
            address(this), C, quote, address(ref), sell, 1, sell, uint48(block.timestamp + 60), 2
        );
        book.placeOrder(o);
        g = gasleft();
        r.saleNet = book.fillOrder(o, sell, sell);
        r.sellGas = g - gasleft();
        r.saleGross = r.saleNet + book.totalOwed(quote) - budget / 100;
        require(IQFToken(C).balanceOf(address(book)) == 0 &&
                IQFToken(C).balanceOf(address(platform)) == 0 &&
                IQFToken(C).balanceOf(address(ref)) == 0, "unexpected CCT");
        require(IQFToken(quote).balanceOf(address(ref)) == 0 &&
                IQFToken(quote).balanceOf(address(platform)) == 0, "immediate payment");
        g = gasleft();
        ref.collect(book, quote);
        r.claimGas = g - gasleft();
        platform.collect(book, quote);
        r.referral = IQFToken(quote).balanceOf(address(ref));
        r.platform = IQFToken(quote).balanceOf(address(platform));
        require(r.referral == budget / 500 + r.saleGross / 500, "reward");
        require(r.referral + r.platform == budget / 100 + r.saleGross / 100, "fee");
        require(book.totalOwed(quote) == 0 && IQFToken(quote).balanceOf(address(book)) == 0, "residue");
    }
}
