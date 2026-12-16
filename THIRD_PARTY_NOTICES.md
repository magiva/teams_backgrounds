# Third-party notices

## FFmpeg

This application bundles FFmpeg 9.1 for Windows x86_64 from the BtbN FFmpeg Builds project:

- Build archive: [ffmpeg-n9.1-latest-win64-lgpl-shared-9.1.zip](https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n9.1-latest-win64-lgpl-shared-9.1.zip)
- SHA-256: `2a48f1f58a68f7eee7367902e11b1936d73f63f08f158d200805705cba508dbe`
- FFmpeg source revision: [`6a99270c64`](https://github.com/FFmpeg/FFmpeg/commit/6a99270c64)
- Build scripts and dependency recipes: [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds)
- License text supplied with the build: [`src-tauri/ffmpeg/LICENSE.txt`](./src-tauri/ffmpeg/LICENSE.txt)

This is the LGPL shared variant. It does not include GPL-only `libx264`; video encoding uses NVIDIA NVENC when available and falls back to the Windows Media Foundation H.264 encoder. The FFmpeg build project and its dependencies have their own licensing terms; consult the included license text and upstream project before redistribution.

## yt-dlp

This application bundles the official yt-dlp Windows x64 executable:

- Release: [2026.12.12](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.12.12)
- SHA-256: `4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6`
- Source revision: [`86991dfea6bcfd83eb25c29579026f60460aed13`](https://github.com/yt-dlp/yt-dlp/commit/86991dfea6bcfd83eb25c29579026f60460aed13)
- License: [`src-tauri/yt-dlp/LICENSE`](./src-tauri/yt-dlp/LICENSE) (The Unlicense)
- Third-party notices: [`src-tauri/yt-dlp/THIRD_PARTY_LICENSES.txt`](./src-tauri/yt-dlp/THIRD_PARTY_LICENSES.txt)

yt-dlp is run as a separate bundled process, not linked into this application. It downloads only one video per request and honors neither user configuration files nor playlist URLs.
