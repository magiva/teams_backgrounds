# Teams Backgrounds

Turn a video into an MP4 Teams background and install it in the local Teams backgrounds folder. The app bundles FFmpeg and yt-dlp, so you don't need to install or configure either tool separately.

> **Unofficial workaround:** Microsoft documents custom Teams backgrounds as still images (.JPG, .PNG, or .BMP), not video. This app places an MP4 in Teams' local background folder, an undocumented approach that may stop working after a Teams update. Use at your own risk.

## Get the app

Download and run the Windows installer from the [latest release](https://github.com/magiva/teams_backgrounds/releases/latest). The app is for Windows 10 and later.

## Use it

1. Open Teams Backgrounds and choose a local video file, or enter a video page URL supported by yt-dlp.
2. Select a conversion preset (Balanced is selected by default).
3. Choose **Convert & install** and follow the progress in the app.
4. Restart Teams if the background does not appear.

The app checks that the Teams background folder and bundled tools are available. It saves the MP4 using the video's filename (or downloaded title). If that filename already exists in the Teams folder, the original is backed up before replacement.

### Conversion presets

| Preset | Output target | Best for |
| --- | --- | --- |
| **Fast** | Up to 1920×1080 without upscaling; keeps the source frame rate; 4 Mbps | Smaller or quicker conversions, especially for low-resolution video |
| **Balanced** (default) | 1920×1080 canvas; 30 fps; 8 Mbps | A consistent 16:9 output that fits without cropping |
| **Quality** | 1920×1080 canvas; 30 fps; 12 Mbps | Higher bitrate where the source has enough detail |

All presets encode H.264 MP4 with `yuv420p` and remove audio. Balanced and Quality preserve the source aspect ratio and pad unused space to fit a 16:9 canvas. Fast preserves the source frame rate and does not upscale small videos; its output dimensions may not be 16:9. The bitrate is a target, not a guarantee of output file size or conversion time.

The app tries NVIDIA NVENC hardware encoding first, then falls back to Windows Media Foundation. Hardware, source resolution, frame rate, duration, and the selected preset all affect conversion speed. The bundled FFmpeg build does not use GPL-only `libx264`.

## Video URLs and privacy

yt-dlp downloads one video to a temporary folder, which the app removes after processing. Only use URLs when you have permission to download their content. Local files and backups stay on this computer; URL downloads are retrieved directly by yt-dlp. Both tools run in the background, and the app shows progress and relevant warnings or errors.

The app only uses this Teams folder:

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
- Git LFS for the bundled FFmpeg and yt-dlp binaries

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

The NSIS installer is generated under `src-tauri\target\release\bundle\nsis`. It includes the bundled FFmpeg resources; copying only the application executable is not sufficient. Tool versions, sources, and license details are listed in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

## Releases and updates

Windows installers are published on the [GitHub Releases page](https://github.com/magiva/teams_backgrounds/releases). The app does not update itself; download and run the latest installer to update.

To build a release, update the version in `package.json`/`package-lock.json`, `src-tauri\Cargo.toml`, and `src-tauri\tauri.conf.json`, commit the change, and push a matching `v*` tag. GitHub Actions builds an NSIS installer and creates a draft release for review before publication.

## Support

If you find the app useful, [buy me a coffee](https://buymeacoffee.com/magiva).
