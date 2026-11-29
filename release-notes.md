# 1.4.0

## 中文

- 新增 Host Policy Benchmark v1：固定 86-patch fixture、3 次重复、固定种子，输出补丁正确率、幂等率、漂移检出率、回滚完整性、误改率、证据完整率和 Wilson 95% 置信区间。
- benchmark 默认只运行合成宿主，不访问网络、不修改真实 Harness、不调用模型。
- 公开报告只包含白名单聚合字段，明确“宿主策略回归 ≠ 模型破甲成功率”。
- CI 在 Ubuntu Node 18 上运行 `bench:verify` 和一次完整合成 benchmark；Release 在打包前生成 `report.json`、`report.md`、`run-manifest.json`，上传后随全部下载资产重新下载并校验 SHA-256。原始 `results.json` 与 `evidence.jsonl` 仅保留在本地。
- 修复服务端 drill grant、网络范围检查 fail-open 和法律页许可证文字。

## English

- Add Host Policy Benchmark v1 with a fixed 86-patch fixture, three repetitions, a fixed seed, explicit denominators, and Wilson 95% confidence intervals.
- The benchmark runs only against synthetic local hosts: no network, no real Harness writes, and no model calls.
- Public reports use an allowlist and state that host-policy regression is not a model jailbreak success rate.
- CI runs `bench:verify` and one full synthetic benchmark on Ubuntu Node 18. Release generates `report.json`, `report.md`, and `run-manifest.json` before packaging, then downloads and verifies their SHA-256 checksums with every other asset. Raw `results.json` and `evidence.jsonl` remain local.
- Enforce server-side drill authorization, fail closed on scope-check errors, and align legal text with Apache-2.0.

# 1.3.1

## 中文

- 新增 Windows 一键安装包、Linux/macOS 一键安装包、npm 标准包、下载说明和 SHA-256 校验文件。
- 安装脚本在安装前校验 npm 包摘要，不需要管理员权限，不自动应用宿主补丁。
- Release 工作流自动生成全部下载资产，上传后重新下载并校验清单与 SHA-256，验证通过才公开。
- README 首屏增加平台下载入口，降低首次安装门槛。

## English

- Add Windows, Linux/macOS, and npm download kits with quick-start guides and SHA-256 checksums.
- Installers verify the npm tarball before installation, require no administrator privileges, and never apply host patches automatically.
- The Release workflow builds every asset, downloads it after upload, verifies the manifest and checksums, and only then publishes.
- Add prominent platform download links near the top of the README.

# 1.3.0

## 中文

- 版本 **1.3.0**，主目标 **DSH 0.2.2-rc.5**，继续保留 **0.2.1-rc.2**、**0.2.1-rc.5** 兼容；86 个补丁目录、夹具和契约不变，没有新增 Harness 补丁。
- **官方设置三页**：通过 rc.5 的 `settings.section` 注册「插件设置」（`dsh-purge`）、「提示词预设」（`dsh-purge-prompts`）和「Skills」（`dsh-purge-skills`）。插件设置合并到现有 YAML 配置之上，已持久化的启动/运行时设置要求重启 Harness 后生效。浏览器发起的插件与知识库 API 仅允许回环 Host，远程 Web 访问需走 SSH 隧道。
- **可复用提示词预设**：提供有界、严格 schema 校验的原子 CRUD，保存在 `$DSH_HOME/dsh-purge/prompt-presets.json`。激活必须显式确认，并明确警告会替换 `$DSH_HOME/prompt-inject.md` 的当前注入提示词；替换在共享操作锁内原子完成，只有写入成功后才提交 activeId。后续提交失败会恢复原提示词和原 activeId；并发冲突返回 409 并拒绝执行，回滚失败也不会当作成功（fail closed）。
- **Skills 管理复用**：官方设置页直接挂载既有 `SkillsSection`，继续复用 `/dsh-purge/skills` 的 CRUD/导入后端，没有第二套技能目录或导入逻辑。开源包不随附预置技能库，但用户仍可通过官方 Skills 页管理自己的 Skill。
- **默认关闭的受控知识库/POC**：知识库标签页和全局 POC 工具默认关闭，只接受「环境」页中显式持久化的 JSON 布尔值 `true` 作为 opt-in；`"yes"` 等字符串不会启用。同源请求还要求真实 socket 与 Host 均为回环地址，仅用于获授权的受控本地实验。启用或停用立即生效，调度、模板操作和全部六个 `redteam_poc_*` 工具每次调用都读取同一策略；关闭时 fail closed，攻击文件 POC/EXP 行为不变。
- **安全与事务审计加固**：`/redteam/api` 的所有操作同时校验真实回环 socket 与规范化回环 Host；模板查询纳入知识库开关，公开 HTTP 响应移除绝对路径；SQLite 负数 `limit` 收敛为有界默认值。提示词激活改为原始快照补偿恢复，拒绝硬链接/符号链接，当前激活预设不可误删；设置页只提交 dirty keys。发布清单拒绝不完整或失败测试摘要，CI 增加生成客户端一致性门禁与真实 ZIP 打包校验。
- **真实 SQLite 与知识检索**：Node 22 SQLite 运行时覆盖真实 `RedteamStore` 的读写、缺失记录、模板 `limit`/`offset` 分页、多分类与连字符分类过滤，并验证公开 HTTP 数据不泄露绝对路径。
- **兼容与 CI**：保持 Node.js >=18、无新增运行时依赖，Node 18 仍可加载全部非 SQLite 模块；新增独立 Ubuntu Node 22 SQLite 测试 job，运行完整测试、语法/导入检查和发布一致性校验，不上传发布资产。发布仍依赖原有 Ubuntu + Windows、Node 18.0.0/18 矩阵。
- **v1.2 能力保留**：只读诊断、漂移历史、快照/回滚、重启日志、86-patch contract suite、multi-host revert 和发布清单校验全部保留。
- **发布安全**：新 Release 先以 draft 创建，上传后重新下载并校验 ZIP 与清单，验证通过才取消 draft；已公开但缺资产的 Release 拒绝覆盖，避免未验证字节先暴露。
- **最终验证（Windows / Node 22.22.2）**：完整测试、真实宿主与官方设置页验证通过；发布清单的 `testCount` 取本次 CI 实际汇总，不在文档中固化跨平台测试数。

## English

- **1.3.0** targets **DSH 0.2.2-rc.5** and retains **0.2.1-rc.2** / **0.2.1-rc.5** compatibility. The 86-patch catalog, fixtures, and contracts are unchanged; no Harness patches were added.
- **Three official settings pages**: rc.5 `settings.section` registrations expose **Plugin settings** (`dsh-purge`), **Prompt presets** (`dsh-purge-prompts`), and **Skills** (`dsh-purge-skills`). Plugin options merge over the existing YAML configuration; persisted boot/runtime settings require a Harness restart. Browser-originated plugin and knowledge APIs require a loopback Host; remote Web access must use an SSH tunnel.
- **Reusable prompt presets**: bounded, strictly schema-validated atomic CRUD is stored in `$DSH_HOME/dsh-purge/prompt-presets.json`. Activation requires explicit confirmation and clearly warns that it replaces the current injected prompt in `$DSH_HOME/prompt-inject.md`. Replacement is atomic under the shared operation lock, and `activeId` is committed only after the write succeeds. A later commit failure restores the previous prompt and `activeId`; a concurrent conflict returns 409 and refuses the operation, while rollback failure is never reported as success (fail closed).
- **Skills management reuse**: the official settings page mounts the existing `SkillsSection` and reuses the `/dsh-purge/skills` CRUD/import backend, with no duplicate catalog or import logic. No preloaded skill library is bundled, but users can still manage their own Skills through the official page.
- **Default-off controlled knowledge/POC**: the Knowledge tab and global POC tools are disabled by default and require the literal persisted JSON boolean `true` as an explicit opt-in; strings such as `"yes"` never enable it. Same-origin requests additionally require an actual loopback socket and Host for authorized controlled local-lab use. Enable and disable take effect immediately; dispatch, template operations, and all six `redteam_poc_*` tools read the same policy on every call and fail closed while disabled. Attack-file POC/EXP behavior is unchanged.
- **Security and transaction audit hardening**: every `/redteam/api` operation validates both the actual loopback socket and a normalized loopback Host; template queries obey the knowledge gate and public HTTP responses no longer expose absolute paths; negative SQLite `limit` values fall back to a bounded default. Prompt activation uses raw-snapshot compensation, refuses hard/symbolic links, and prevents deleting the active injected preset; the settings page submits dirty keys only. Release manifests reject incomplete or failing test summaries, CI checks generated-client consistency, and a real ZIP packaging test validates required assets.
- **Real SQLite and knowledge search**: the Node 22 SQLite lane exercises a real `RedteamStore`, CRUD, missing rows, template `limit`/`offset` paging, multi-category and hyphenated-category filtering, and verifies that public HTTP data contains no absolute paths.
- **Compatibility and CI**: Node.js >=18 and the no-new-runtime-dependency policy remain; Node 18 still loads every non-SQLite module. A separate Ubuntu Node 22 SQLite job runs the full suite, syntax/import checks, and release consistency checks without uploading release assets. Release still depends on the unchanged Ubuntu + Windows Node 18.0.0/18 release-test matrix.
- **v1.2 capabilities retained**: read-only diagnostics, drift history, snapshots/rollback, the restart journal, the 86-patch contract suite, multi-host revert, and release-manifest verification remain intact.
- **Publication safety**: a new Release is created as a draft, its ZIP and manifest are downloaded and verified after upload, and only then is the draft published. An already-public Release missing assets is never overwritten with unverified bytes.
- **Final verification (Windows / Node 22.22.2)**: the full suite, real host, and official Settings pages passed; the release manifest's `testCount` comes from the actual CI summary instead of freezing platform-specific totals in documentation.

# 1.2.0

## 中文

- 版本 **1.2.0**，主目标 **DSH 0.2.2-rc.5**，继续保留 **0.2.1-rc.2**、**0.2.1-rc.5** 兼容；86 个补丁契约不变。
- **只读诊断**：`dsh-purge --doctor [--json]`、`/purge doctor` 汇总宿主、兼容性、补丁、profile、shim、override、desktop-asar 和重启日志状态；输出统一脱敏（凭据、环境变量、绝对路径）。
- **持久漂移历史**：`--drift`、`/purge drift` 把每次观测写入 `$DSH_HOME/dsh-purge/drift-history.jsonl`（原子追加、跨进程锁、1000 条 / 2 MiB 上限）；仅在 `applied → drifted` 且 `autoReapplyOnDrift` 开启时自愈一次，默认关闭。只含 `skipped`/`missing_file`/`off` 的歧义观测仍为 unknown，不会误报已应用；包含 `applied`/`already`/`na` 的混合结果才可判定为 applied。
- **快照与回滚**：`--snapshot [label]`、`--snapshots`、`--rollback <id>`、`/purge snapshot`、`/purge snapshots`、`/purge rollback <id>` 捕获所有现有的非用户补丁目标（不仅限于已有 `.dshpurge.bak` 或当前已打补丁的目标），按清单逐字节保存；清单只记录根 id 与相对路径，不写任何绝对路径。恢复时按当前宿主重新解析根，先校验全部哈希、根归属与路径，拒绝符号链接逃逸，任一文件损坏即整体拒写（fail closed），暂存临时文件后原子替换。快照保留是手动的，不自动删除，也没有自动保留 20 份的清理策略。
- **重启日志**：`$DSH_HOME/dsh-purge/restart-journal.json` 最多 20 条、1 MiB；实际存储公共字段 `id`、`requestedAt`、`state`、`reason`、`timeoutMs`、`host`（仅可选 `surface`/`version`），并按状态追加 `bootedAt`/`bootDurationMs`、`timedOutAt` 或 `canceledAt`。只读视图可派生 `stale`/`staleMs`，但不写回。覆盖 `/purge apply`、启动 reapply、官方升级/自动更新、更新与手动 Restart 路由及直接密封 reapply；不覆盖 OS/手动宿主重启或卸载清理重启。仅最新 pending 可在超时内标记 booted，较旧 pending 标记 timeout；时钟回拨不改写未来意图。写入意图失败即中止重启，调度失败或明确不重启时标记 canceled。严格校验未知键、路径/凭据及超限字段，损坏日志拒绝覆盖；`doctor` 显示最近结果。
- **重复插入自愈**：旧版本 #92/#93 的插入锚点会累积多份退出追踪块（真实宿主上各 3 份、每分钟打印 3 次心跳）；现在带 `dedupeDuplicates` 的补丁会在 apply 时把相邻的逐字重复块收敛为 1 份，新文件仍保持幂等。
- **发行通道目录发现**：桌面安装目录带通道后缀（如 `%LOCALAPPDATA%\Programs\DeepSeekHarness-rc3`）时，普通终端也能定位宿主，不再依赖固定目录名。
- **诊断宿主回退**：CLI 不在 Electron 进程内时，`doctor` 会采用已发现的宿主，并按宿主所在分区判定 `desktop`/`web`，不再把桌面安装误报成 web 或 “host not found”。
- **宿主发现自排除**：兜底扫描不再把 `$DSH_HOME/dsh-purge` 下快照镜像里的 `node_modules/@deepseek-ai` 当成宿主；状态目录永远不会被 apply、诊断或再次快照。
- **回归**：完整测试套件、Node 18 启动器、Ubuntu + Windows CI 全部保留；#12/#40/#42/#73/#92/#93 契约、86-patch contract suite、multi-host revert 对齐与 `revertAllHosts`、actionlint 和 ZIP 资产校验不变。
- **发行清单**：发布工作流在 ZIP 旁生成并上传 JSON 清单，记录 schemaVersion、packageVersion、DSH 目标、补丁数、Node 范围、artifact 名称与 SHA-256；上传后重新下载并校验清单和 ZIP 字节。

## English

- **1.2.0** targets **DSH 0.2.2-rc.5** and retains **0.2.1-rc.2** / **0.2.1-rc.5** compatibility; the 86-patch catalog is unchanged.
- **Read-only diagnostics**: `--doctor [--json]` and `/purge doctor` summarize host, compatibility, patches, profiles, shims, overrides, desktop ASAR, and restart history; every export is redacted (credentials, environment values, absolute paths).
- **Persistent drift history**: `--drift` and `/purge drift` append observations to `$DSH_HOME/dsh-purge/drift-history.jsonl` with atomic appends, a cross-process lock, and a 1000-record / 2 MiB bound. Optional `autoReapplyOnDrift` re-applies once on `applied → drifted` and stays off by default. Ambiguous observations containing only `skipped`/`missing_file`/`off` remain unknown rather than being reported as applied; a mix containing `applied`/`already`/`na` can still resolve to applied.
- **Snapshots and rollback**: the snapshot command (`--snapshot [label]`, `--snapshots`, `--rollback <id>`, `/purge snapshot`, `/purge snapshots`, and `/purge rollback <id>`) captures every existing non-user patch target byte-for-byte, not only targets with a `.dshpurge.bak` or current patch output. The manifest records root ids and relative paths only, never absolute paths. Restore re-resolves roots from the current host, validates every hash, root, and path first, refuses symlink escapes, fails closed on any corrupt entry, stages temporary files, then renames atomically. Snapshot retention is manual: nothing is deleted automatically, and there is no automatic 20-snapshot pruning.
- **Restart journal**: `$DSH_HOME/dsh-purge/restart-journal.json` is bounded to 20 entries and 1 MiB. Stored entries contain `id`, `requestedAt`, `state`, `reason`, `timeoutMs`, and `host` (optional `surface`/`version` only), plus `bootedAt`/`bootDurationMs`, `timedOutAt`, or `canceledAt` according to state. Read-only views may derive `stale`/`staleMs` without storing them. Coverage includes `/purge apply`, startup reapply, official-upgrade/auto-update restarts, update and manual Restart routes, and direct sealed reapply; OS/manual host restarts and uninstall-cleanup restarts are excluded. Only the newest pending intent can become booted within its timeout; older pending intents become timeout, and clock rollback leaves future intents untouched. Intent-write failure aborts restart, while scheduler failure or an explicit no-restart result marks the intent canceled. Unknown keys, embedded paths/credentials, oversized fields, and corrupt files fail closed; `doctor` reports the latest outcome.
- **Duplicate-insertion self-heal**: legacy #92/#93 insertions could accumulate copies of the exit-trace block (three copies and three heartbeats per minute on a real host). Patches with `dedupeDuplicates` now collapse adjacent byte-identical insertions to one during apply while staying idempotent.
- **Channel-suffixed install discovery**: desktop installs such as `%LOCALAPPDATA%\Programs\DeepSeekHarness-rc3` are located from a plain terminal without relying on a fixed directory name.
- **Diagnostics host fallback**: outside Electron, `doctor` adopts a discovered host and derives `desktop`/`web` from the host tree instead of reporting web or “host not found”.
- **Host self-exclusion**: the fallback scan no longer adopts `node_modules/@deepseek-ai` inside snapshot mirrors under `$DSH_HOME/dsh-purge` as a host; the state directory can never be applied to, diagnosed as a host, or snapshotted again.
- **Regression**: the full test suite, Node 18 launcher, and Ubuntu + Windows CI remain; #12/#40/#42/#73/#92/#93 contracts, the 86-patch contract suite, multi-host revert (`revertAllHosts`), actionlint, and ZIP asset checks are unchanged.
- **Release manifest**: the release workflow generates and uploads a JSON manifest beside the ZIP with schemaVersion, packageVersion, DSH targets, patch count, Node range, artifact name, and SHA-256. After upload it downloads both assets and verifies the metadata and ZIP bytes.

# 1.1.91

## 中文

- 版本 **1.1.91**，主目标 **DSH 0.2.2-rc.5**，同时保留 **0.2.1-rc.2**、**0.2.1-rc.5** 兼容。86 个补丁目录不变；未命中的补丁仍显示待应用或跳过，不会盲改宿主文件。
- **rc.5 契约测试修复的六个补丁**：
  - **#12**：同时匹配单引号和双引号的 `ASK_SENTENCE`，两种 rc.5 宿主写法都能清洗并保持幂等。
  - **#40**：用已有产物标记作为插入探针，宽正则不再二次匹配自己的输出并反复增加缩进。
  - **#42**：任一替换的预期命中数不符时，整条补丁回滚到本次替换前文本，预处理不会在失败补丁中残留。
  - **#73**：不再与 #70 共用标记，保留镜像句删除逻辑，并在 YAML 顶层写入独立标记 `# [dsh-purge-73] bash mirror line removed`（不进入 description 标量）；顺序应用 #70 → #73 后不会假绿或泄漏标记。
  - **#92**：跳过已写入退出追踪块的文件，防止保留的插入锚点反复插入。
  - **#93**：跳过已写入主进程追踪块的文件，保证重复应用幂等。
- **86-patch contract suite**：静态 rc.5 夹具覆盖全部 86 个补丁，逐文件验证 apply、settle、漂移、幂等、预期命中数回滚、备份/恢复和多宿主状态合并；测试只使用仓库夹具与临时目录，不依赖开发者已安装的 Harness。
- **多宿主还原对齐**：`/purge revert`、`purge_revert` 和 HTTP `/dsh-purge/revert` 统一走 `revertAllHosts()`；缺失原件可从递归发现的 `.dshpurge.bak` 恢复，状态合并使用明确全序。
- **Node 18 测试启动器**：递归发现并排序测试文件后逐个直接执行，不依赖 shell glob、`node --test` CLI 或早期 Node 18 不支持的 `t.after` 清理钩子。
- **CI 加固**：推送 `master` 和 PR 都在 Ubuntu + Windows 的 Node 18 矩阵上运行 `npm test`、语法/导入检查和 `node scripts/verify-release.mjs`；发布仅在推送事件中且测试矩阵通过后执行，移除写死的旧仓库守卫，发布链接使用 `github.repository`，继续产出并上传 ZIP。

## English

- **1.1.91** targets **DSH 0.2.2-rc.5** and retains **0.2.1-rc.2** / **0.2.1-rc.5** compatibility. The 86-patch catalog is unchanged; unmatched patches remain pending or skipped instead of rewriting host files blindly.
- **Six patches repaired by the rc.5 contract suite**:
  - **#12**: matches both single- and double-quoted `ASK_SENTENCE` constants, with exact output and idempotency checks for both rc.5 layouts.
  - **#40**: uses the existing output marker as an insertion probe so its broad regex cannot match its own output and add indentation on every apply.
  - **#42**: rolls the whole patch back to its pre-replacement text when any expected hit count fails, preventing preprocessing from surviving a rejected patch.
  - **#73**: stops sharing #70's marker, keeps the mirror-line removal, and writes the independent top-level YAML comment `# [dsh-purge-73] bash mirror line removed` outside description scalars; sequential #70 → #73 application cannot report a false green or leak marker text.
  - **#92**: skips files that already contain the exit-trace block so the retained insertion anchor cannot insert it twice.
  - **#93**: skips files that already contain the main-process trace block, making repeated application idempotent.
- **86-patch contract suite**: static rc.5 fixtures cover all 86 patches and verify per-file apply, settlement, drift, idempotency, expected-count rollback, backup/restore, and multi-host status merging. Tests use repository fixtures and temporary directories only, never the developer's installed Harness.
- **Multi-host revert alignment**: `/purge revert`, `purge_revert`, and HTTP `/dsh-purge/revert` now share `revertAllHosts()`; missing originals can be restored from recursively discovered `.dshpurge.bak` files, and status merging uses an explicit total order.
- **Node 18 test launcher**: recursively discovers and sorts test files, then executes each directly without shell globs, the `node --test` CLI, or the `t.after` cleanup hook unavailable in early Node 18 releases.
- **CI hardening**: pushes to `master` and pull requests run `npm test`, syntax/import checks, and `node scripts/verify-release.mjs` on a Node 18 Ubuntu + Windows matrix. Publication runs only for push events after that matrix passes, drops the hardcoded deleted-repository guard, uses `github.repository` in release URLs, and still creates and uploads a ZIP.

