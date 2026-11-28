dsh-purge __VERSION__ - Windows quick install

1. Install the official DeepSeek Harness and make sure `dsh` is on PATH.
2. Extract this ZIP and open PowerShell in the extracted folder.
3. Run:

   powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Profile web

   For the desktop app, use:

   powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Profile desktop

4. Completely quit and reopen DeepSeek Harness.
5. Open dsh-purge -> Clean/清洗 -> Apply/应用.
6. Verify in chat with: /purge status

The installer verifies the npm tarball SHA-256 before installing. It does not
run as administrator, does not touch system files, and does not apply host
patches automatically. You can uninstall through the official dsh plugin
command or the Harness plugin manager.
