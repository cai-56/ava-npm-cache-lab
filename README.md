# npm 缓存命中，装依赖一定更快吗？

**这次有 11 对在命中后跑 `npm ci` 更快，算上恢复缓存的时间，12 对都比空缓存慢。** 如果我维护的是下面这两条只装一次依赖的流水线，我会先拿掉单独的恢复步骤。换成另一份锁文件、网络环境或安装方式，我会重新测一次。

这是我在 [AntV AVA #1132](https://github.com/antvis/AVA/issues/1132#issuecomment-8141455373) 提出的问题。这里用两份独立的依赖清单，在 [GitHub Actions 第一次完整运行](https://github.com/cai-56/ava-npm-cache-lab/actions/runs/52243731034) 中做了配对试跑。下表的差值都按每一对先相减、再取中位数。正值表示开缓存更慢。

| 固定依赖 | 锁文件内包数 | 仅看安装更快 | 算上恢复更慢 | 配对差值中位数 |
|---|---:|---:|---:|---:|
| [d3-dsv 3.0.2](fixtures/csv/package-lock.json) | 5 | 5/6 | 6/6 | +452 ms |
| [@antv/g2 5.4.9](fixtures/g2/package-lock.json) | 86 | 6/6 | 6/6 | +740 ms |

![每行是一对试跑，圆点表示只算安装的差值，方块表示加上恢复的差值。12 个方块都在零线右侧。](results/pairs.svg)

拿 [G2 第 2 对](results/raw/pair-g2-2.json) 来看，空缓存安装用了 2,554 ms，命中后只用了 2,291 ms，省了 263 ms。但恢复缓存花了 594 ms，最后多等了 **331 ms**。

**换成自己的工作流，怎么看？** 逐对算出命中后安装省下的时间。只有恢复耗时比它短，整次安装才会更快。比如上面那一对，恢复要在大约 263 ms 内完成才划算。还有一对例外，[d3-dsv 第 2 对](results/raw/pair-csv-2.json) 命中后光安装就慢了约 14 ms。

恢复计时还包括步骤切换，这部分会改变判断吗？两组里最接近打平的分别是 [d3-dsv 第 3 对](results/raw/pair-csv-3.json) 和 [G2 第 3 对](results/raw/pair-g2-3.json)。这两对要从恢复时间里分别扣掉约 **188 ms** 和 **241 ms** 才能打平。这里只算出打平的条件，步骤切换本身花了多久仍需单独测量。

[逐对耗时表](results/summary.md) · [完整 CSV](results/pairs.csv) · [12 份计时记录](results/raw) · [实验提交](https://github.com/cai-56/ava-npm-cache-lab/commit/38bddcc494f0d34fabb21c37e52a18357a3e7200) · [原始方案](https://github.com/cai-56/ava-npm-cache-lab/blob/1f7c64b029381433928538affa1611be79c47fe2/README.md)

## 怎样保证对照成立

1. [工作流](.github/workflows/benchmark.yml)用两个独立任务各准备一份 npm 内容缓存。键包含运行号、重跑次数、依赖组名和提交号。测试时只接受完全相同的键，停用 setup-node 自动缓存。
2. 每一对在同一台新的 Ubuntu runner 上跑完。奇数对先装空缓存，偶数对先恢复缓存。两侧分别复制同一份清单和锁文件，指定独立的 npm 缓存路径，工作目录也分开。空缓存侧直接从空目录开始，跳过恢复步骤。
3. [计时脚本](scripts/trial.mjs)给两侧的 `npm ci` 用同一组参数，包括 `--prefer-offline --ignore-scripts --no-audit --no-fund`。安装计时覆盖 npm 子进程。恢复计时从恢复动作前一个步骤的末尾到下一个步骤的开头，包含动作启动、下载、解压及步骤切换，不能拆解成纯网络时间。
4. 每对比较两边 `node_modules` 的相对路径、文件内容和符号链接目标。若缓存未精确命中、安装失败、产物不同或 12 对不完整，就不出汇总。原始记录保留锁文件摘要、运行环境、时间戳和树摘要。
5. [汇总脚本](scripts/report.mjs)从纳秒记录计算 `恢复 + 命中后安装 − 空缓存安装`。CSV 保留整数纳秒，图表才做舍入。[AVA 查询](analysis/check.sql)用 CSV 的三列时间独立重算。除了检查每行差值、对数、最小差值、中位数和两种顺序的结果，还逐对核对有多少次安装更快、加上恢复却更慢。两种耗时打平都不计为反转。

## 两种复核路径

**复算现有结果**（在此分支的仓库根目录，用 Node.js 22.23.1）。前三条命令只用 Node 内置模块，后续步骤用锁定的 AVA 4.0.9 读取本地 CSV，执行 DuckDB SQL，不用模型密钥。

```bash
node --test test/report.test.mjs
node scripts/report.mjs results --check
node scripts/plot.mjs results --check
cd analysis
npm ci --ignore-scripts --no-audit --no-fund
cd ..
node analysis/check.mjs results
```

**重跑计时**。在自己的 GitHub 仓库中启用 Actions，将含本实验的提交推送到一个新的非 main 分支，改动实验文件即可触发。如果工作流已经位于默认分支，也可以在 Actions 选择 `Paired npm installs` 并手动运行。请重跑全部任务，保证预热任务和正式任务使用同一个运行批次。下载 `benchmark` 构件并解压至 `runs/`，执行以下命令保留原有结果。

```bash
node scripts/report.mjs runs --check
node scripts/plot.mjs runs
node analysis/check.mjs runs
```

换项目时同时替换一个 `fixtures` 子目录里的 `package.json` 和 `package-lock.json`，使用 Node 22 和公开可下载的依赖。为避免混用锁文件，旧结果须回到原提交复算。

## 哪些情况还要再测

每组只有 6 对。G2 先跑空缓存时的差值中位数约为 +967 ms，反过来约为 +513 ms。两种次序方向一致，差距大小却不同。npm 下载速度、同机网络和文件系统预热、不同 runner 之间的负载都可能影响结果。

这里衡量的是一次命中后装好依赖要等多久。没有计入首次生成、上传和过期，也没有测安装脚本、后续构建、私有源或多任务复用。若要决定整个项目的缓存策略，还要结合真实命中率和重复运行的结果。

## 工具与验证

我用 Codex 辅助设计试跑、实现脚本并检查结果。复核时把“缓存没命中”换成了跳过恢复、显式指定空目录的对照，另用 AVA 重算，保留有不同先后顺序的全部样本。测试文件里的构造数据只用于检查报错和计算逻辑。
