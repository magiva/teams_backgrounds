# Teams Backgrounds

Replace a registered Microsoft Teams animated background with one of your own MP4 videos. The app scans Teams’ local background slots, displays them in a responsive preview grid, and replaces only the slot you select.

The app bundles FFmpeg and yt-dlp, so you do not need to install or configure either tool for conversion and installation. Existing files are backed up before replacement.

> **Unofficial workaround:** Microsoft documents custom Teams backgrounds as still images (.JPG, .PNG, or .BMP), not video. This app places an MP4 in Teams' local background folder, an undocumented approach that may stop working after a Teams update. Use at your own risk.

## Get the app

Download either package from [the latest release](https://github.com/magiva/teams_backgrounds/releases/latest):

- **Windows installer** (`Teams.Backgrounds_0.2.5_x64-setup.exe`) installs the app and bundled tools.
- **Portable ZIP** (`Teams-Backgrounds-Portable-v0.2.5.zip`) runs without an installer or administrator access when extracted with the included `ffmpeg` and `yt-dlp` folders intact. It does not include the paused Live camera/virtual-camera feature.

The app is for Windows 10 and later.

## Use it

1. Open Teams and launch it at least once so Teams has downloaded its built-in animated backgrounds.
2. Open Teams Backgrounds and choose **Scan available slots**.
3. Hover over a slot to preview its current MP4, or select it when you want to replace that exact animated background.
4. Choose a local video file or enter a video page URL supported by yt-dlp.
5. Select a conversion preset (Balanced is selected by default).
6. Choose **Convert & install** to normalize the video, or **Copy compatible MP4 & install** to install a compatible MP4 unchanged.
7. Close Teams if Windows reports that the destination file is in use, then restart Teams if the replacement does not appear immediately.

The app deliberately replaces an existing registered animated slot instead of inventing a new catalogue entry. Teams must already have downloaded the slot and its MP4 file. The six supported built-in slots are Blue Sparkles Holiday, Feeling Dreamy 2, 4, 5 and 7, and Holiday Lights.

The copy-only option checks that a local `.mp4` is H.264 video in `yuv420p` at exactly 640×360 and 30 fps, and that FFmpeg can decode its first frame. Audio streams are allowed and remain unchanged. If those checks pass, the app copies the file unchanged; it does not re-encode or check every frame. Teams' MP4 support is undocumented, so this is a compatibility check, not a guarantee. Other formats or dimensions should use **Convert & install**. The app saves the MP4 using the video's filename (or downloaded title). If that filename already exists in the Teams folder, the original is backed up before replacement.

### Conversion presets

| Preset | Output target | Best for |
| --- | --- | --- |
| **Fast** | 640×360 canvas; 30 fps; 4 Mbps | Smaller or quicker conversions |
| **Balanced** (default) | 640×360 canvas; 30 fps; 8 Mbps | A consistent Teams-compatible 16:9 output |
| **Quality** | 640×360 canvas; 30 fps; 12 Mbps | Higher bitrate where the source has enough detail |

All presets encode H.264 MP4 video with `yuv420p` at exactly 640×360 and 30 fps, with no audio. The source aspect ratio is preserved and unused space is padded to fit the 16:9 canvas. The bitrate is a target, not a guarantee of output file size or conversion time.

The app tries NVIDIA NVENC first, then Intel Quick Sync, Windows Media Foundation, and bundled OpenH264 software encoding. If a hardware encoder is unavailable or unsupported, conversion continues with the next encoder. Hardware, source resolution, frame rate, duration, and the selected preset all affect conversion speed. The bundled FFmpeg build does not use GPL-only `libx264`.

## Backups and restore

The first replacement of a Teams slot is backed up in the Teams folder’s `Backups` subfolder using a timestamped filename. Repeated replacements keep both the original and previous timestamped versions.

To restore an original manually, close Teams and copy the desired `.backup.mp4` over the matching slot filename.

## Window behavior

The desktop window is resizable and uses responsive layouts. Tabs, controls, the animated-slot grid, status cards, and install actions rearrange or wrap as the window becomes narrower; content scrolls instead of resizing the window.

## Video URLs and privacy

yt-dlp downloads one video to a temporary folder, which the app removes after processing. Only use URLs when you have permission to download their content. Local files and backups stay on this computer; URL downloads are retrieved directly by yt-dlp. Both tools run in the background, and the app shows progress and relevant warnings or errors.

The app searches common Microsoft Teams background locations and selects the folder with the strongest MP4 and thumbnail signal. For the current new Teams installation it normally uses:

```text
%LOCALAPPDATA%\Packages\MSTeams_8wekyb3d8bbwe\LocalCache\Microsoft\MSTeams\Backgrounds
```

It does not create the folder or write to another location. If the folder is missing, your Teams installation may use a different location or may not have downloaded its backgrounds yet.

Existing backgrounds are backed up in the `Backups` subfolder. To restore one, close Teams and copy the desired `.backup.mp4` over its original filename. Close Teams before installing if Windows reports that the destination file is in use.

## Build from source

### Requirements

- Windows 10 or later
- Node.js 20.19+ or 22.12+
- Rust and the [Tauri Windows prerequisites](https://tauri.app/start/prerequisites/)
- Visual Studio C++ x64 build tools
- Git LFS for the bundled FFmpeg and yt-dlp files

Clone with Git LFS enabled, install frontend dependencies, then run the desktop app:

```powershell
git lfs install
git clone https://github.com/magiva/teams_backgrounds.git
Set-Location .\teams_backgrounds
npm ci
npm run tauri dev
```

Build the Windows installer:

```powershell
npm run build
npm run tauri build
```

The NSIS installer is generated under `src-tauri\target\release\bundle\nsis`. It includes FFmpeg and yt-dlp. Copying only the application executable is not sufficient for a portable setup unless the accompanying resource folders are retained. Tool versions, sources, and license details are listed in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

## Releases and updates

Windows installers are published on the [GitHub Releases page](https://github.com/magiva/teams_backgrounds/releases). The app does not update itself; download and run the latest installer to update.

To build a release, update the version in `package.json`/`package-lock.json`, `src-tauri\Cargo.toml`, and `src-tauri\tauri.conf.json`, commit the change, and push a matching `v*` tag. GitHub Actions builds an NSIS installer and creates a draft release for review before publication.

## Support

If you find the app useful, [buy me a coffee](https://buymeacoffee.com/magiva).
