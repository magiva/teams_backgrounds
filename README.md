# Teams Backgrounds

Convert a video to an MP4 Teams background, or copy an existing MP4 without re-encoding, and install it in the local Teams backgrounds folder. The app bundles FFmpeg and yt-dlp, so you don't need to install or configure either tool separately.

The **Live camera** tab provides a local preview and a virtual camera with three selectable background-removal models: MediaPipe, OpenCV Zoo PP-HumanSeg, and MODNet. It also exposes controls for camera/background framing and mask stability.

> **Unofficial workaround:** Microsoft documents custom Teams backgrounds as still images (.JPG, .PNG, or .BMP), not video. This app places an MP4 in Teams' local background folder, an undocumented approach that may stop working after a Teams update. Use at your own risk.

## Get the app

Download and run the Windows installer from the [latest release](https://github.com/magiva/teams_backgrounds/releases/latest). The app is for Windows 10 and later.

## Use it

1. Open Teams Backgrounds and choose a local video file, or enter a video page URL supported by yt-dlp.
2. Select a conversion preset (Balanced is selected by default).
3. Choose **Convert & install** to normalize the video, or **Copy compatible MP4 & install** to install a compatible MP4 as-is without re-encoding.
4. Restart Teams if the background does not appear.

The copy-only option checks that a local `.mp4` contains H.264 video in `yuv420p` and that FFmpeg can decode its first frame. If those checks pass, the app copies the file unchanged; it does not re-encode or check every frame. Teams' MP4 support is undocumented, so this is a compatibility check, not a guarantee. Other formats or codecs should use **Convert & install**. The app saves the MP4 using the video's filename (or downloaded title). If that filename already exists in the Teams folder, the original is backed up before replacement.

### Conversion presets

| Preset | Output target | Best for |
| --- | --- | --- |
| **Fast** | Up to 1920×1080 without upscaling; keeps the source frame rate; 4 Mbps | Smaller or quicker conversions, especially for low-resolution video |
| **Balanced** (default) | 1920×1080 canvas; 30 fps; 8 Mbps | A consistent 16:9 output that fits without cropping |
| **Quality** | 1920×1080 canvas; 30 fps; 12 Mbps | Higher bitrate where the source has enough detail |

All presets encode H.264 MP4 with `yuv420p` and remove audio. Balanced and Quality preserve the source aspect ratio and pad unused space to fit a 16:9 canvas. Fast preserves the source frame rate and does not upscale small videos; its output dimensions may not be 16:9. The bitrate is a target, not a guarantee of output file size or conversion time.

The app tries NVIDIA NVENC hardware encoding first, then falls back to Windows Media Foundation. Hardware, source resolution, frame rate, duration, and the selected preset all affect conversion speed. The bundled FFmpeg build does not use GPL-only `libx264`.

## Live camera preview

1. Open **Live camera** and allow camera access so the app can list the available devices. This check releases the camera immediately and does not start the preview. Use **Refresh list** to retry or update the device list.
2. Choose a local MP4, WebM, or compatible video as the looping background.
3. Choose a background-removal model. PP-HumanSeg and MODNet run through ONNX Runtime on this device; selecting either does not send frames or metrics to Google.
4. Optionally expand **Camera, background & edge controls** to adjust camera and background zoom/pan, edge cutoff/softness, and flicker reduction.
5. If using MediaPipe, accept its metrics notice, then start the preview. The other models do not require that opt-in.
6. Choose **Start virtual camera** and select **Teams Backgrounds Virtual Camera** in Teams, Zoom, or another camera app.
7. Use **Stop virtual camera** when finished. **Stop preview** or leaving the tab also stops the virtual camera and releases the webcam.

Person segmentation and compositing happen on this device. MediaPipe sends usage and performance metrics only after you opt in; it does not send camera frames or background videos. Unchecking consent stops a MediaPipe preview. PP-HumanSeg and MODNet run locally with ONNX Runtime Web and do not send camera frames, videos, or usage metrics.

The app shows local inference time and processed frames per second for the selected model. Compare models under the same lighting, camera, and background conditions. PP-HumanSeg produces a person-segmentation mask; MODNet produces an alpha matte, but neither is guaranteed to eliminate all hair-edge artifacts. Camera/background zoom and pan are software adjustments. Edge cutoff, feathering, and temporal flicker reduction may improve a scene but can trade detail for stability or motion lag.

Camera zoom and pan adjust the captured image in software without changing the webcam's hardware settings. Background framing controls adjust the looping video independently. A higher edge cutoff removes more uncertain edge pixels, edge softness feathers the mask, and flicker reduction blends masks over time; stronger blending may make fast movement look slightly delayed.

The virtual camera streams the latest composited frame through a local shared-memory channel to a Media Foundation source. Camera frames remain on this device; no audio is captured or sent. The installer registers the camera source machine-wide and therefore requires administrator approval. The virtual-camera feature requires Windows 11 (build 22000 or newer); video conversion and installation remain available on Windows 10.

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
- Visual Studio C++ x64 build tools and Windows 11 SDK 10.0.26100 or later (to build the virtual camera)
- Git LFS for the bundled FFmpeg, yt-dlp, and ONNX model files
- A camera for the live preview; Windows camera privacy permission may be required

Clone with Git LFS enabled, install frontend dependencies, then run the desktop app:

```powershell
git lfs install
git clone https://github.com/magiva/teams_backgrounds.git
Set-Location .\teams_backgrounds
npm ci
npm run tauri dev
```

For development, register a copy of the source DLL in ProgramData so the Windows Frame Server service can read it. Run the helper script; it prompts for administrator approval, then launch the app:

```powershell
npm run native:build
.\src-tauri\virtual-camera\register-dev.ps1
npm run tauri dev
```

After rebuilding the native DLL, rerun the script to refresh the service-readable copy. To remove the development registration, run `.\src-tauri\virtual-camera\register-dev.ps1 -Action unregister`.

Build the Windows installer:

```powershell
npm run build
npm run tauri build
```

The NSIS installer is generated under `src-tauri\target\release\bundle\nsis`. It includes the FFmpeg and yt-dlp tools, MediaPipe and ONNX Runtime assets, all three segmentation models, the virtual-camera components, and relevant license notices; copying only the application executable is not sufficient. Tool versions, sources, and license details are listed in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

## Releases and updates

Windows installers are published on the [GitHub Releases page](https://github.com/magiva/teams_backgrounds/releases). The app does not update itself; download and run the latest installer to update.

To build a release, update the version in `package.json`/`package-lock.json`, `src-tauri\Cargo.toml`, and `src-tauri\tauri.conf.json`, commit the change, and push a matching `v*` tag. GitHub Actions builds an NSIS installer and creates a draft release for review before publication.

## Support

If you find the app useful, [buy me a coffee](https://buymeacoffee.com/magiva).
