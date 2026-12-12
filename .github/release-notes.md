## Downloads

| System | File |
|---|---|
| Windows 10/11 (64-bit) | `CS3-<version>-windows-x64-installer.exe` — installs for your user, no administrator needed |
| Windows, no install | `CS3-<version>-windows-x64-portable.exe` or `…-portable.zip` |
| macOS, Apple silicon | `CS3-<version>-macos-arm64.dmg` (or `.zip`) |
| macOS, Intel | `CS3-<version>-macos-x64.dmg` (or `.zip`) |
| Linux (any distribution) | `CS3-<version>-linux-x64.AppImage` / `…-linux-arm64.AppImage` |
| Debian / Ubuntu | `CS3-<version>-linux-x64.deb` / `…-linux-arm64.deb` |
| Linux, tarball | `CS3-<version>-linux-<arch>.tar.gz` |

`SHA256SUMS.txt` lists a checksum for every file.

### First launch

- **Windows**: the packages are not code-signed, so SmartScreen may say "Windows protected your PC" — choose *More info → Run anyway*.
- **macOS**: the app is not notarised. Open it with right-click → *Open* the first time, or run `xattr -dr com.apple.quarantine "/Applications/CloudStream 3 Desktop.app"`. FFmpeg and FFprobe ship inside both the Apple silicon and Intel packages; download tools (`aria2c`, `yt-dlp`) and the native player (`mpv`) can be installed in-app from Settings, or via Homebrew (`brew install mpv aria2`).
- **Linux**: make the AppImage executable (`chmod +x CS3-*.AppImage`). It needs FUSE 2 (`sudo apt install libfuse2`, or `libfuse2t64` on Ubuntu 24.04), or run it with `--appimage-extract-and-run`; on Ubuntu 23.10 and later, started from a terminal it may also need `--no-sandbox`. The `.deb` needs neither. FFmpeg and FFprobe ship in the package, and `aria2c` / `yt-dlp` install in-app from Settings; for hardware-accelerated native playback install your distribution's `mpv` package (e.g. `sudo apt install mpv` — the `.deb` recommends it).

Everything you set up — repositories, extensions, library, history — is kept across updates.

[Code signing policy](https://github.com/dipenparmar12/cs3#code-signing-policy)
