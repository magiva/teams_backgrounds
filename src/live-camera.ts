import { invoke } from "@tauri-apps/api/core";
import {
  createBackgroundSegmenter,
  type BackgroundSegmenter,
  type SegmentationMask,
  type SegmentationModel,
} from "./background-segmentation";

const cameraSelect = document.querySelector<HTMLSelectElement>("#camera-select")!;
const refreshCamerasButton = document.querySelector<HTMLButtonElement>("#refresh-cameras")!;
const cameraListHelp = document.querySelector<HTMLParagraphElement>("#camera-list-help")!;
const liveTab = document.querySelector<HTMLButtonElement>("#live-tab")!;
const segmentationModelSelect = document.querySelector<HTMLSelectElement>("#segmentation-model")!;
const modelBenchmarkStats = document.querySelector<HTMLParagraphElement>("#model-benchmark-stats")!;
const backgroundInput = document.querySelector<HTMLInputElement>("#background-video-input")!;
const backgroundName = document.querySelector<HTMLParagraphElement>("#background-video-name")!;
const metricsConsent = document.querySelector<HTMLInputElement>("#metrics-consent")!;
const startButton = document.querySelector<HTMLButtonElement>("#start-live-preview")!;
const stopButton = document.querySelector<HTMLButtonElement>("#stop-live-preview")!;
const startVirtualCameraButton =
  document.querySelector<HTMLButtonElement>("#start-virtual-camera")!;
const stopVirtualCameraButton =
  document.querySelector<HTMLButtonElement>("#stop-virtual-camera")!;
const cameraZoom = document.querySelector<HTMLInputElement>("#camera-zoom")!;
const cameraPanX = document.querySelector<HTMLInputElement>("#camera-pan-x")!;
const cameraPanY = document.querySelector<HTMLInputElement>("#camera-pan-y")!;
const backgroundZoom = document.querySelector<HTMLInputElement>("#background-zoom")!;
const backgroundPanX = document.querySelector<HTMLInputElement>("#background-pan-x")!;
const backgroundPanY = document.querySelector<HTMLInputElement>("#background-pan-y")!;
const edgeCutoff = document.querySelector<HTMLInputElement>("#edge-cutoff")!;
const edgeSoftness = document.querySelector<HTMLInputElement>("#edge-softness")!;
const maskStability = document.querySelector<HTMLInputElement>("#mask-stability")!;
const liveStatus = document.querySelector<HTMLParagraphElement>("#live-status")!;
const cameraVideo = document.querySelector<HTMLVideoElement>("#live-camera")!;
const backgroundVideo = document.querySelector<HTMLVideoElement>("#live-background")!;
const outputCanvas = document.querySelector<HTMLCanvasElement>("#live-canvas")!;
const livePreview = document.querySelector<HTMLDivElement>(".live-preview")!;
const emptyPreview = document.querySelector<HTMLDivElement>("#live-empty")!;

const outputContext = outputCanvas.getContext("2d", { alpha: false });
const subjectCanvas = document.createElement("canvas");
const subjectContext = subjectCanvas.getContext("2d");
const maskCanvas = document.createElement("canvas");
const maskContext = maskCanvas.getContext("2d");

let cameraStream: MediaStream | null = null;
let backgroundSegmenter: BackgroundSegmenter | null = null;
let segmenterClosePromise: Promise<void> = Promise.resolve();
let backgroundObjectUrl: string | null = null;
let animationFrame: number | null = null;
let previewGeneration = 0;
let startupInProgress = false;
let cameraListInProgress = false;
let isRunning = false;
let virtualCameraStarting = false;
let virtualCameraRunning = false;
let virtualCameraStopping = false;
let virtualCameraGeneration = 0;
let framePublishInProgress = false;
let lastPublishedFrameAt = 0;
let lastCameraTime = -1;
let smoothedMask: Float32Array | null = null;
let benchmarkStart = 0;
let benchmarkFrames = 0;
let benchmarkInferenceMs = 0;
const benchmarkResults = new Map<SegmentationModel, string>();

const modelLabels: Record<SegmentationModel, string> = {
  mediapipe: "MediaPipe Selfie Segmenter",
  pphumanseg: "OpenCV Zoo PP-HumanSeg",
  modnet: "MODNet portrait matting",
};

function selectedModel(): SegmentationModel {
  const value = segmentationModelSelect.value;
  if (value === "mediapipe" || value === "pphumanseg" || value === "modnet") return value;
  throw new Error(`Unknown background-removal model: ${value}`);
}

function setStatus(message: string, isError = false) {
  liveStatus.textContent = message;
  liveStatus.classList.toggle("error", isError);
}

function updateControls() {
  const needsMetricsConsent = selectedModel() === "mediapipe";
  const canStart = Boolean(backgroundVideo.src) && (!needsMetricsConsent || metricsConsent.checked);
  startButton.disabled =
    startupInProgress ||
    cameraListInProgress ||
    isRunning ||
    !canStart;
  startButton.textContent = startupInProgress ? "Starting…" : "Start preview";
  stopButton.hidden = !isRunning;
  stopButton.disabled = virtualCameraStarting;
  startVirtualCameraButton.disabled =
    startupInProgress ||
    cameraListInProgress ||
    virtualCameraStarting ||
    virtualCameraStopping ||
    virtualCameraRunning ||
    !canStart;
  startVirtualCameraButton.textContent = virtualCameraStarting
    ? "Starting camera…"
    : "Start virtual camera";
  stopVirtualCameraButton.hidden = !virtualCameraRunning;
  stopVirtualCameraButton.disabled = virtualCameraStarting;
  refreshCamerasButton.disabled = startupInProgress || cameraListInProgress;
  segmentationModelSelect.disabled =
    startupInProgress || virtualCameraStarting || virtualCameraStopping || virtualCameraRunning;
}

function configureCanvas(width: number, height: number) {
  const scale = Math.min(1, 640 / width, 480 / height);
  const outputWidth = Math.max(1, Math.round(width * scale));
  const outputHeight = Math.max(1, Math.round(height * scale));
  outputCanvas.width = outputWidth;
  outputCanvas.height = outputHeight;
  subjectCanvas.width = outputWidth;
  subjectCanvas.height = outputHeight;
  livePreview.style.aspectRatio = `${width} / ${height}`;
  smoothedMask = null;
  emptyPreview.hidden = true;
}

function drawCamera(
  context: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  width: number,
  height: number,
) {
  const zoom = Number(cameraZoom.value) / 100;
  const sourceWidth = video.videoWidth / zoom;
  const sourceHeight = video.videoHeight / zoom;
  const sourceX = ((video.videoWidth - sourceWidth) / 2) * (1 + Number(cameraPanX.value) / 100);
  const sourceY = ((video.videoHeight - sourceHeight) / 2) * (1 + Number(cameraPanY.value) / 100);
  context.drawImage(
    video,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    0,
    0,
    width,
    height,
  );
}

function drawBackground(width: number, height: number) {
  if (!outputContext || backgroundVideo.videoWidth === 0 || backgroundVideo.videoHeight === 0) return;
  outputContext.fillStyle = "#000";
  outputContext.fillRect(0, 0, width, height);

  const scale = Math.max(width / backgroundVideo.videoWidth, height / backgroundVideo.videoHeight) *
    (Number(backgroundZoom.value) / 100);
  const renderedWidth = backgroundVideo.videoWidth * scale;
  const renderedHeight = backgroundVideo.videoHeight * scale;
  const overflowX = Math.max(0, renderedWidth - width);
  const overflowY = Math.max(0, renderedHeight - height);
  const x = (width - renderedWidth) / 2 - (Number(backgroundPanX.value) / 100) * (overflowX / 2);
  const y = (height - renderedHeight) / 2 - (Number(backgroundPanY.value) / 100) * (overflowY / 2);
  outputContext.drawImage(backgroundVideo, x, y, renderedWidth, renderedHeight);
}

function compositeFrame(personMask: SegmentationMask) {
  if (
    !outputContext ||
    !subjectContext ||
    !maskContext ||
    personMask.width < 1 ||
    personMask.height < 1 ||
    personMask.values.length !== personMask.width * personMask.height
  ) {
    throw new Error("The segmentation model did not return a person mask.");
  }

  if (maskCanvas.width !== personMask.width || maskCanvas.height !== personMask.height) {
    maskCanvas.width = personMask.width;
    maskCanvas.height = personMask.height;
  }

  const maskValues = personMask.values;
  const stability = Number(maskStability.value) / 100;
  const threshold = Number(edgeCutoff.value) / 100;
  const upperThreshold = Math.min(0.98, threshold + 0.64);
  if (!smoothedMask || smoothedMask.length !== maskValues.length) {
    smoothedMask = new Float32Array(maskValues);
  }
  const maskImage = maskContext.createImageData(personMask.width, personMask.height);
  for (let index = 0; index < maskValues.length; index += 1) {
    const pixel = index * 4;
    const smoothedConfidence = maskValues[index] * (1 - stability) + smoothedMask[index] * stability;
    smoothedMask[index] = smoothedConfidence;
    const confidence = Math.max(0, Math.min(1, (smoothedConfidence - threshold) / (upperThreshold - threshold)));
    maskImage.data[pixel] = 255;
    maskImage.data[pixel + 1] = 255;
    maskImage.data[pixel + 2] = 255;
    maskImage.data[pixel + 3] = Math.round(confidence * 255);
  }
  maskContext.putImageData(maskImage, 0, 0);

  const width = outputCanvas.width;
  const height = outputCanvas.height;
  subjectContext.clearRect(0, 0, width, height);
  drawCamera(subjectContext, cameraVideo, width, height);
  subjectContext.globalCompositeOperation = "destination-in";
  subjectContext.filter = `blur(${Number(edgeSoftness.value)}px)`;
  subjectContext.drawImage(maskCanvas, 0, 0, width, height);
  subjectContext.filter = "none";
  subjectContext.globalCompositeOperation = "source-over";

  outputContext.clearRect(0, 0, width, height);
  drawBackground(width, height);
  outputContext.drawImage(subjectCanvas, 0, 0, width, height);
  publishVirtualCameraFrame();
}

function canvasToBase64Jpeg(): Promise<string> {
  return new Promise((resolve, reject) => {
    outputCanvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("The processed camera frame could not be encoded."));
        return;
      }
      void blob.arrayBuffer().then((buffer) => {
        try {
          const bytes = new Uint8Array(buffer);
          let binary = "";
          for (let offset = 0; offset < bytes.length; offset += 0x8000) {
            binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
          }
          resolve(btoa(binary));
        } catch (error) {
          reject(error);
        }
      }, reject);
    }, "image/jpeg", 0.8);
  });
}

function publishVirtualCameraFrame() {
  if (!virtualCameraRunning || framePublishInProgress) return;
  const now = performance.now();
  if (now - lastPublishedFrameAt < 1000 / 15) return;
  lastPublishedFrameAt = now;
  framePublishInProgress = true;

  void canvasToBase64Jpeg()
    .then(async (jpegBase64) => {
      if (virtualCameraRunning) {
        await invoke<void>("publish_virtual_camera_frame", { jpegBase64 });
      }
    })
    .catch((error: unknown) => {
      if (!virtualCameraRunning) return;
      virtualCameraRunning = false;
      virtualCameraStopping = true;
      updateControls();
      void invoke<void>("stop_virtual_camera")
        .catch((stopError: unknown) => {
          setStatus(
            `The virtual camera stopped after a frame error, but its host could not be stopped: ${String(stopError)}`,
            true,
          );
        })
        .finally(() => {
          virtualCameraStopping = false;
          updateControls();
        });
      setStatus(`The virtual camera could not receive a frame: ${String(error)}`, true);
    })
    .finally(() => {
      framePublishInProgress = false;
    });
}

function bindRangeOutput(
  input: HTMLInputElement,
  output: HTMLOutputElement,
  format: (value: number) => string,
) {
  const update = () => {
    const value = format(Number(input.value));
    output.value = value;
    output.textContent = value;
  };
  input.addEventListener("input", update);
  update();
}

bindRangeOutput(cameraZoom, document.querySelector<HTMLOutputElement>("#camera-zoom-value")!, (value) => `${(value / 100).toFixed(1)}x`);
bindRangeOutput(cameraPanX, document.querySelector<HTMLOutputElement>("#camera-pan-x-value")!, (value) => `${value}%`);
bindRangeOutput(cameraPanY, document.querySelector<HTMLOutputElement>("#camera-pan-y-value")!, (value) => `${value}%`);
bindRangeOutput(backgroundZoom, document.querySelector<HTMLOutputElement>("#background-zoom-value")!, (value) => `${(value / 100).toFixed(1)}x`);
bindRangeOutput(backgroundPanX, document.querySelector<HTMLOutputElement>("#background-pan-x-value")!, (value) => `${value}%`);
bindRangeOutput(backgroundPanY, document.querySelector<HTMLOutputElement>("#background-pan-y-value")!, (value) => `${value}%`);
bindRangeOutput(edgeCutoff, document.querySelector<HTMLOutputElement>("#edge-cutoff-value")!, (value) => `${value}%`);
bindRangeOutput(edgeSoftness, document.querySelector<HTMLOutputElement>("#edge-softness-value")!, (value) => `${value.toFixed(1)}px`);
bindRangeOutput(maskStability, document.querySelector<HTMLOutputElement>("#mask-stability-value")!, (value) => `${value}%`);

function renderFrame(generation: number) {
  if (!isRunning || !backgroundSegmenter || !cameraStream || generation !== previewGeneration) return;

  const model = selectedModel();
  const currentSegmenter = backgroundSegmenter;
  const run = async () => {
    if (
      cameraVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      cameraVideo.currentTime !== lastCameraTime &&
      backgroundVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
    ) {
      lastCameraTime = cameraVideo.currentTime;
      const startedAt = performance.now();
      const mask = await currentSegmenter.segment(cameraVideo, startedAt);
      if (generation !== previewGeneration) return;
      compositeFrame(mask);
      benchmarkFrames += 1;
      benchmarkInferenceMs += performance.now() - startedAt;

      const elapsed = performance.now() - benchmarkStart;
      if (elapsed >= 1000 && benchmarkFrames > 0) {
        const averageMs = benchmarkInferenceMs / benchmarkFrames;
        const framesPerSecond = (benchmarkFrames * 1000) / elapsed;
        const result = `${modelLabels[model]}: ${averageMs.toFixed(1)} ms/inference, ${framesPerSecond.toFixed(1)} processed fps`;
        benchmarkResults.set(model, result);
        modelBenchmarkStats.textContent = result;
        benchmarkStart = performance.now();
        benchmarkFrames = 0;
        benchmarkInferenceMs = 0;
      }
    }
  };

  void run()
    .catch((error: unknown) => {
      if (generation !== previewGeneration) return;
      stopLiveCameraPreview();
      setStatus(`The live preview stopped: ${String(error)}`, true);
    })
    .finally(() => {
      if (generation === previewGeneration && isRunning) {
        animationFrame = requestAnimationFrame(() => renderFrame(generation));
      }
    });
}

function updateBenchmarkResult() {
  const model = selectedModel();
  modelBenchmarkStats.textContent =
    benchmarkResults.get(model) ?? "Inference timing appears while this model's preview is running.";
}

segmentationModelSelect.addEventListener("change", () => {
  if (isRunning) {
    stopLiveCameraPreview();
    setStatus("Model changed. Start the preview to compare the selected model.");
  }
  updateBenchmarkResult();
  updateControls();
});

async function refreshCameraList(selectedDeviceId?: string) {
  if (!navigator.mediaDevices?.enumerateDevices) {
    throw new Error("This Windows WebView does not expose camera enumeration.");
  }
  const devices = await navigator.mediaDevices.enumerateDevices();
  const videoDevices = devices.filter(
    (device) => device.kind === "videoinput" && device.deviceId && device.deviceId !== "default",
  );
  const currentDeviceId = selectedDeviceId ?? cameraSelect.value;
  cameraSelect.replaceChildren(new Option("Default camera", ""));
  for (const [index, device] of videoDevices.entries()) {
    cameraSelect.add(new Option(device.label || `Camera ${index + 1}`, device.deviceId));
  }
  if (videoDevices.some((device) => device.deviceId === currentDeviceId)) {
    cameraSelect.value = currentDeviceId;
  }
  cameraListHelp.textContent = videoDevices.some((device) => device.label)
    ? `${videoDevices.length} camera${videoDevices.length === 1 ? "" : "s"} available.`
    : "Allow camera access to list all available cameras.";
  return videoDevices;
}

async function discoverCameras() {
  if (cameraListInProgress || startupInProgress) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus("This Windows WebView does not expose camera capture.", true);
    return;
  }

  cameraListInProgress = true;
  updateControls();
  setStatus("Requesting camera access to list available cameras…");
  let temporaryStream: MediaStream | null = null;

  try {
    if (!cameraStream) {
      temporaryStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: true,
      });
    }
    const devices = await refreshCameraList();
    if (devices.length === 0) {
      setStatus("No cameras were found. Check that a camera is connected and enabled in Windows.", true);
      return;
    }
    setStatus(
      `${devices.length} camera${devices.length === 1 ? "" : "s"} found. Choose one from the list.`,
    );
  } catch (error) {
    const message =
      error instanceof DOMException && error.name === "NotAllowedError"
        ? "Camera access was denied. Allow camera access in Windows privacy settings, then try again."
        : `Could not list cameras: ${String(error)}`;
    setStatus(message, true);
  } finally {
    temporaryStream?.getTracks().forEach((track) => track.stop());
    cameraListInProgress = false;
    updateControls();
  }
}

async function startPreview(): Promise<boolean> {
  if (startupInProgress || isRunning) return isRunning;
  const model = selectedModel();
  if (!backgroundVideo.src) {
    setStatus("Choose a local background video before starting the preview.", true);
    return false;
  }
  if (model === "mediapipe" && !metricsConsent.checked) {
    setStatus("Review and accept the MediaPipe metrics notice before starting.", true);
    return false;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus("This Windows WebView does not expose camera capture.", true);
    return false;
  }

  startupInProgress = true;
  const generation = ++previewGeneration;
  updateControls();
  setStatus("Preparing the preview…");

  try {
    await segmenterClosePromise;
    if (generation !== previewGeneration) return false;
    const deviceId = cameraSelect.value;
    const constraints: MediaStreamConstraints = {
      audio: false,
      video: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        frameRate: { ideal: 30, max: 30 },
      },
    };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    if (generation !== previewGeneration) {
      stream.getTracks().forEach((track) => track.stop());
      return false;
    }
    cameraStream = stream;
    cameraVideo.srcObject = stream;
    await cameraVideo.play();
    await refreshCameraList(stream.getVideoTracks()[0]?.getSettings().deviceId);
    await backgroundVideo.play();
    backgroundVideo.currentTime = 0;

    setStatus(`Loading ${modelLabels[model]} on this device…`);
    const loadedSegmenter = await createBackgroundSegmenter(model, setStatus);
    if (generation !== previewGeneration) {
      await loadedSegmenter.close();
      return false;
    }
    backgroundSegmenter = loadedSegmenter;

    if (cameraVideo.videoWidth === 0 || cameraVideo.videoHeight === 0) {
      throw new Error("The selected camera did not provide a video frame.");
    }
    configureCanvas(cameraVideo.videoWidth, cameraVideo.videoHeight);
    lastCameraTime = -1;
    benchmarkStart = performance.now();
    benchmarkFrames = 0;
    benchmarkInferenceMs = 0;
    isRunning = true;
    setStatus(`Live preview is running with ${modelLabels[model]}. Camera frames remain on this device.`);
    updateBenchmarkResult();
    updateControls();
    renderFrame(generation);
    return true;
  } catch (error) {
    if (generation === previewGeneration) {
      stopLiveCameraPreview();
      const message =
        error instanceof DOMException && error.name === "NotAllowedError"
          ? "Camera access was denied. Allow camera access for Teams Backgrounds in Windows privacy settings."
          : `Could not start the live preview: ${String(error)}`;
      setStatus(message, true);
    }
    return false;
  } finally {
    startupInProgress = false;
    updateControls();
  }
}

async function startVirtualCamera() {
  if (virtualCameraStarting || virtualCameraStopping || virtualCameraRunning) return;
  const generation = ++virtualCameraGeneration;
  virtualCameraStarting = true;
  updateControls();
  try {
    if (!isRunning && !(await startPreview())) return;
    if (!isRunning) return;
    await invoke<void>("start_virtual_camera");
    if (generation !== virtualCameraGeneration) {
      await invoke<void>("stop_virtual_camera");
      return;
    }
    virtualCameraRunning = true;
    lastPublishedFrameAt = 0;
    setStatus(
      "Virtual camera is running. Select “Teams Backgrounds Virtual Camera” in your meeting app.",
    );
  } catch (error) {
    setStatus(`Could not start the virtual camera: ${String(error)}`, true);
  } finally {
    virtualCameraStarting = false;
    updateControls();
  }
}

async function stopVirtualCamera(showStatus = true) {
  if (!virtualCameraRunning) return;
  virtualCameraRunning = false;
  virtualCameraStopping = true;
  updateControls();
  try {
    await invoke<void>("stop_virtual_camera");
    if (showStatus) setStatus("Virtual camera stopped.");
  } catch (error) {
    setStatus(`Could not stop the virtual camera: ${String(error)}`, true);
  } finally {
    virtualCameraStopping = false;
    updateControls();
  }
}

export function stopLiveCameraPreview() {
  if (virtualCameraStarting) {
    virtualCameraGeneration += 1;
    virtualCameraStopping = true;
    updateControls();
    void invoke<void>("stop_virtual_camera")
      .catch((error: unknown) => {
        setStatus(`Could not cancel virtual-camera startup: ${String(error)}`, true);
      })
      .finally(() => {
        virtualCameraStopping = false;
        updateControls();
      });
  }
  if (virtualCameraRunning) void stopVirtualCamera(false);
  previewGeneration += 1;
  isRunning = false;
  if (animationFrame !== null) {
    cancelAnimationFrame(animationFrame);
    animationFrame = null;
  }
  cameraStream?.getTracks().forEach((track) => track.stop());
  cameraStream = null;
  cameraVideo.pause();
  cameraVideo.srcObject = null;
  backgroundVideo.pause();
  smoothedMask = null;
  const currentSegmenter = backgroundSegmenter;
  backgroundSegmenter = null;
  if (currentSegmenter) {
    segmenterClosePromise = currentSegmenter.close().catch((error: unknown) => {
      setStatus(`Could not release the segmentation model: ${String(error)}`, true);
    });
  }
  if (outputContext) {
    outputContext.clearRect(0, 0, outputCanvas.width, outputCanvas.height);
  }
  emptyPreview.hidden = false;
  updateControls();
}

backgroundInput.addEventListener("change", () => {
  const file = backgroundInput.files?.[0];
  if (!file) return;
  if (isRunning) stopLiveCameraPreview();
  if (backgroundObjectUrl) URL.revokeObjectURL(backgroundObjectUrl);
  backgroundObjectUrl = URL.createObjectURL(file);
  backgroundVideo.src = backgroundObjectUrl;
  backgroundVideo.load();
  backgroundName.textContent = file.name;
  backgroundName.title = file.name;
  setStatus("Background video selected. Choose a camera and start the preview.");
  updateControls();
});

cameraSelect.addEventListener("change", () => {
  if (isRunning) {
    stopLiveCameraPreview();
    void startPreview();
  }
});

refreshCamerasButton.addEventListener("click", () => void discoverCameras());
liveTab?.addEventListener("click", () => void discoverCameras());
navigator.mediaDevices?.addEventListener("devicechange", () => {
  void refreshCameraList().catch((error: unknown) => {
    setStatus(`Could not refresh the camera list: ${String(error)}`, true);
  });
});
void refreshCameraList().catch((error: unknown) => {
  setStatus(`Could not load the camera list: ${String(error)}`, true);
});

metricsConsent.addEventListener("change", () => {
  if (!metricsConsent.checked && selectedModel() === "mediapipe" && isRunning) {
    stopLiveCameraPreview();
    setStatus("Preview stopped because metrics consent was withdrawn.");
  }
  updateControls();
});

startButton.addEventListener("click", () => void startPreview());
startVirtualCameraButton.addEventListener("click", () => void startVirtualCamera());
stopVirtualCameraButton.addEventListener("click", () => void stopVirtualCamera());
stopButton.addEventListener("click", () => {
  stopLiveCameraPreview();
  setStatus("Live preview stopped. Camera access has been released.");
});
window.addEventListener("beforeunload", () => {
  stopLiveCameraPreview();
  if (backgroundObjectUrl) URL.revokeObjectURL(backgroundObjectUrl);
});

updateControls();
