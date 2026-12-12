# QKSwap 限价交易 V2

[打开主网 DApp](https://bu-qi.github.io/qkswap-limit-pages/v2/) · [无钱包模拟](https://bu-qi.github.io/qkswap-limit-pages/v2/demo/) · [查看已验证源码](https://scan.qki.dev/address/0xB85d22Cc24c906F88631c4FdDA608e1E52Ea6962?tab=contract) · [部署交易](https://scan.qki.dev/tx/0xda799b4bbf5bcc4ac5f2274e4f253d065aaa98b004cec713b76f5b2efbc209f7)

独立的 QKI 限价工具，直接使用 QKSwap V2 交易池。请在支持 EIP-1193 的 DApp 钱包中选择 QKI 网络。不要向合约直接转入资产。演示页使用虚拟余额、合成价格和示例邀请人，不会请求钱包签名。

## 主网信息

| 参数 | 值 |
| --- | --- |
| 链 ID | 20181205 |
| 合约 | `0xB85d22Cc24c906F88631c4FdDA608e1E52Ea6962` |
| 平台收款 | `0xe3D2cc908CB0702A9e349F83c79A5bfb43df84Fa` |
| 执行钱包 B | `0xd0A37FC167002670F36cf020Fd41cBc415A9CB5f` |
| Factory | `0x4cB5B19e8316743519072170886355B0e2C717cF` |
| 起始区块 | 38365847 |
| 部署费用 | 1,217,657 Gas × 400 Gwei = 0.4870628 QKI |

## 用户操作

1. 在“交易”中选择卖出和买入代币。仅支持有直接交易池的 ERC-20 类代币，包括 WQKI。原生 QKI 需先包装为 WQKI。自定义代币务必核对地址。
2. 数量为卖出总量。限价为每卖出 1 单位，钱包最少实际收到多少买入代币。参考价格可能变化，无法预测全部代币税。
3. 打开自动拆单并选择最大笔数。选择 5 笔时每笔至少为总量的五分之一，最小数量按代币最小单位向上取整。整笔可行时优先整笔。余额、授权或深度不足时，只尝试满足限价且不留过小尾单的数量。
4. 可从“邀请”复制个人链接。链接中的 ref 参数会显示在挂单确认页，邀请人随订单固定。用户可以改填或清空，不允许下单地址自邀。
5. 在钱包中检查并确认授权和挂单。授权不足时页面使用指定额度，对非零的旧额度可能先请求清零。若同币种已有挂单占用授权，页面会阻止贸然覆盖额度。
6. “订单”可查看成交明细，也可撤掉剩余委托。撤单生效前仍可能先成交。撤单或到期不会自动清除授权，需另在钱包撤销。旧版订单与授权不会迁移。

## 手续费与成交

- 仅成功成交扣费。每笔从卖出总额收取 1%，其中 0.2% 给邀请人、0.8% 给平台。无邀请人时平台收取 1%。卖出 1,000 个标准代币，有邀请人时平台得 8 个、邀请人得 2 个，990 个直接从用户钱包送入池子。代币自身的转账费可能降低池子及分账地址实收。
- 合约按累计成交量向下取整后求差，降低拆分对收费的影响。最低到账按本笔卖出占总量的比例向上取整。实收不足、额外扣减用户余额、剩余量不匹配或订单已撤销时全笔回滚。回滚的链上交易仍消耗 Gas。
- 订单条款由哈希绑定，合约只保存剩余量或终态。用户钱包 A 签名授权、挂单、撤单，执行钱包 B 只提交成交。合约没有代管提现、任意路由、升级或修改收款地址的入口。
- 后端按新区块进行精确调用模拟。优先整单，再在可用范围内做有限次试算。非单调税费或极低精度可能使试算错过可行数量。成交依赖链、钱包余额、代币行为、执行服务和 Gas 预算，不能保证一定成交。
- 当前执行配置为 400 Gwei，单笔最多 0.25 QKI，每个北京时间自然日最多 5 QKI。签名前按 Gas 上限检查，确认后按实际消耗统计，失败消耗也计入。每日额度由所有用户共享。部署费和用户钱包自身 Gas 另计。预算不足或上一笔交易状态不确定时暂停发送。
- 公开挂单可能被用于消耗执行钱包 Gas。平台应监控小额订单、余额、失败率和代币风险。收款、执行人及工厂在合约创建时固定。源码验证仅证明匹配，尚未经过独立安全审计。

## 复现构建

在仓库的 v2 目录使用 Node.js 22 或更新版本和 npm。开发测试只在隔离的本地链运行。

```sh
npm ci
npm --prefix web ci
npm run build
node scripts/build-page.mjs
npm test
node scripts/build-page.mjs --verified
```

模拟页生成到 `web/docs/index.html`，主网页生成到 `web/release/index.html`。提交到 Pages 的同一构建结果分别是 `demo/index.html` 与 `index.html`。主网版本从 `deployments/qki.json` 读取参数，签名前核验钱包链 ID、地址与运行代码哈希。

合约使用 Solidity 0.8.30+commit.73712a01、Istanbul、viaIR、200 次优化。检查 `contracts/QKSwapLimitOrders.sol` 和 `artifacts/standard-input.json`。构造参数依次为 Factory、执行钱包、平台收款地址。重新编译时须保留源文件相对路径。

## 运行维护

`lib/order-watcher.mjs` 处理事件同步、重组、模拟、待确认交易及费用核算。`lib/search.mjs` 与模拟页共享数量搜索逻辑。`watch.mjs` 是入口，`systemd/` 提供服务样例。配置模板默认禁止广播。模板中无密钥、密码、私有节点或签名。运行时配置、加密钱包、口令和交易日志只能存放在仓库以外。

服务账号需要独占执行钱包。保留持久化状态，避免丢失每日支出、待确认交易和扫描进度。不应为重启服务重复部署。出现未决交易核查提示时，先核对链上回执和钱包 nonce。不要删除状态后重放。

## 图标与授权

WQKI 使用 [QKSwap v3](https://v3.qkswap.io/) 的 QKI 标识，CCT、LUC 使用该站代币列表中的原图。原始资源见 [QKI](https://gateway.img2ipfs.com/ipfs/Qmd4TCQa6UtF7t5xy5KjZUGVe8iz3y8xNqzedeb1fSq2bS)、[CCT](https://gateway.img2ipfs.com/ipfs/QmdMwYPZYgzgocwwAUWKo2RS65NoRcJEEYq4jvXkHEmT1r) 和 [LUC](https://gateway.img2ipfs.com/ipfs/QmXzmLLVAx9pa6Q7jonhrqtXAnZo3Tt5XcLC3ZQwzcTn1p)。这些图标及商标归原权利人。原创代码采用 MIT 许可证，依赖项沿用各自许可证。
