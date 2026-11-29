# dsh-purge __VERSION__ 下载与安装

Release 页面：https://github.com/wszaxl/dsh-purge-oss/releases/tag/v__VERSION__

## 选择下载包

| 文件 | 适用平台 | 用途 |
| --- | --- | --- |
| [`dsh-purge-__VERSION__-windows.zip`](https://github.com/wszaxl/dsh-purge-oss/releases/download/v__VERSION__/dsh-purge-__VERSION__-windows.zip) | Windows 10/11 | 推荐，包含 PowerShell 一键安装脚本、npm 包和说明。 |
| [`dsh-purge-__VERSION__-linux-macos.tar.gz`](https://github.com/wszaxl/dsh-purge-oss/releases/download/v__VERSION__/dsh-purge-__VERSION__-linux-macos.tar.gz) | Linux / macOS | 推荐，包含 Shell 一键安装脚本、npm 包和说明。 |
| [`dsh-purge-__VERSION__.tgz`](https://github.com/wszaxl/dsh-purge-oss/releases/download/v__VERSION__/dsh-purge-__VERSION__.tgz) | 任意平台 | npm 标准包，适合脚本化安装或二次封装。 |
| [`dsh-purge-__VERSION__.zip`](https://github.com/wszaxl/dsh-purge-oss/releases/download/v__VERSION__/dsh-purge-__VERSION__.zip) | 任意平台 | 完整源码与文档，适合手动安装和审查。 |
| [`release-manifest.json`](https://github.com/wszaxl/dsh-purge-oss/releases/download/v__VERSION__/release-manifest.json) | 任意平台 | 发布元数据与源码 ZIP 的 SHA-256。 |
| [`report.json`](https://github.com/wszaxl/dsh-purge-oss/releases/download/v__VERSION__/report.json) | 任意平台 | 白名单过滤后的 Host Policy Benchmark 聚合报告。 |
| [`report.md`](https://github.com/wszaxl/dsh-purge-oss/releases/download/v__VERSION__/report.md) | 任意平台 | Host Policy Benchmark 可读报告与限制说明。 |
| [`run-manifest.json`](https://github.com/wszaxl/dsh-purge-oss/releases/download/v__VERSION__/run-manifest.json) | 任意平台 | 本次合成 benchmark 的套件、夹具与提交元数据。 |
| [`SHA256SUMS.txt`](https://github.com/wszaxl/dsh-purge-oss/releases/download/v__VERSION__/SHA256SUMS.txt) | 任意平台 | 所有其他下载文件的 SHA-256 校验值。 |

原始 `results.json` 与 `evidence.jsonl` 只保留在本地，不是 Release 资产。宿主策略回归结果不代表模型破甲成功率。

## Windows

1. 下载并解压 `dsh-purge-__VERSION__-windows.zip`。
2. 确认官方 DeepSeek Harness 已安装，且 `dsh` 命令在 PATH 中。
3. 在解压目录打开 PowerShell，运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Profile web
```

桌面版把 `web` 改成 `desktop`。

4. 完全退出并重新打开 Harness。
5. 打开 **dsh-purge → 清洗 → 应用**。
6. 在聊天中运行 `/purge status` 验证。

## Linux / macOS

1. 下载并解压：

```sh
tar -xzf dsh-purge-__VERSION__-linux-macos.tar.gz
cd dsh-purge-__VERSION__-linux-macos
```

2. 确认 `dsh` 在 PATH 中，然后运行：

```sh
chmod +x ./install.sh
./install.sh web
```

桌面版使用 `./install.sh desktop`。

3. 完全退出并重新打开 Harness。
4. 打开 **dsh-purge → 清洗 → 应用**。
5. 在聊天中运行 `/purge status` 验证。

## 手动安装

解压源码 ZIP 后，在仓库根目录运行：

```sh
dsh plugin --profile web add .
# 桌面版：
dsh plugin --profile desktop add .
```

然后重启对应 Harness，打开 dsh-purge 并点击应用。

## 校验下载文件

先下载 `SHA256SUMS.txt` 和需要校验的文件到同一目录。

Windows PowerShell：

```powershell
Get-FileHash .\dsh-purge-__VERSION__-windows.zip -Algorithm SHA256
```

Linux / macOS：

```sh
sha256sum -c SHA256SUMS.txt
```

macOS 没有 `sha256sum` 时，可安装 GNU Coreutils，或使用 `shasum -a 256` 逐文件核对。

## 运行要求

- 核心插件：Node.js >=18。
- SQLite 知识库/检索：Node.js >=22.13，且运行时支持 `node:sqlite`。
- 安装目标目录必须可写。
- 快照功能要求 NTFS/ext4 硬链接支持，不支持符号链接宿主根。

## 安全说明

安装脚本不需要管理员权限，不修改系统文件，不会自动应用宿主补丁。只有你在 Harness 中显式点击“应用”后，才会写入对应 profile 的宿主文件。卸载请使用官方 `dsh plugin` 命令或 Harness 插件管理器。
