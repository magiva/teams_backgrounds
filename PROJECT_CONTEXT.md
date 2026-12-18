# Teams Backgrounds — Project Context

This file is the durable handoff for continuing work on this project. Read it before making substantial changes.

## Goal

Create a Windows desktop utility that accepts local video files or permitted video URLs, converts them for the unofficial Teams MP4 workaround, and installs the result into the user's Microsoft Teams backgrounds folder.

## User requirements and constraints

- Keep this as a separate project named `teams_backgrounds`.
- Keep the project isolated from any unrelated workspace or product.
- The project is intended for a public GitHub repository under `magiva`; keep Git history and tagged releases so source and installed users can update intentionally.
- FFmpeg must be contained with the app so an end user does not need to install it or configure `PATH`.
- Local-file conversions and URL downloads are converted for the selected Teams slot; the source filename or downloaded title is not used as the Teams slot name.
- Back up an existing same-named destination before replacing it. Surface failures instead of silently continuing.
- Video files should remain local and should not be uploaded.
- The user may supply a video page URL supported by bundled yt-dlp; remind them to download only content they have permission to use.
- Keep the app's Teams compatibility limitations clear to the user.

## Teams compatibility research

Microsoft's documented Teams workflow accepts uploaded `.JPG`, `.PNG`, or `.BMP` images; it does not document custom animated video backgrounds. This application uses the unofficial workaround of placing a converted MP4 in the new Teams local package cache. Teams updates can change how local backgrounds work, and this may stop working without notice. Do not present MP4 backgrounds as an officially supported Teams feature.

Expected Teams folder:

```text
%LOCALAPPDATA%\Packages\MSTeams_8wekyb3d8bbwe\LocalCache\Microsoft\MSTeams\Backgrounds
```

The app writes the converted MP4 into the selected registered Teams slot filename; it does not create a new catalogue entry or substitute folder.

Sources:

- Microsoft user background guidance: https://support.microsoft.com/en-us/teams/meetings/change-your-background-in-microsoft-teams-meetings
- Microsoft admin custom background guidance: https://learn.microsoft.com/en-us/microsoftteams/custom-meeting-backgrounds
- FFmpeg command-line documentation: https://ffmpeg.org/ffmpeg.html
- FFmpeg licensing information: https://ffmpeg.org/legal.html

## Implementation

- Tauri 2 desktop app with a strict TypeScript/Vite frontend and Rust backend.
- The footer links to the user's Buy Me a Coffee page and uses Tauri's opener plugin to open it in the system browser.
- The window sizes to its content, stays within the current monitor's work area, and scrolls when the content exceeds the available display space.
- Tagged Windows releases use a GitHub Actions workflow to build a draft NSIS release for review before publication; installed copies update by running a published installer, not via a silent in-app updater.
- Frontend: `index.html`, `src/main.ts`, and `src/styles.css`.
- Backend: `src-tauri/src/lib.rs`.
- The UI accepts a local source video or HTTP(S) video URL, checks the Teams folder and bundled tools, and starts download/conversion and installation.
- FFmpeg runs as a hidden Windows child process with piped progress and diagnostic streams. The backend parses `-progress pipe:1` output and the input duration, then reports progress and FFmpeg warning/error lines to the UI over Tauri events.
- yt-dlp runs hidden with `--ignore-config` and `--no-playlist`, saves into a unique temporary directory, reports download progress, and captures warning/error output. The temporary directory is removed after conversion or a download failure.
- Conversion/download failures display the tool exit code and diagnostic tail in the UI; warnings and errors are also streamed into the visible processing log.
- FFmpeg outputs H.264 in an MP4 container, `yuv420p`, exactly 640×360, 30 fps, no audio, and a padded 16:9 canvas.
- H.264 is encoded with NVIDIA NVENC (`h264_nvenc`) first, with Windows Media Foundation (`h264_mf`) fallback. The bundled LGPL FFmpeg shared build lacks GPL-only `libx264`.
- If an output file with the upload's name already exists, the backend copies it to a uniquely timestamped file in the Teams folder's `Backups` subfolder. If installation fails after removal, it attempts to restore the original and reports restoration failures.
- FFmpeg is bundled in `src-tauri/ffmpeg` with its required DLLs and license. Tauri NSIS resources install it under the app's `ffmpeg` directory; the app resolves the bundled path through the Tauri resource directory. In development, it falls back to `src-tauri/ffmpeg/ffmpeg.exe`.
- yt-dlp is bundled in `src-tauri/yt-dlp` with its license and third-party notices. URL downloads are saved into an app-created directory under the OS temporary folder and removed when processing completes.
- FFmpeg DLLs/executable and yt-dlp executable are tracked with Git LFS; contributors need Git LFS enabled before cloning.
- This is a Windows x64 build. The portable ZIP must include the app executable plus the sibling `ffmpeg` and `yt-dlp` folders. The NSIS installer includes the same tools and, if retained for legacy builds, virtual-camera components. Live camera/virtual-camera work is paused.

## Bundled FFmpeg provenance

- Version: FFmpeg 9.1 x64, BtbN FFmpeg Builds `lgpl-shared` variant.
- Release archive: https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n9.1-latest-win64-lgpl-shared-9.1.zip
- Archive SHA-256: `2a48f1f58a68f7eee7367902e11b1936d73f63f08f158d200805705cba508dbe`
- FFmpeg source revision: `6a99270c64`.
- Required runtime files and upstream `LICENSE.txt` are in `src-tauri/ffmpeg`.
- `THIRD_PARTY_NOTICES.md` records provenance and licensing details.
- Upstream build-project README: https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/latest/README.md

## Current project files of note

- `README.md`: installation, run, compatibility, and backup instructions.
- `THIRD_PARTY_NOTICES.md`: FFmpeg build provenance and license notice.
- `src-tauri/tauri.conf.json`: NSIS bundle target and FFmpeg/yt-dlp resource mappings.
- `src-tauri/ffmpeg/`: bundled executable, required DLLs, and license.
- `src-tauri/yt-dlp/`: bundled executable, license, and third-party notices.
- `.github/workflows/release.yml`: creates a draft Windows installer release when a `v*` tag is pushed.

## Validation completed

- `npm run build` passed with the local-file and URL source UI.
- `cargo fmt --check` passed.
- `cargo test` passed (7 Rust tests, including URL validation and yt-dlp progress parsing).
- A local HTTP server smoke test verified the bundled yt-dlp download arguments, output-path reporting, and temporary workspace behavior.
- The bundled FFmpeg successfully encoded synthetic inputs with NVENC and Media Foundation as 640x360, `yuv420p`, 30 fps MP4.
- A controlled 10-second synthetic clip encoded in 2.21s with NVENC and 2.83s with Media Foundation; enabling FFmpeg progress reporting did not add measurable overhead (4.73s without versus 4.08s with progress in a separate run).
- The generated NSIS installer was installed to a temporary path. It contained FFmpeg and every required DLL; the installed FFmpeg ran and encoded an H.264 MP4. The temporary app install was removed.

## Release checklist

- Update `package.json`/`package-lock.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json` to the same version.
- Run the build and focused tests, then push a `vX.Y.Z` tag to create a draft GitHub Release.
- Review the installer and release notes before publishing.
- Keep any future signing or publishing credentials out of the repository.
