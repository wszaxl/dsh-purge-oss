# Installation and Verification Matrix

Use the official [latest Release](https://github.com/wszaxl/dsh-purge-oss/releases/latest). The examples below use v1.3.1; replace the version when installing a newer release.

## Prerequisites

- Install the official DeepSeek Harness first.
- Ensure the `dsh` command is on `PATH`.
- Use Node.js 18+ for the core plugin. SQLite-backed RedTeam assets require Node.js 22.13+ with `node:sqlite`.
- On Windows, prefer a per-user Harness install under `%LOCALAPPDATA%`.
- On macOS/Linux, prefer a per-user install under `~/.dsh`.
- Apply/Restore requires write access to the selected Harness installation.

## Platform matrix

| OS | Download | Extract | Install Web profile | Install Desktop profile |
| --- | --- | --- | --- | --- |
| Windows 10/11 | `dsh-purge-1.3.1-windows.zip` | Explorer or `Expand-Archive` | `.\install.ps1 -Profile web` | `.\install.ps1 -Profile desktop` |
| macOS | `dsh-purge-1.3.1-linux-macos.tar.gz` | `tar -xzf dsh-purge-1.3.1-linux-macos.tar.gz` | `./install.sh web` | `./install.sh desktop` |
| Linux | `dsh-purge-1.3.1-linux-macos.tar.gz` | `tar -xzf dsh-purge-1.3.1-linux-macos.tar.gz` | `./install.sh web` | `./install.sh desktop` |

## Windows

```powershell
Expand-Archive .\dsh-purge-1.3.1-windows.zip -DestinationPath .
cd .\dsh-purge-1.3.1-windows
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Profile desktop
```

Use `-Profile web` for the Web host. The installer verifies the bundled npm tarball SHA-256 before calling `dsh plugin add`.

## macOS and Linux

```sh
tar -xzf dsh-purge-1.3.1-linux-macos.tar.gz
cd dsh-purge-1.3.1-linux-macos
chmod +x ./install.sh
./install.sh desktop
```

Use `./install.sh web` for the Web host. The installer requires `sha256sum` or `shasum` and verifies the npm tarball before calling `dsh plugin add`.

## Post-install verification

1. Completely quit and reopen the selected Harness surface.
2. Open the dsh-purge dock.
3. Run the read-only doctor command:

```sh
dsh-purge --doctor --json
```

4. Confirm the reported surface, host version, and plugin root match the intended installation.
5. In Harness chat, run:

```text
/purge status
```

6. Apply patches only after reviewing the doctor output and creating a snapshot:

```sh
dsh-purge --snapshot "pre-apply"
```

Then use **Clean → Apply** in the dock.

## Source checkout verification

```sh
npm run bench:verify
npm run bench -- --suite host-policy-v1 --out artifacts/benchmark
npm test -- --summary-json test-summary.json
node scripts/verify-release.mjs
```

## Common failures

| Symptom | Likely cause | Action |
| --- | --- | --- |
| `dsh` not found | Harness CLI is not on `PATH` | Reopen the terminal or reinstall/repair the official Harness CLI |
| Doctor reports `web` for a desktop install | Surface discovery lacked desktop context | Set `DSH_SURFACE=desktop` and `DSH_DESKTOP_INSTALL` explicitly for CLI diagnostics |
| SHA-256 mismatch | Download is incomplete or from an untrusted mirror | Delete the archive and download again from the official Release |
| Plugin missing after install | Wrong profile or Harness was not restarted | Install into the intended profile and fully restart Harness |
| Patches stay pending | Host layout/version is unsupported or drifted | Run doctor, record the host version, and do not force-apply |
| Restore leaves residual patches | Best-effort revert or startup settle re-applied changes | Disable the plugin, restore the approved snapshot, restart, and verify doctor state |
| Operation lock remains | Previous process exited without releasing the lock | Confirm the owner PID is gone before removing the stale lock; never delete an active lock |

## Safety notes

- The kit installers do not apply host patches automatically.
- They do not use `sudo` or administrator privileges.
- Do not run `curl … | sh` or `iwr … | iex` from an unverified mirror.
- Do not publish doctor output until absolute paths and private host details are redacted.
