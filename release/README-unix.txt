dsh-purge __VERSION__ - Linux/macOS quick install

1. Install the official DeepSeek Harness and make sure `dsh` is on PATH.
2. Extract this archive and open a terminal in its dsh-purge-__VERSION__-linux-macos folder.
3. Run:

   chmod +x ./install.sh
   ./install.sh web

   For the desktop app, use:

   ./install.sh desktop

4. Completely quit and reopen DeepSeek Harness.
5. Open dsh-purge -> Clean/清洗 -> Apply/应用.
6. Verify in chat with: /purge status

The installer verifies the npm tarball SHA-256 before installing. It does not
use sudo, does not touch system files, and does not apply host patches
automatically. You can uninstall through the official dsh plugin command or
the Harness plugin manager.
