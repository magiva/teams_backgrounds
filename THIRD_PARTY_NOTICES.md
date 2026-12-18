# Third-party notices

## FFmpeg

This application bundles FFmpeg 9.1 for Windows x86_64 from the BtbN FFmpeg Builds project:

- Build archive: [ffmpeg-n9.1-latest-win64-lgpl-shared-9.1.zip](https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n9.1-latest-win64-lgpl-shared-9.1.zip)
- SHA-256: `2a48f1f58a68f7eee7367902e11b1936d73f63f08f158d200805705cba508dbe`
- FFmpeg source revision: [`6a99270c64`](https://github.com/FFmpeg/FFmpeg/commit/6a99270c64)
- Build scripts and dependency recipes: [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds)
- License text supplied with the build: [`src-tauri/ffmpeg/LICENSE.txt`](./src-tauri/ffmpeg/LICENSE.txt)

This is the LGPL shared variant. It does not include GPL-only `libx264`; encoding uses NVIDIA NVENC, Intel Quick Sync, Windows Media Foundation, or bundled OpenH264 software encoding when available.
