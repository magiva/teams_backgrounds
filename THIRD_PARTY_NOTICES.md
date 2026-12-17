# Third-party notices

## FFmpeg

This application bundles FFmpeg 9.1 for Windows x86_64 from the BtbN FFmpeg Builds project:

- Build archive: [ffmpeg-n9.1-latest-win64-lgpl-shared-9.1.zip](https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n9.1-latest-win64-lgpl-shared-9.1.zip)
- SHA-256: `2a48f1f58a68f7eee7367902e11b1936d73f63f08f158d200805705cba508dbe`
- FFmpeg source revision: [`6a99270c64`](https://github.com/FFmpeg/FFmpeg/commit/6a99270c64)
- Build scripts and dependency recipes: [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds)
- License text supplied with the build: [`src-tauri/ffmpeg/LICENSE.txt`](./src-tauri/ffmpeg/LICENSE.txt)

This is the LGPL shared variant. It does not include GPL-only `libx264`; video encoding uses NVIDIA NVENC when available and falls back to the Windows Media Foundation H.264 encoder. The FFmpeg build project and its dependencies have their own licensing terms; consult the included license text and upstream project before redistribution.

## MediaPipe Tasks Vision

The app bundles `@mediapipe/tasks-vision` version `1.4.0` and the MediaPipe Selfie Segmenter float16 model:

- SDK source and Apache-2.0 license: [google-ai-edge/mediapipe](https://github.com/google-ai-edge/mediapipe)
- SDK package: [@mediapipe/tasks-vision](https://www.npmjs.com/package/@mediapipe/tasks-vision)
- Model source: [Google-hosted MediaPipe Selfie Segmenter v1](https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite)
- Model SHA-256: `191ac9529ae506ee0beeaf6b2c945a172dab9d07d1e802a290a4e4038226658b`
- SDK license and attribution notice are included in the installed app's `mediapipe` resources.

Image segmentation runs on-device. MediaPipe Tasks sends usage and performance metrics to Google; this app requires explicit user consent before initializing the task, and neither camera frames nor background videos are sent. See Google's [MediaPipe Tasks privacy notice](https://developers.google.com/edge/mediapipe/solutions/privacy).

## OpenCV Zoo PP-HumanSeg

The app includes the `human_segmentation_pphumanseg_2023mar.onnx` model from the OpenCV Zoo person-segmentation example:

- Project and model description: [opencv/opencv_zoo](https://github.com/opencv/opencv_zoo/tree/main/models/human_segmentation_pphumanseg)
- The model and files in its model directory are licensed under Apache-2.0; the license text is included as `models/PP-HumanSeg-LICENSE.txt` in the installer.
- Model source: [human_segmentation_pphumanseg_2023mar.onnx](https://github.com/opencv/opencv_zoo/blob/main/models/human_segmentation_pphumanseg/human_segmentation_pphumanseg_2023mar.onnx)
- SHA-256: `552d8a984054e59b5d773d24b9b12022b22046ceb2bbc4c9aaeaceb36a9ddf24`

The model runs locally through ONNX Runtime Web. It returns a person-segmentation mask; it is not a dedicated hair-matting model.

## MODNet

The app includes the official photographic-portrait MODNet ONNX model:

- Project and model documentation: [ZHKKKe/MODNet](https://github.com/ZHKKKe/MODNet)
- The MODNet repository states that its code, models, and demos are licensed under Apache-2.0; the license text is included as `models/MODNet-LICENSE.txt` in the installer.
- ONNX model download: [official MODNet model](https://drive.google.com/file/d/1cgycTQlYXpTh26gB9FTnthE7AvruV8hd/view)
- SHA-256: `07c308cf0fc7e6e8b2065a12ed7fc07e1de8feb7dc7839d7b7f15dd66584df9`

The model runs locally through ONNX Runtime Web and returns a portrait alpha matte. It does not send camera frames, background videos, or metrics to a server.

## ONNX Runtime Web

The app bundles ONNX Runtime Web version `1.31.1` (MIT) to run PP-HumanSeg and MODNet locally. The license text is included as `models/ONNXRuntime-LICENSE.txt` in the installer.

## yt-dlp

This application bundles the official yt-dlp Windows x64 executable:

- Release: [2026.12.12](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.12.12)
- SHA-256: `4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6`
- Source revision: [`86991dfea6bcfd83eb25c29579026f60460aed13`](https://github.com/yt-dlp/yt-dlp/commit/86991dfea6bcfd83eb25c29579026f60460aed13)
- License: [`src-tauri/yt-dlp/LICENSE`](./src-tauri/yt-dlp/LICENSE) (The Unlicense)
- Third-party notices: [`src-tauri/yt-dlp/THIRD_PARTY_LICENSES.txt`](./src-tauri/yt-dlp/THIRD_PARTY_LICENSES.txt)

yt-dlp is run as a separate bundled process, not linked into this application. It downloads only one video per request and honors neither user configuration files nor playlist URLs.

## Windows Camera sample

The Media Foundation virtual-camera source and its host are adapted from Microsoft's Windows Camera `Samples/VirtualCamera` sample:

- Source repository and MIT license: [microsoft/Windows-Camera](https://github.com/microsoft/Windows-Camera)
- Adapted sample revision: [`c1bd9e099f15c2ecf735216c7dd065cdb02a803f`](https://github.com/microsoft/Windows-Camera/commit/c1bd9e099f15c2ecf735216c7dd065cdb02a803f)
- The required Microsoft copyright and MIT license notice is included as `virtual-camera/LICENSE-Microsoft.txt` in the installer.

The adapted implementation replaces the sample frame generator with the locally composited frames produced by this app.
