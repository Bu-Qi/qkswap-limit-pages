# QKSwap 私人限价（QKI 主网）

[独立挂单页](https://bu-qi.github.io/qkswap-limit-pages/private/) · [主网部署记录](https://scan.qki.dev/tx/0x47dd4881539bf0c1402fd7d76467754f291ab3cf0277dd86daf99b6fdbfa7677) · [合约源码（MIT）](contracts/PrivateLimit.sol)

只允许名单内钱包挂单；价格、数量和地址仍公开上链。管理员有名单管理权，不能替用户挂单、撤单或收款。只支持 LUC、WQKI、CCT 各自与 USDT 双向兑换，按挂单人的钱包实际扣款和净到账比较允许的路径，不收平台服务费。池费、代币税、价格影响与 Gas 仍存在。不承诺成交、区块顺序或全市场最优价。授权、挂单、撤单需要自己确认并支付 Gas。

链 ID 20181205。合约固定执行钱包和工厂。页面在发起钱包操作前校验链 ID 和合约运行代码。合约编译：Solidity 0.8.30、Istanbul、optimizer 200、viaIR，输入源路径 `contracts/PrivateLimit.sol`。部署参数和浏览器核验资料见 [deployment.json](deployment.json)。源代码公开不代表经过独立审计。GitHub 不含执行钱包密钥、服务器配置或私有日志。
