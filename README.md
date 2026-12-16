# Teams Backgrounds

A Windows Tauri desktop utility that converts a local video or a video URL with bundled FFmpeg and yt-dlp, then adds it to the Microsoft Teams local background folder. If a file with that name already exists, it is backed up before replacement.

## Compatibility note

Microsoft's [documented Teams workflow](https://support.microsoft.com/en-us/teams/meetings/change-your-background-in-microsoft-teams-meetings) accepts user-uploaded **.JPG, .PNG, or .BMP** images. It does not document custom animated video backgrounds. This app uses the unofficial workaround of adding an MP4 to the Teams package's local background folder. Teams updates can change how local backgrounds work, and the workaround may stop working without notice. Use at your own risk.

The app only looks for backgrounds in:

```text
%LOCALAPPDATA%\Packages\MSTeams_8wekyb3d8bbwe\LocalCache\Microsoft\MSTeams\Backgrounds
```

If that folder is absent, this Teams installation may use a different storage location or has not downloaded its backgrounds. The app does not create the folder or write into other locations.

## Requirements

- Windows 10 or later
- Node.js 20.19+ or 22.12+
- Rust and the [Tauri Windows prerequisites](https://tauri.app/start/prerequisites/)
- Git LFS for the bundled FFmpeg and yt-dlp binaries when cloning the repository

## Run

For a fresh checkout, install Git LFS before cloning so the bundled executables are downloaded:

```powershell
git lfs install
git clone https://github.com/magiva/teams_backgrounds.git
cd teams_backgrounds
npm ci
npm run tauri dev
```

Choose a local video or paste a video page URL supported by yt-dlp, then choose **Convert & install**. Only use URLs when you have permission to download their content. The bundled yt-dlp downloads a single video to a temporary folder, and the app removes that folder after processing. Both tools run as hidden background processes; the app displays download/conversion progress and shows yt-dlp and FFmpeg warnings and errors in the window. The output MP4 uses the local filename or downloaded title and is saved directly to the Teams background folder. If a file with the same name already exists, it is backed up first. The app ships with pinned Windows x64 FFmpeg 9.1 LGPL shared and yt-dlp builds; users do not need to install either tool or add them to `PATH`. Local files stay on this computer; URL downloads are retrieved directly by yt-dlp.

The window sizes itself to the content and centers on the current display. If the full content cannot fit in that display's usable area, the window is capped to the available space and the content remains scrollable.

The app first tries NVIDIA NVENC (`h264_nvenc`) for faster H.264 encoding, then falls back to Windows Media Foundation (`h264_mf`) if NVENC is unavailable or fails. The bundled FFmpeg does not use GPL-only `libx264`. Output is an MP4 with `yuv420p` pixel format, no audio, a 30 fps frame rate, and a 1920x1080 canvas. The source aspect ratio is preserved and any unused canvas area is padded, so the video fits without cropping.

An existing file with the same name is backed up to:

```text
%LOCALAPPDATA%\Packages\MSTeams_8wekyb3d8bbwe\LocalCache\Microsoft\MSTeams\Backgrounds\Backups
```

Close Teams before installing if Windows reports that the destination file is in use. Restart Teams after installing if the new background is not visible. Restore a backup manually by copying the desired `.backup.mp4` over its original filename.

Build the Windows installer with:

```powershell
npm run tauri build
```

Install the generated NSIS setup executable from `src-tauri\target\release\bundle\nsis`. The installer includes FFmpeg and its required DLLs in the application resources; copying only the raw `teams-backgrounds.exe` does not include those resources. Bundled tool versions, provenance, and license information are in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

## Releases and updates

The Windows release workflow runs when a `v*` version tag is pushed. It builds the NSIS installer and creates a **draft GitHub Release** for review before publication. To release an update, bump the version consistently in `package.json`/`package-lock.json`, `src-tauri\Cargo.toml`, and `src-tauri\tauri.conf.json`, commit the change, then push a matching tag (for example, `v0.2.0`). Review and publish the resulting draft under GitHub Releases. Users can update by downloading and running the latest published installer; the app does not silently update itself.

Download the [latest published Windows installer](https://github.com/magiva/teams_backgrounds/releases/latest).

To update a source checkout, run `git pull` and rebuild with the commands above.

Support development: [Buy me a coffee](https://buymeacoffee.com/magiva).
