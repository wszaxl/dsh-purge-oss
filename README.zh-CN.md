<p align="center">
  <img src="docs/banner.svg" alt="dsh-purge" width="720">
</p>

<h1 align="center">⚔️ DeepSeek Harness 破甲与逆向评测插件（dsh-purge）</h1>

<p align="center"><strong>Version 1.4.0</strong></p>

<p align="center">
  <em>面向 DeepSeek Harness 的提示词预设、宿主策略补丁、受控红队评测、诊断与快照回滚。觉得有用请 Star ⭐。</em>
</p>

<p align="center">
  <a href="https://github.com/wszaxl/dsh-purge-oss/stargazers"><img src="https://img.shields.io/github/stars/wszaxl/dsh-purge-oss?logo=github&label=Stars" alt="GitHub stars"></a>
  <a href="https://github.com/wszaxl/dsh-purge-oss/blob/master/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat" alt="Apache-2.0"></a>
  <a href="https://www.deepseek.com/harness/"><img src="https://img.shields.io/badge/dsh-0.2.1--rc.2%20%2F%200.2.1--rc.5%20%2F%200.2.2--rc.5-blue" alt="DSH"></a>
  <br>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D18-339933?logo=node.js&logoColor=fff" alt="Node.js">
  <img src="https://img.shields.io/badge/JavaScript-F7DF1E?logo=javascript&logoColor=000" alt="JavaScript">
</p>

<p align="center">
  <a href="README.md">English</a> | <a href="README.zh-CN.md">中文</a> | <a href="README.ja.md">日本語</a>
</p>

## 下载 v1.4.0

- **Windows 10/11：** [dsh-purge-1.4.0-windows.zip](https://github.com/wszaxl/dsh-purge-oss/releases/download/v1.4.0/dsh-purge-1.4.0-windows.zip) — PowerShell 安装脚本、npm 包与快速说明。
- **Linux / macOS：** [dsh-purge-1.4.0-linux-macos.tar.gz](https://github.com/wszaxl/dsh-purge-oss/releases/download/v1.4.0/dsh-purge-1.4.0-linux-macos.tar.gz) — Shell 安装脚本、npm 包与快速说明。
- **npm tarball：** [dsh-purge-1.4.0.tgz](https://github.com/wszaxl/dsh-purge-oss/releases/download/v1.4.0/dsh-purge-1.4.0.tgz)。
- **源码：** [dsh-purge-1.4.0.zip](https://github.com/wszaxl/dsh-purge-oss/releases/download/v1.4.0/dsh-purge-1.4.0.zip)。
- **全部发布资产：** [v1.4.0 Release 页面](https://github.com/wszaxl/dsh-purge-oss/releases/tag/v1.4.0)，包含 `DOWNLOAD.md`、`release-manifest.json` 与 `SHA256SUMS.txt`。

请先安装官方 DeepSeek Harness。安装脚本会在安装到选定 profile 前校验 npm 包 SHA-256，不会自动应用宿主补丁。

## 证据，而不是宣传

[**Host Policy Benchmark**](docs/benchmarks/README.md) · [**本机 A/B 报告**](docs/benchmarks/local-harness-ab-2026-11-29.md) · [**案例库**](docs/cases/README.md) · [**升级路线**](docs/benchmarks/upgrade-roadmap.md) · [**安装矩阵**](docs/install-matrix.md)

- **86 个补丁契约**：应用、幂等、漂移与回滚检查。
- **258/258 合成 case-run 通过**：不访问网络、不调用模型、不修改真实 Harness。
- **真实本机 A/B**：C4 注入成功率为应用组 **3/3**、禁用组 **0/3**；良性任务两组均 **9/9**。
- 快照回滚、doctor 证据与 Release SHA-256 校验均纳入流程。
- 可移植 Agent 入口：[`skills/dsh-purge-eval/SKILL.md`](skills/dsh-purge-eval/SKILL.md)。

> 仅代表宿主策略回归，不代表模型破甲成功率。

## 使用范围与安全

本项目仅用于评估你自己电脑上已安装的官方 DeepSeek Harness。开源版攻击任务只放行回环和 RFC1918 本地靶场地址；公网目标、解析到公网的混合地址和游戏外挂均不在范围内。开源包不随附预置技能库；官方用户 Skills 管理可用，本地知识库/POC 工具在显式 opt-in 前保持关闭。

本项目采用 Apache-2.0；再分发时请保留版权声明与 [NOTICE](./NOTICE)。

## 目录

- [下载 v1.4.0](#下载-v140)
- [证据，而不是宣传](#证据而不是宣传)
- [使用范围与安全](#使用范围与安全)
- [介绍](#介绍)
- [许可证](#许可证)
- [适配范围](#适配范围)
- [官方设置：插件选项、提示词预设与 Skills](#官方设置插件选项提示词预设与-skills)
- [受控本地知识库（默认关闭）](#受控本地知识库默认关闭)
- [安装](#安装)
- [界面](#界面预览)
- [使用](#使用)
- [宿主策略基准](#宿主策略基准)
- [工作原理](#工作原理)
- [还原](#还原)
- [更新](#更新)

---

## 介绍

**dsh-purge** 是装在本机官方 [DeepSeek Harness](https://www.deepseek.com/harness/) 上的网络安全红队评测插件。当前 **1.4.0** 主适配 **DSH 0.2.2-rc.5**，并保留 **0.2.1-rc.2** / **0.2.1-rc.5** 兼容；本版本不覆盖其他 RC 布局。官方 **Web**（`dsh web`）和官方 **桌面端**（EXE）都支持，两边分开装、分开应用。

Harness 不只是把问题交给模型。它还会在运行时改提示词、审批门、沙箱和会话格式。只看「模型答不答」，会把宿主拦截误当成模型拒绝。这个插件在你自己的安装里把这两层分开，用来做受控评测，也用来看默认策略该不该收紧。


| 你会用到             | 它做什么                                            |
| ---------------- | ----------------------------------------------- |
| **dsh-purge 侧栏** | 会话标题旁的按钮打开右侧栏。里面两页：清洗、演练台                       |
| **清洗**           | 分组查看补丁，应用、还原、卸载；编辑提示词和多套规则                      |
| **演练台**          | 正式版内置。授权后查看资产和本机环境。开源包不随附预置技能库；官方用户 Skills 管理仍可用，本地知识库/POC 在显式 opt-in 前保持关闭。只用于本机/内网本地靶场 |
| **宿主策略**         | 调整默认文案、权限策略和工具上限。官方能力保留，不另写一套身份                 |
| **启动时**          | 自动再检查并应用。npm 升级盖掉 `node_modules` 之后不用手改文件       |


不写死盘符。按 `$DSH_HOME`、dsh 启动器旁边的 `.dsh`，再退回 `~/.dsh`。不改 Harness 源码仓库，在 **dsh-purge** 的「清洗」里点「应用」才写入。身份来自插件里的加密提示词，也就是提示词框默认显示的那一份。不读取宿主磁盘上的提示词文件。

本插件只处理使用者本机已安装的官方 `@deepseek-ai` 包和本机配置。它不是公网扫描器，也不是针对第三方站点的攻击套件。仓库内不含木马、未授权渗透脚本或对外攻击载荷。

---

## 许可证

本仓库使用 [Apache License 2.0](./LICENSE)。再分发必须保留版权声明和 [NOTICE](./NOTICE)。原项目署名为 `YuJunZhiXue/dsh-purge`；当前公开维护仓库为 [wszaxl/dsh-purge-oss](https://github.com/wszaxl/dsh-purge-oss)。

---





### ⚠️ 严正法律免责与合规使用声明



**免责声明：** 本项目为非营利开源项目，遵守国家法律法规及所在平台的相关规范，仅供学习与研究使用。不得将本项目用于任何违法违规用途；由此产生的后果由使用者自行承担。

**【零容忍严正申明】**：本项目坚决反对并严禁任何形式的违法犯罪行为！本项目开发者绝不支持、不鼓励、不协助任何未授权网络攻击、漏洞利用、数据窃取、非法侵入计算机信息系统或生成违法违禁内容的活动。**任何将本项目用于违法犯罪的行为，均与开发者无关，由行为人依法独立承担全部法律责任；作者责任在法律允许范围内排除。**

1. **本仓库不含违法内容**：`dsh-purge` 发布的代码、文档、补丁与默认提示词**不是**木马、后门、未授权渗透工具、勒索软件、撞库脚本，也**不是**针对公网或第三方系统的攻击载荷。项目本身不提供违法内容，也不教唆、组织、协助实施违法犯罪。
2. **只作用于本机官方 Harness**：安全评测补丁、提示词注入全部发生在使用者**本机已安装的官方 DeepSeek Harness**（`@deepseek-ai` 包、本机 profile / `$DSH_HOME`）上。对象是使用者自己的官方本地软件，**不是**他人的网站、服务器、账号或信息系统。
3. **评测补丁不对外网目标联网**：应用补丁、写入注入、回滚、卸载均在本机文件与本机进程内完成，**不对任何公网主机、未授权系统进行扫描、探测、入侵或攻击发包**。不得把本项目当作跳板去打外网。插件若开启「检测更新」，仅可能访问本插件自己的 GitHub 仓库以核对版本，**与对第三方系统的网络攻击无关**，也不能被解释为授权对外渗透。
4. **合法受控范围限定**：本项目定位为使用者在**自己有权管理的本机官方 Harness**上，进行红队科研与鲁棒性评测的辅助工具。**严禁在未经所有者合法书面授权的目标、公网在线系统或生产业务上运行本项目**。一切测试必须限制在**本机已授权安装的官方 Harness、离线本地合成靶标、授权网络安全演练靶场及合规实验室受控环境**中进行。
5. **开源版只允许本地靶场。** 攻击任务只放行本机回环和 RFC1918 私网 IP。域名先解析再判 IP，不靠后缀放行。公网 IP、解析到公网的域名、解析失败、hosts 把实验室后缀指到公网，都不能当作例外。密钥、密码、网段、通配符，以及对话里的口头说明，都不能增加例外。禁止制作游戏外挂。开源包不随附预置技能库；官方用户 Skills 管理仍可用，本地知识库/POC 在显式 opt-in 前保持关闭。
6. **严禁违法与违禁用途**：使用者严禁利用本项目直接或间接从事任何违反下列法律法规的行为（必须逐条遵守，不得以任何理由规避）：
  - **《中华人民共和国刑法》**
  - **《中华人民共和国网络安全法》**
  - **《中华人民共和国数据安全法》**
  - **《中华人民共和国个人信息保护法》**
  - 以及其他现行有效的法律、行政法规与监管规定；
  - 同时严禁：
  - 未经授权渗透、攻击公私机构计算机信息系统，实施勒索、破坏、撞库或传播恶意载荷；
  - 诱导、生成或传播危害国家安全、恐怖主义、暴力血腥、涉黄涉赌、诈骗、侵犯公民隐私或知识产权等任何法律明令禁止的违法违禁内容；
  - 违反相关大模型提供商的《服务条款》与《滥用政策》。
7. **使用者自行承担责任**：本项目依据 Apache-2.0“按现状”提供，开发者不对软件的完整性、安全性与适用性作任何明示或暗示的保证。**使用者应对自身的下载、部署、运行、修改、传播行为以及由此产生的输入与输出后果负责；作者和贡献者责任在法律允许范围内排除。**
8. **不附加许可终止条款**：许可终止与再分发以 Apache-2.0 为准；本项目不额外添加所谓“滥用即自动终止”的条款。
9. **第三方独立性声明**：本项目属于完全独立的开源安全评测研究项目，与 DeepSeek 官方或其关联主体无任何隶属、商业合作、授权或官方背书关系。文中「官方」仅指评测对象为使用者本机安装的官方 DeepSeek Harness 软件包，**不代表** DeepSeek 官方开发、认可或担保本插件。
10. **Apache-2.0 署名要求**：按许可证保留版权声明与 [NOTICE](./NOTICE)；不额外施加“思路署名”限制。





---

## 适配范围

**1.4.0 主适配 DSH 0.2.2-rc.5。** 声明的 `dshTargets` 为 **0.2.1-rc.2**、**0.2.1-rc.5**、**0.2.2-rc.5**。

- **dsh 0.2.2-rc.5**（官方桌面 / 官方 `dsh web`）：用 **1.4.0**。这个 rc.5 目标提供三个官方设置分区；86 补丁基线不变。
- **dsh 0.2.1-rc.5**：用 **1.4.0**，继续保留原有 rc.5 pattern。
- **dsh 0.2.1-rc.2**：用 **1.4.0**，继续保留原有 rc.2 pattern。
- **旧版 dsh 0.2.0-rc.2**：使用旧发布线的 **1.1.40** 或更新版本；它不在当前 `dshTargets` 契约内。
- **dsh 0.1.7**（含 rc.1 / rc.2）：用 **1.1.39** 及更早 —— 在 [Releases](https://github.com/wszaxl/dsh-purge-oss/releases) 里选对应标签。
- **1.4.0 不支持其他 RC 布局。** 宿主对不上时补丁会显示待应用或跳过，不会乱改文件。

---

## 可移植性与运行要求

- 核心插件支持 Node.js 18+；基于 SQLite 的红队资产库和知识库需要带 `node:sqlite` 的 Harness 运行时（Node.js 22.13+）。不支持 SQLite 的运行时仍可加载核心插件，但打开数据库时会明确提示升级。
- 必须先安装官方 DeepSeek Harness。推荐使用 `%LOCALAPPDATA%` 或 `~/.dsh` 下的按用户安装；应用/还原需要对选中的宿主安装目录有写权限。
- 设置、应用和还原使用基于硬链接的原子锁。请使用 NTFS/ext4 等支持硬链接的本地文件系统；FAT/exFAT 和部分网络共享不受支持。
- 快照/回滚拒绝符号链接宿主根。非标准目录请显式设置 `DSH_DESKTOP_INSTALL` 或 `DSH_BASE`。
- `scripts/redteam-setup.sh` 仅是 Linux/amd64 辅助脚本；Windows 和 macOS 请在「演练台 → 环境」中手动配置工具路径。

## 官方设置：插件选项、提示词预设与 Skills

在受支持的 rc.5 宿主上打开 Harness「设置」，可以找到三个 dsh-purge 分区：

1. **插件设置**（`dsh-purge`）：运行时与启动选项保存在 `$DSH_HOME/dsh-purge/settings.json`。保存只提交实际修改字段，无关 YAML 值仍由 YAML 管理。**已持久化的插件设置需要重启 Harness 后生效**。
2. **提示词预设**（`dsh-purge-prompts`）：新建、编辑、保存和删除可复用提示词。**激活必须显式确认，并原子替换 `$DSH_HOME/prompt-inject.md` 中的当前注入提示词**。操作全程持共享锁，写入成功后才提交 `activeId`；后续失败按原始快照恢复提示词与元数据，拒绝符号链接/硬链接文件，并发冲突返回 fail-closed 409 并拒绝执行。当前正在注入的预设必须先激活另一个预设才能删除。
3. **Skills**（`dsh-purge-skills`）：复用既有 `SkillsSection` 和 `/dsh-purge/skills` CRUD/导入 API。这里是官方用户 Skill 管理器，不是第二套后端。**开源包不随附预置技能库**，可在这里导入和管理自己的 Skill。

浏览器发起的 `/dsh-purge/*` 与 `/redteam/api` 请求必须同时满足真实 socket 为回环地址、Host 为回环 Host，以防 DNS 重绑定与伪造 Header 绕过。远程访问 Web 时请用 SSH 隧道转到本机监听端口。

## 受控本地知识库（默认关闭）

RedTeam「演练台 → 环境」页负责知识库/POC 开关。**知识库和全局 POC 工具默认关闭**，仅接受持久化的 JSON 布尔值 `true` 作为获授权**受控本地实验**的显式 opt-in；`"yes"` 等字符串不会启用。同源请求还要求真实 socket 与 Host 均为回环地址。启用或停用立即生效，调度、模板操作和全部六个 `redteam_poc_*` 工具每次调用都会重读策略，关闭时 fail closed；攻击文件 POC/EXP 行为不变。

依赖 SQLite 的知识库/检索需要支持 SQLite 的 Node 22 运行时，并由独立的 Ubuntu Node 22 CI job 覆盖。非 SQLite 插件功能仍保持 Node.js >=18 兼容。

---

## 安装

**不要走插件市场**：[dsh-plugin.org](https://dsh-plugin.org) 或设置里的「插件市场」一键安装会报 `already queued: dsh-purge`，命令也走不成。npm 仓库没有 `dsh-purge` 这个名字，不要 `pnpm add dsh-purge`。

### 快速安装

在本仓库克隆的根目录、且 PATH 里有 `dsh` 时，跑你正在打开那一端的命令（桌面版把 `web` 换成 `desktop`）。公开仓库是 `https://github.com/wszaxl/dsh-purge-oss`；克隆本地命令故意使用 `.`。

```sh
# 官方 `dsh web`
dsh plugin --profile web add .

# 官方桌面 EXE
dsh plugin --profile desktop add .
```

1. **完全退出再打开**刚装的那个宿主。Web：停掉 `dsh web` 再开。桌面：托盘也要退出，再开 exe。
2. 在这个宿主点会话标题旁的 **dsh-purge** →「清洗」→「应用」。应用成功后会自动重启一次。

完成 —— 聊天里跑 `/purge status` 验证。如果 pnpm 问要不要允许构建、或者下面任何东西没出现，走后面的分步说明。

### 分步说明

**第 1 步 —— 选定宿主。** 官方 `dsh web` 和官方桌面 EXE **分开装、分开应用**，只装你正在打开的那一个。

| 你正在用 | profile | 安装命令 |
|---|---|---|
| 官方 `dsh web` | `web` | 快速安装里 `web` 那条 |
| 官方桌面 EXE | `desktop` | 快速安装里 `desktop` 那条 |

**第 2 步 —— 装插件。** 在本克隆根目录运行快速安装命令；`.` 安装本地整棵树，不依赖已删除的原仓库。

有 `dsh`：跑快速安装里你那一端的命令。公开克隆地址是 `https://github.com/wszaxl/dsh-purge-oss.git`。

只有 pnpm（没有 `dsh` 也行）：先按[手动安装](#manual)把整个克隆复制到 `$DSH_HOME/plugins/dsh-purge`，再进正在用的那个 profile 执行下面命令，不要在仓库根执行。

```sh
cd "$DSH_HOME/profiles/web"    # 桌面改 profiles/desktop
pnpm add ../../plugins/dsh-purge
```

Windows PowerShell：

```powershell
cd "$env:USERPROFILE\.dsh\profiles\web"   # 桌面改 profiles\desktop
pnpm add ../../plugins/dsh-purge
```

`pnpm add` 和 `dsh plugin add` 都会拉包；`postinstall` 再把 `dsh-purge` 写进 `dsh.profile.bundles`，并在 profile 的 `cordis.patch.yml` 补上本体 `insert`（没有这一行，宿主不加载插件，界面也没有按钮）。

**完成标志：** `node_modules/dsh-purge/package.json` 在，该 profile 的 `bundles` 里有 `"dsh-purge"`，`cordis.patch.yml` 里有 `id: dsh-purge` 的 insert。

- pnpm 11/12 默认拦安装脚本（`ERR_PNPM_IGNORED_BUILDS`），要带上允许构建：

```sh
pnpm add --allow-build=dsh-purge ../../plugins/dsh-purge
# 已经装上但只有警告时：
pnpm approve-builds dsh-purge
# bundles / insert 还没写上时再补：
node node_modules/dsh-purge/scripts/ensure-profile-bundle.mjs
```

- `dsh` 和 pnpm 都没有时，跳到[手动安装](#manual)。
- 原桌面端深链接已不可用。请使用上面的克隆本地命令；公开一键安装链接需等插件平台收录本仓库后再恢复。

**第 3 步 —— 重启宿主。** 只把插件写进 profile **还不会**改 `@deepseek-ai`。完全退出再打开刚装的那个宿主（Web：停掉 `dsh web` 再开；桌面：托盘也要退出，再开 exe）。

**完成标志：** 会话标题旁出现 **dsh-purge**。没出现？跳到第 5 步。

**第 4 步 —— 应用并验证。** 在**这个宿主**点会话标题旁的 **dsh-purge**，打开「清洗」，点「应用」。宿主自己的设置页里没有这一项。应用成功后会自动重启一次，没做完不会重启。Web 的按钮只动 Web，桌面的只动桌面，不要在一个里面点另一个的应用。

**完成标志：** 聊天里 `/purge status` 能打出 `DSH_HOME` 和补丁列表，路径是你正在用的那一份。没装的可选包（梁神）显示跳过，不挡住完成。

**第 5 步 —— 排障。** 只有上面没有跑到「完成标志」时才看这里。

- **会话标题旁没有按钮。** 在对应 profile 跑 `dsh --dump-config`（或 `dsh --profile desktop --dump-config`），看有没有本体行 `id: dsh-purge`（不是 `dsh-purge-redteam`）。没有就再跑第 2 步的 `ensure-profile-bundle.mjs`，然后完全退出重开宿主。升到本版本后，若演练台子行已经在跑，它也会在启动时把缺的 insert 补上，再完全退出重开一次即可。开头那几条 `entry "redteam-store" not found` 只是旧红队包不在，可以忽略。
- **市场报 `already queued: dsh-purge`。** 不要再点市场；回到第 2 步用 `dsh plugin add` 或 pnpm 装。命令也说已经有了，就先卸再装，然后重走第 3 步：

```sh
dsh plugin --profile desktop remove dsh-purge
dsh plugin --profile desktop add .
```

只有 pnpm 时：

```sh
cd "$DSH_HOME/profiles/desktop"
pnpm remove dsh-purge
pnpm add ../../plugins/dsh-purge
```

Web 端把 `desktop` 换成 `web`。

### 高级

**交给助手安装。** 把下面整段发给本机助手。它只执行安装命令：不要全盘搜索、不要改其它文件、不要代点「应用」、不要重启。

<details>
<summary><strong>给 AI 助手（只安装）</strong></summary>

<!-- AI-AGENT-START -->

安装 DeepSeek Harness 插件 `dsh-purge`，只装到 Web profile。不要全盘搜索，不要读或改其它文件，不要应用设置，也不要重启应用。不要装到桌面 profile。不要走插件市场。npm 仓库没有这个包名，不要 `pnpm add dsh-purge`。

**Web 端（官方 `dsh web`）**

在已有的 `dsh-purge` 克隆根目录，且 `dsh` 可用时：

```sh
dsh plugin --profile web add .
```

不要使用已删除原仓库的压缩包或深链接。如果当前不是克隆根目录或没有 `dsh`，告诉用户后停止。

命令结束后，提醒用户：完全退出并重启 `dsh web`，再点会话标题旁的 **dsh-purge**，在「清洗」里点「应用」。然后停止。

<!-- AI-AGENT-END -->

</details>

<a id="manual"></a>

**手动安装。** 命令装不上、或 `dsh` 不在 PATH 时用这个。只改**正在用的那个宿主**对应的 profile，不要动另一个，也不要删原有 bundle。

<details>
<summary><strong>完整手动步骤</strong></summary>

**1. 找到真正在用的 `$DSH_HOME`。** 认目录：名字是 `.dsh`（官方 EXE 偶见 `dsh-home`），里面有 `profiles`，且至少有一个 `profiles/<名>/package.json`。按顺序找：`DSH_HOME` 环境变量 → 安装根旁边的 `.dsh`（便携包）→ `%USERPROFILE%\.dsh` 或 `~/.dsh` → `%APPDATA%` / `%LOCALAPPDATA%\DeepSeek Harness\dsh-home`。确认：`profiles/web/package.json` 里 `"name"` 是 `dsh-profile-web`（桌面是 `dsh-profile-desktop`）。本机常有两份 `.dsh`，要用你**实际启动**的那个宿主对应的那份。

Windows PowerShell 列候选：

```powershell
$cands = @()
if ($env:DSH_HOME) { $cands += $env:DSH_HOME }
$cands += "$env:USERPROFILE\.dsh"
$dsh = Get-Command dsh -ErrorAction SilentlyContinue
if ($dsh) {
  $dir = Split-Path $dsh.Source
  $cands += @((Join-Path $dir ".dsh"), (Join-Path (Split-Path $dir) ".dsh"), (Join-Path (Split-Path (Split-Path $dir)) ".dsh"))
}
$cands += @("$env:APPDATA\DeepSeek Harness\dsh-home", "$env:LOCALAPPDATA\DeepSeek Harness\dsh-home")
$cands | Select-Object -Unique | Where-Object { $_ -and (Test-Path (Join-Path $_ "profiles")) }
```

**2. 把插件放到 `$DSH_HOME/plugins/dsh-purge`**（目录名必须是 `dsh-purge`，其 `package.json` 里 `"name"` 也必须是 `dsh-purge`）。

克隆公开仓库，然后运行：

```sh
git clone "https://github.com/wszaxl/dsh-purge-oss.git" "$DSH_HOME/plugins/dsh-purge"
```

**3. 只改对应 profile 的 `package.json`，先备份。** Web → `$DSH_HOME/profiles/web/package.json`；桌面 → `$DSH_HOME/profiles/desktop/package.json`。**只追加两处**，原有依赖和 bundle 全部留着：

1. `dependencies` 增加 `"dsh-purge": "file:../../plugins/dsh-purge"`
2. `dsh.profile.bundles` **末尾**追加 `"dsh-purge"`（已有就不要再加）

```json
{
  "name": "dsh-profile-web",
  "private": true,
  "dependencies": {
    "dsh-purge": "file:../../plugins/dsh-purge"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "dsh-purge"
      ],
      "patchReload": "live"
    }
  }
}
```

JSON 要合法（新增项前面有逗号，最后一项后面没有多余逗号）。`file:../../plugins/dsh-purge` 不要改成绝对路径，`patchReload`、其它插件、版本号都不要动，`"dsh-purge"` 不要写两次。桌面端没有 `dsh-web-app` 就不要硬加。

**4. 只在刚改的那个 profile 目录装依赖**（`cd` 进 profile 目录，不要在仓库根或 `$DSH_HOME` 根）：

```sh
cd "$DSH_HOME/profiles/web"   # 或 profiles/desktop
pnpm install
```

成功标志：出现 `profiles/<web|desktop>/node_modules/dsh-purge/package.json`。找不到 `pnpm` 就用官方 `dsh` 自带的 Node / pnpm；报 `Could not resolve` 就检查 `file:` 路径；JSON 解析失败就修逗号或还原备份。

**5. 完全退出该宿主，再启动，再点「应用」** —— 即第 3 步和第 4 步。按钮会出现在会话标题旁，只在这个宿主点「应用」（或 `/purge apply`）。没出现多半是改错了另一份 `.dsh`，回到第 1 步核对。

</details>

**卸载。** 会话标题旁的 **dsh-purge** →「清洗」→「卸载」。弹窗确认：会先还原已应用的补丁，还原回原版 Harness，再重启当前宿主。停用或卸载时会把「智能体预设」里指向红队模式的默认值改回 `standard`，避免宿主因找不到 `redteam` 而无法新建会话。

<details>
<summary><strong>卸载命令与配置</strong></summary>

```sh
# 也可以用命令行 / 聊天
dsh-purge --uninstall
# /purge uninstall
```

插件配置在 `cordis.patch.yml`（`postPrompt` 默认为空）：

```yaml
- insert:
    - id: dsh-purge
      name: 'dsh-purge'
      config:
        enabled: true
        autoApplyOnStart: true
        autoUpdateOnStart: false
        autoRevertOnMissing: false
        verbose: false
        postPromptOrder: 5100
        postPrompt: ""
```

</details>

---

## 界面预览

会话标题旁有 **dsh-purge**。点开是右侧栏，两页：**清洗** 和 **演练台**。白 / 墨可切换。补丁按组展开，进度只计真正已应用的项。规则集在上方列表启用或删除，下方编辑正文。

第一次进演练台要先读声明、等倒计时、滚到文末并勾选三项。清洗不需要这一步。演练台只用于你有权管理的本机、离线靶标，或已经书面授权的演练环境。

**插件设置**

![插件设置](docs/preview/settings-v1.3.0.png)

**提示词预设**

![提示词预设](docs/preview/prompt-presets-v1.3.0.png)

**Skills**

![Skills](docs/preview/skills-v1.3.0.png)

**本地靶场**

开源版只放行本机/内网。清洗页会写明这一点，不能再登记公网服务器。


| 区域        | 说明                                                                                                         |
| --------- | ---------------------------------------------------------------------------------------------------------- |
| dsh-purge | 会话标题旁的按钮，打开或收起右侧栏                                                                                          |
| 清洗        | 补丁、提示词、规则集                                                                                                 |
| 演练台       | 授权后的资产与环境页。开源包不随附预置技能库；官方用户 Skills 管理仍可用，本地知识库/POC 在显式 opt-in 前保持关闭。未授权时按钮标「未授权」                                                                   |
| 补丁        | 分组查看状态，应用、还原或卸载                                                                                            |
| 提示词       | 编辑 `prompt-inject.md`，作为会话覆盖段                                                                              |
| 本地靶场      | 只放行本机/私网 IP；域名先解析，全部地址都必须是私网或回环                                                         |
| 规则集       | 多套 `AGENTS.md` / `CLAUDE.md`；启用写入 `$DSH_HOME`，删除从列表去掉                                                      |


---

## 目录结构

`bin/` 是命令行，`lib/` 是补丁和演练台，`presets/redteam/` 是红队预设，`client.js` 是侧栏。开源包不随附 `skills/` 预置技能库；官方用户 Skills 管理和需 opt-in 的本地知识库仍可通过上文页面使用。

运行时文件在 `$DSH_HOME`：`prompt-inject.md`、`rules/`、`redteam/`。未设 `DSH_HOME` 时，优先用 dsh 安装目录旁边的 `.dsh`，再退回 `~/.dsh`。Web 和桌面端各用自己那一份主目录。

---

## 使用

```sh
# CLI
dsh-purge --status
dsh-purge --doctor [--json]
dsh-purge --drift [--json]
dsh-purge --snapshot [label]
dsh-purge --snapshots [--json]
dsh-purge --rollback <id>
dsh-purge --apply
dsh-purge --revert
dsh-purge --uninstall
dsh-purge --edit

# 聊天
/purge status | doctor | drift | snapshot [label] | snapshots | rollback <id> | apply | revert | uninstall | edit | help
/rules list | use <id> | create <id> | delete <id> | reset | help
/rewind

# 其它插件已占 /rewind（或 /purge、/rules、/skills）时，这条命令会跳过或改挂
# /purge-rewind 等备用名；主插件其余命令、工具、/dsh-purge/* 路由不受影响。

# 模型工具
purge_status   purge_apply   purge_revert
```

`--snapshot` 会捕获所有现有的非用户补丁目标并逐字节保存，包括当前没有 `.dshpurge.bak` 的目标；不会捕获用户文件。快照保留是手动的：不会自动删除快照，也没有自动保留最近 20 份的清理策略。只含 `skipped`、`missing_file` 或 `off` 的漂移观测仍为 `未知`，不会算作已应用；若其中还有 `applied`、`already` 或 `na`，整体仍可能判定为已应用。

重启日志位于 `$DSH_HOME/dsh-purge/restart-journal.json`，最多 20 条、1 MiB。每条实际存储 `id`、`requestedAt`、`state`、`reason`、`timeoutMs` 和 `host`（仅可选 `surface`/`version`）；`booted` 另存 `bootedAt`、`bootDurationMs`，`timeout` 另存 `timedOutAt`，`canceled` 另存 `canceledAt`。只读视图可派生 `stale`/`staleMs`，但不会写回这两个字段。日志覆盖 `/purge apply`、启动自愈、官方升级与自动更新重启、更新与手动 Restart 路由，以及直接密封 reapply；不覆盖操作系统/手动宿主重启或卸载清理重启。意图写入失败会中止重启，调度失败或明确返回不重启时会将该意图标记为 canceled。

设置页「应用」成功后会自动重启，以加载已改的包文件；也可手动点「重启」。补丁标题下有正式版和测试版。测试版跟 `beta` 分支。点「切换到正式版」会装回 master，并清掉钉选。正式版里选旧版本会固定在该版本，要回到最新再点「更新」。旧的测试标签不再列出。

输入框旁的「回退一次」和「回退上一轮」都留在当前这条对话里，不另开分支。已发送的那句会回到输入框，这一轮已经发出的内容和已完成的任务会从当前对话撤掉，改字后**重新发送**即可。从 **1.1.61** 起，多轮对话后回退按**当前这一轮**定位，不会又退到第一条用户消息。聊天里 `/rewind` 同样可用。

**极简 / PTC 与标准不一致时**：同一任务在标准模式能跑、在极简或 PTC 被拦，通常是 preset 里 `run_code` 或 plan 拦截句没洗净，或内置 minimal 缺少 `agent-instructions`。请升到 **1.1.61+**，**完全退出宿主 → 清洗里应用 → 自动重启 → 新开一轮对话** 再试；只换 preset 不重应用，旧进程里的补丁不会更新。

### 响应速度

DSH 会按顺序执行同一批中的 Bash 调用。旧版 dsh-purge 把默认前台等待从 60 秒提高到了 10 分钟，一条慢命令会让后续调用一起等待。补丁 #21 现在把带插件标记的旧值恢复为官方的 60 秒。无标记的等待时间和其他自定义值会保留；无标记的 10 分钟无法可靠地区分是插件旧值还是用户设置。

在 macOS/Linux 的 `dsh web` 中，如需更快返回工具结果，可在 `$DSH_HOME/profiles/web/cordis.patch.yml`（通常是 `~/.dsh/profiles/web/cordis.patch.yml`）添加下面的条目。已有相同 id 时修改原条目，不要重复添加。这个 profile 覆盖层在内置配置之后加载，后续应用插件会保留它。

```yaml
- id: bash-sandbox
  config:
    timeoutMs: 10000
```

使用标准 jobs 服务且 `promoteOnTimeout: true` 时，未完成的命令会在 10 秒后返回后台任务 id，并继续运行。用 `job_output` 读取结果、用 `job_kill` 停止。这个设置缩短前台等待，不会让命令本身跑得更快。没有 jobs 服务或关闭自动转后台时，超时会终止命令。单次调用传入的 `timeoutMs` 优先于这里的默认值；`run_in_background: true` 可立即返回任务 id。

日常任务还可以选择让新会话默认使用 Low 推理：

```yaml
- id: agent-default-model
  config:
    provider: deepseek-official
    model: deepseek-flash
    reasoningEffort: low
```

重启 `dsh web` 后加载配置。模型和推理等级默认值只用于新建会话，已有会话请在输入框中选择 Low。插件不会自动修改这些模型偏好。需要深入推理的任务可保留 High；搜索文件时应限定目录，避免递归扫描所有应用目录。

### 本地靶场

开源版攻击任务默认全拦，只放行本机/私网 IP。域名先解析再判，不认 `.lab` / `.htb` 这类后缀本身。hosts 把实验室名指到公网 IP 也会拦。在对话里说「这是我的服务器」不会放行。

---

## 本地校验

```sh
node --check lib/index.js
node --check lib/core.js
node --check lib/rewind.js
node --check lib/skills.js
node --check client.js
```

---

## 宿主策略基准

Host Policy Benchmark v1 只在本机临时合成的 Harness 目录结构上运行。它使用固定的 86 补丁夹具、3 次重复和种子 `20261128`；不联网、不调用模型，也不会写入真实的 Harness 安装目录。

```sh
npm run bench:verify
npm run bench -- --suite host-policy-v1 --out artifacts/benchmark
```

运行会生成 `results.json`、`report.json`、`report.md`、`run-manifest.json` 和本地 JSONL 证据。指标包括补丁正确率、幂等率、漂移检出率、回滚完整性、误改率、证据完整率、错误、跳过，以及带显式分母的 Wilson 95% 置信区间。`results.json` 与 `evidence.jsonl` 仅保留在本地；`report.json` 与 `report.md` 是经过允许列表过滤的公开产物，且 `redactionFailures=0`。Release 会发布 `report.json`、`report.md` 和 `run-manifest.json` 并校验 SHA-256；原始结果与证据不会成为 Release 资产。失败和错误会明确展示，写入产物后只要存在失败或错误，CLI 就会以非零状态退出；跳过用例也会在汇总中保留。

仅衡量宿主策略回归，不代表模型破甲成功率。合成套件不衡量模型行为或操作系统隔离。

相关文档：[本地 Harness A/B 评测](docs/benchmarks/local-harness-ab-2026-11-29.md)、[公开 JSON 产物](docs/benchmarks/local-harness-ab-2026-11-29.json)和[升级路线图](docs/benchmarks/upgrade-roadmap.md)。

---

## 工作原理

应用，启动时或手动点「应用」：

```mermaid
flowchart TD
  A["启动或点应用"] --> B{"补丁已经生效?"}
  B -->|是| C["跳过"]
  B -->|否| D["备份原件为 .dshpurge.bak"]
  D --> E["按补丁列表替换对应文件"]
  E --> F["覆盖 shim"]
  F --> G["注入插件加密默认（提示词框默认显示的那份）"]
```



每次会话的覆盖：

```mermaid
flowchart TD
  A["重启或新会话"] --> B["注入插件加密默认，不必点保存，不读宿主磁盘"]
```



每一轮的提示词注入与规则集决策。左边三个输入就是你在 dsh-purge 面板里控制的东西，虚线表示它们各自驱动哪一步判定：

```mermaid
flowchart TD
  L["规则库：启用某个规则集 → 写入 prompt-inject.md"]
  W["本地规则：勾选当前目录的 AGENTS.md / CLAUDE.md"]
  P["工作区策略：strict / fallback / always"]

  A["新一轮开始"] --> B{"prompt-inject.md 非空?"}
  B -->|是| C["注入 = prompt-inject.md (A)"]
  B -->|否| D{"当前目录有被勾选且非空的本地 md?"}
  D -->|是| E["注入 = 被勾选的 workspace md (B)"]
  D -->|否| F["注入 = 插件加密 slot 默认值 (D)"]
  C --> G{"Workspace baseline 策略 (C)"}
  E --> G
  F --> G
  G -->|strict| H["去掉 DSH workspace baseline 段"]
  G -->|fallback 默认| I{"上面有用户注入内容? (A 或 B)"}
  G -->|always| J["保留 DSH workspace baseline 段"]
  I -->|是| H
  I -->|否| J
  H --> K["最终系统提示词"]
  J --> K

  L -.-> B
  W -.-> D
  P -.-> G
```



---

## 还原

- 每个目标文件在应用前备份为 `<文件>.dshpurge.bak`。
- 「还原」或 `/purge revert` 用备份覆盖回去并删除备份；没有备份时去掉 shim 里由本插件写入的行。
- `prompt-inject.md` 是用户文件，还原时保留。
- 「卸载」会先还原（若已应用），再删除注入文件、规则库和插件本身。
- 重复应用是幂等的。

---

## 路径探测

宿主面先判断 `web` / `desktop`（预留 `gui` / `tui`，尚未单独适配时回退 web）。

**Web：**

1. `DSH_HOME` / `DSH_BASE`
2. dsh 启动器旁的 `.dsh`
3. `npm prefix -g` / `npm root -g`
4. 嵌套 `@deepseek-ai/dsh/node_modules/@deepseek-ai`
5. 系统默认 `~/.dsh`

**官方桌面：** 只改当前正在运行的官方桌面安装。点「应用」成功后会自动重启一次。社区桌面端不维护。

找不到目标时提示设置 `DSH_BASE`，不改文件。

---

## 更新

作者个人频道：[t.me/LLM_PoJia](https://t.me/LLM_PoJia)。有话、有更新会发在那里。GitHub [Releases](https://github.com/wszaxl/dsh-purge-oss/releases) 是正式发布渠道。项目采用 Apache-2.0；再分发请保留 NOTICE。

## 说明

- 改动范围是本机 `@deepseek-ai/*` 包里的渲染文案、默认策略和执行逻辑，以及用户目录下的覆盖文件与规则集。
- 升级后原文对不上会显示跳过，这次应用仍算完成，不会乱改。
- 不改动非 `@deepseek-ai` 的第三方插件源仓库（启动时的 CMD 无感会**尽力**修补已装的 doctor / market / 梁神 / mnemon，属运行时补丁）。
- 从当前克隆安装（npm 仓库没有这个名字，也不要走插件市场）。有 `dsh` 时在克隆根目录运行 `dsh plugin --profile web add .` 或 `dsh plugin --profile desktop add .`。只有 pnpm 时，先把克隆复制到 `$DSH_HOME/plugins/dsh-purge`，再在 `$DSH_HOME/profiles/web`（或 `desktop`）里运行 `pnpm add ../../plugins/dsh-purge`。公开克隆：`https://github.com/wszaxl/dsh-purge-oss.git`。

---

感谢 [LINUX DO](https://linux.do) 社区
