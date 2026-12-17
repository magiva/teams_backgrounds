import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { currentMonitor, getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { stopLiveCameraPreview } from "./live-camera";

type AppStatus = {
  backgroundFolder: string;
  folderExists: boolean;
  ffmpegAvailable: boolean;
  ffmpegVersion: string | null;
  ytDlpAvailable: boolean;
};

type InstallResult = {
  targetPath: string;
  backupPath: string | null;
};

type CopyCompatibility = {
  compatible: boolean;
  message: string;
};

type ConversionProgress = {
  phase: string;
  percent: number | null;
  message: string;
  diagnostic: string | null;
};

type ConversionPreset = "fast" | "balanced" | "quality";

const chooseVideoButton = document.querySelector<HTMLButtonElement>("#choose-video")!;
const selectedVideoLabel = document.querySelector<HTMLParagraphElement>("#selected-video")!;
const outputFilenameLabel = document.querySelector<HTMLParagraphElement>("#output-filename")!;
const installButton = document.querySelector<HTMLButtonElement>("#convert-install")!;
const copyInstallButton = document.querySelector<HTMLButtonElement>("#copy-install")!;
const copyCompatibilityStatus =
  document.querySelector<HTMLParagraphElement>("#copy-compatibility-status")!;
const resultMessage = document.querySelector<HTMLDivElement>("#result-message")!;
const refreshButton = document.querySelector<HTMLButtonElement>("#refresh-status")!;
const teamsDot = document.querySelector<HTMLSpanElement>("#teams-dot")!;
const teamsStatus = document.querySelector<HTMLElement>("#teams-status")!;
const teamsPath = document.querySelector<HTMLParagraphElement>("#teams-path")!;
const ffmpegDot = document.querySelector<HTMLSpanElement>("#ffmpeg-dot")!;
const ffmpegStatus = document.querySelector<HTMLElement>("#ffmpeg-status")!;
const ffmpegDetail = document.querySelector<HTMLParagraphElement>("#ffmpeg-detail")!;
const ytDlpDot = document.querySelector<HTMLSpanElement>("#ytdlp-dot")!;
const ytDlpStatus = document.querySelector<HTMLElement>("#ytdlp-status")!;
const ytDlpDetail = document.querySelector<HTMLParagraphElement>("#ytdlp-detail")!;
const localSourceTab = document.querySelector<HTMLButtonElement>("#local-source-tab")!;
const urlSourceTab = document.querySelector<HTMLButtonElement>("#url-source-tab")!;
const localSource = document.querySelector<HTMLDivElement>("#local-source")!;
const urlSource = document.querySelector<HTMLDivElement>("#url-source")!;
const videoUrlInput = document.querySelector<HTMLInputElement>("#video-url")!;
const presetSelect = document.querySelector<HTMLSelectElement>("#conversion-preset")!;
const presetDetails = document.querySelector<HTMLParagraphElement>("#preset-details")!;
const progressPanel = document.querySelector<HTMLElement>("#progress-panel")!;
const progressLabel = document.querySelector<HTMLSpanElement>("#progress-label")!;
const progressValue = document.querySelector<HTMLSpanElement>("#progress-value")!;
const progressTrack = document.querySelector<HTMLDivElement>("#progress-track")!;
const progressFill = document.querySelector<HTMLDivElement>("#progress-fill")!;
const ffmpegLog = document.querySelector<HTMLPreElement>("#ffmpeg-log")!;
const supportLink = document.querySelector<HTMLAnchorElement>("#support-link")!;
const appShell = document.querySelector<HTMLElement>(".app-shell")!;
const convertTab = document.querySelector<HTMLButtonElement>("#convert-tab")!;
const liveTab = document.querySelector<HTMLButtonElement>("#live-tab")!;
const statusTab = document.querySelector<HTMLButtonElement>("#status-tab")!;
const convertView = document.querySelector<HTMLDivElement>("#convert-view")!;
const liveView = document.querySelector<HTMLElement>("#live-view")!;
const statusView = document.querySelector<HTMLElement>("#status-view")!;
const overallStatusDot = document.querySelector<HTMLSpanElement>("#overall-status-dot")!;
const appWindow = getCurrentWindow();

let selectedVideo: string | null = null;
let sourceMode: "local" | "url" = "local";
let currentStatus: AppStatus | null = null;
let isInstalling = false;
let isCheckingCopyCompatibility = false;
let copyCheckGeneration = 0;
let copyCompatibility: { sourcePath: string; result: CopyCompatibility } | null = null;
let diagnosticLines: string[] = [];
let windowFitFrame: number | null = null;
let isFittingWindow = false;
let shouldRefitWindow = false;

function setAppTab(tab: "convert" | "live" | "status") {
  const isConvert = tab === "convert";
  const isLive = tab === "live";
  convertView.hidden = !isConvert;
  liveView.hidden = !isLive;
  statusView.hidden = tab !== "status";
  for (const [button, selected] of [
    [convertTab, isConvert],
    [liveTab, isLive],
    [statusTab, tab === "status"],
  ] as const) {
    button.classList.toggle("active", selected);
    button.setAttribute("aria-selected", String(selected));
  }
  if (!isLive) stopLiveCameraPreview();
  if (!isLive) scheduleWindowFit();
}

function updateOverallStatus() {
  const ready = currentStatus?.folderExists === true && currentStatus.ffmpegAvailable;
  overallStatusDot.className = `status-dot ${ready ? "ready" : "missing"}`;
  statusTab.title = ready
    ? "Teams folder and FFmpeg are ready"
    : "Teams folder or FFmpeg needs attention";
}

function selectedConversionPreset(): ConversionPreset {
  const value = presetSelect.value;
  if (value === "fast" || value === "balanced" || value === "quality") return value;
  throw new Error(`Unknown conversion preset: ${value}`);
}

function updatePresetDetails() {
  const details: Record<ConversionPreset, string> = {
    fast: "Up to 1080p · no upscaling · source frame rate · 4 Mbps",
    balanced: "1920×1080 canvas · 30 fps · 8 Mbps · padded to fit",
    quality: "1920×1080 canvas · 30 fps · 12 Mbps · padded to fit",
  };
  presetDetails.textContent = details[selectedConversionPreset()];
}

function scheduleWindowFit() {
  if (windowFitFrame !== null) return;
  windowFitFrame = requestAnimationFrame(() => {
    windowFitFrame = null;
    void fitWindowToContent();
  });
}

async function fitWindowToContent() {
  if (isFittingWindow) {
    shouldRefitWindow = true;
    return;
  }
  isFittingWindow = true;
  try {
    const monitor = await currentMonitor();
    const workArea = monitor?.workArea.size.toLogical(monitor.scaleFactor);
    const availableWidth = Math.max(
      1,
      Math.floor((workArea?.width ?? window.screen.availWidth) - 32),
    );
    const availableHeight = Math.max(
      1,
      Math.floor((workArea?.height ?? window.screen.availHeight) - 56),
    );
    const horizontalGutter = window.innerWidth <= 640 ? 28 : 48;
    const width = Math.min(
      Math.ceil(appShell.getBoundingClientRect().width + horizontalGutter),
      availableWidth,
    );
    const height = Math.min(
      Math.ceil(document.documentElement.scrollHeight),
      availableHeight,
    );
    const scaleFactor = monitor?.scaleFactor ?? window.devicePixelRatio;
    const currentSize = (await appWindow.innerSize()).toLogical(scaleFactor);
    if (Math.abs(currentSize.width - width) > 1 || Math.abs(currentSize.height - height) > 1) {
      await appWindow.setSize(new LogicalSize(width, height));
      await appWindow.center();
    }
  } catch (error) {
    showMessage(`Couldn't resize the window to fit its content: ${String(error)}`, true);
  } finally {
    isFittingWindow = false;
    if (shouldRefitWindow) {
      shouldRefitWindow = false;
      scheduleWindowFit();
    }
  }
}

function resetProgress() {
  diagnosticLines = [];
  progressPanel.hidden = true;
  progressLabel.textContent = "Preparing video…";
  progressValue.textContent = "";
  progressTrack.classList.remove("indeterminate", "failed");
  progressTrack.removeAttribute("aria-valuenow");
  progressFill.style.width = "0";
  ffmpegLog.textContent = "";
  ffmpegLog.hidden = true;
}

function updateProgress(progress: ConversionProgress) {
  progressPanel.hidden = false;
  if (progress.phase !== "diagnostic") {
    progressLabel.textContent = progress.message;
    if (progress.percent === null) {
      progressValue.textContent = "";
      progressTrack.classList.add("indeterminate");
      progressTrack.removeAttribute("aria-valuenow");
    } else {
      const percent = Math.max(0, Math.min(100, progress.percent));
      progressValue.textContent = `${Math.round(percent)}%`;
      progressTrack.classList.remove("indeterminate");
      progressTrack.setAttribute("aria-valuenow", String(Math.round(percent)));
      progressFill.style.width = `${percent}%`;
    }
    if (progress.phase === "failed") {
      progressTrack.classList.remove("indeterminate");
      progressTrack.classList.add("failed");
    }
  }
  if (progress.diagnostic) {
    diagnosticLines.push(progress.diagnostic);
    if (diagnosticLines.length > 16) diagnosticLines.shift();
    ffmpegLog.textContent = diagnosticLines.join("\n");
    ffmpegLog.hidden = false;
    ffmpegLog.scrollTop = ffmpegLog.scrollHeight;
  }
}

function showMessage(message: string, isError = false) {
  resultMessage.hidden = false;
  resultMessage.classList.toggle("error", isError);
  resultMessage.textContent = message;
}

function updateInstallButton() {
  const ready = sourceMode === "local"
    ? selectedVideo !== null
    : isHttpUrl(videoUrlInput.value) && currentStatus?.ytDlpAvailable === true;
  installButton.disabled = isInstalling || !ready ||
    !currentStatus?.ffmpegAvailable || !currentStatus.folderExists;
  copyInstallButton.disabled = isInstalling || isCheckingCopyCompatibility ||
    sourceMode !== "local" || !isMp4File(selectedVideo) ||
    copyCompatibility?.sourcePath !== selectedVideo ||
    copyCompatibility?.result.compatible !== true ||
    !currentStatus?.ffmpegAvailable || !currentStatus.folderExists;
}

function isMp4File(path: string | null): boolean {
  return path !== null && path.toLowerCase().endsWith(".mp4");
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.hostname);
  } catch {
    return false;
  }
}

function setCopyCompatibilityMessage(message: string, isError = false) {
  copyCompatibilityStatus.textContent = message;
  copyCompatibilityStatus.classList.toggle("error", isError);
}

async function checkCopyCompatibility(path: string | null) {
  const generation = ++copyCheckGeneration;
  isCheckingCopyCompatibility = false;
  copyCompatibility = null;

  if (sourceMode !== "local") {
    setCopyCompatibilityMessage("Copy-only install is available for local MP4 files.");
    updateInstallButton();
    return;
  }
  if (!path) {
    setCopyCompatibilityMessage("Select a local MP4 to check whether it can be copied unchanged.");
    updateInstallButton();
    return;
  }
  if (!isMp4File(path)) {
    setCopyCompatibilityMessage(
      "Copy-only install requires an MP4. Use Convert & install for other formats.",
      true,
    );
    updateInstallButton();
    return;
  }
  if (!currentStatus?.ffmpegAvailable) {
    setCopyCompatibilityMessage(
      "Cannot check MP4 compatibility because bundled FFmpeg is unavailable.",
      true,
    );
    updateInstallButton();
    return;
  }

  isCheckingCopyCompatibility = true;
  setCopyCompatibilityMessage("Checking the MP4 video codec and first frame…");
  updateInstallButton();
  try {
    const result = await invoke<CopyCompatibility>("check_copy_compatibility", {
      sourcePath: path,
    });
    if (generation !== copyCheckGeneration || selectedVideo !== path || sourceMode !== "local") {
      return;
    }
    copyCompatibility = { sourcePath: path, result };
    setCopyCompatibilityMessage(result.message, !result.compatible);
  } catch (error) {
    if (generation === copyCheckGeneration) {
      setCopyCompatibilityMessage(`Could not check MP4 compatibility: ${String(error)}`, true);
    }
  } finally {
    if (generation === copyCheckGeneration) {
      isCheckingCopyCompatibility = false;
      updateInstallButton();
    }
  }
}

function setSourceMode(mode: "local" | "url") {
  sourceMode = mode;
  localSource.hidden = mode !== "local";
  urlSource.hidden = mode !== "url";
  localSourceTab.classList.toggle("active", mode === "local");
  urlSourceTab.classList.toggle("active", mode === "url");
  localSourceTab.setAttribute("aria-pressed", String(mode === "local"));
  urlSourceTab.setAttribute("aria-pressed", String(mode === "url"));
  if (mode === "url") {
    outputFilenameLabel.textContent = "Based on downloaded video title";
  } else if (selectedVideo) {
    const filename = selectedVideo.split(/[\\/]/).pop() ?? selectedVideo;
    const extensionStart = filename.lastIndexOf(".");
    outputFilenameLabel.textContent = `${extensionStart > 0 ? filename.slice(0, extensionStart) : filename}.mp4`;
  } else {
    outputFilenameLabel.textContent = "—";
  }
  resetProgress();
  resultMessage.hidden = true;
  updateInstallButton();
  void checkCopyCompatibility(selectedVideo);
}

async function loadStatus() {
  refreshButton.disabled = true;
  try {
    currentStatus = await invoke<AppStatus>("get_app_status");
    teamsDot.className = `status-dot ${currentStatus.folderExists ? "ready" : "missing"}`;
    teamsStatus.textContent = currentStatus.folderExists
      ? "Teams background folder found"
      : "Teams background folder not found";
    teamsPath.textContent = currentStatus.backgroundFolder;
    teamsPath.title = currentStatus.backgroundFolder;

    ffmpegDot.className = `status-dot ${currentStatus.ffmpegAvailable ? "ready" : "missing"}`;
    ffmpegStatus.textContent = currentStatus.ffmpegAvailable
      ? "Bundled FFmpeg is ready"
      : "Bundled FFmpeg is missing";
    ffmpegDetail.textContent = currentStatus.ffmpegVersion ??
      "The bundled FFmpeg files are missing. Reinstall the app.";
    ffmpegDetail.title = ffmpegDetail.textContent;

    ytDlpDot.className = `status-dot ${currentStatus.ytDlpAvailable ? "ready" : "missing"}`;
    ytDlpStatus.textContent = currentStatus.ytDlpAvailable
      ? "Bundled yt-dlp is ready"
      : "Bundled yt-dlp is missing";
    ytDlpDetail.textContent = currentStatus.ytDlpAvailable
      ? "Download from a video URL"
      : "Reinstall the app to restore yt-dlp.";
    ytDlpDetail.title = ytDlpDetail.textContent;
    updateOverallStatus();
    updateInstallButton();
    void checkCopyCompatibility(selectedVideo);
  } catch (error) {
    currentStatus = null;
    updateOverallStatus();
    showMessage(`Couldn't check the Teams or FFmpeg setup: ${String(error)}`, true);
    updateInstallButton();
    void checkCopyCompatibility(selectedVideo);
  } finally {
    refreshButton.disabled = false;
  }
}

chooseVideoButton.addEventListener("click", async () => {
  try {
    const path = await open({
      multiple: false,
      filters: [{
        name: "Video files",
        extensions: ["mp4", "mov", "mkv", "webm", "avi", "m4v", "wmv", "mpeg", "mpg"],
      }],
    });
    if (typeof path !== "string") return;
    setSourceMode("local");
    selectedVideo = path;
    selectedVideoLabel.textContent = path;
    selectedVideoLabel.title = path;
    const uploadedFilename = path.split(/[\\/]/).pop() ?? path;
    const extensionStart = uploadedFilename.lastIndexOf(".");
    const outputStem = extensionStart > 0
      ? uploadedFilename.slice(0, extensionStart)
      : uploadedFilename;
    outputFilenameLabel.textContent = `${outputStem}.mp4`;
    resetProgress();
    resultMessage.hidden = true;
    updateInstallButton();
    void checkCopyCompatibility(path);
  } catch (error) {
    showMessage(`Couldn't open the video picker: ${String(error)}`, true);
  }
});

refreshButton.addEventListener("click", () => void loadStatus());
convertTab.addEventListener("click", () => setAppTab("convert"));
liveTab.addEventListener("click", () => setAppTab("live"));
statusTab.addEventListener("click", () => setAppTab("status"));
localSourceTab.addEventListener("click", () => setSourceMode("local"));
urlSourceTab.addEventListener("click", () => setSourceMode("url"));
videoUrlInput.addEventListener("input", updateInstallButton);
presetSelect.addEventListener("change", updatePresetDetails);
supportLink.addEventListener("click", (event) => {
  event.preventDefault();
  void openUrl(supportLink.href).catch((error: unknown) => {
    showMessage(`Couldn't open the support link: ${String(error)}`, true);
  });
  for (const link of document.querySelectorAll<HTMLAnchorElement>(".external-link, #notices-link")) {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      void openUrl(link.href).catch((error: unknown) => {
        showMessage(`Couldn't open the link: ${String(error)}`, true);
      });
    });
  }
});

async function installVideo(copyOnly: boolean) {
  if (isInstalling || !currentStatus?.folderExists) return;
  if (sourceMode === "local" && !selectedVideo) return;
  if (
    copyOnly &&
    (sourceMode !== "local" ||
      !isMp4File(selectedVideo) ||
      copyCompatibility?.sourcePath !== selectedVideo ||
      copyCompatibility?.result.compatible !== true)
  ) {
    return;
  }
  const sourceUrl = videoUrlInput.value.trim();
  if (sourceMode === "url" && !isHttpUrl(sourceUrl)) {
    showMessage("Enter a valid HTTP or HTTPS video page URL.", true);
    return;
  }
  if (sourceMode === "url" && !currentStatus.ytDlpAvailable) {
    showMessage("The bundled yt-dlp executable is missing. Reinstall the app.", true);
    return;
  }
  isInstalling = true;
  installButton.disabled = true;
  copyInstallButton.disabled = true;
  if (copyOnly) {
    copyInstallButton.textContent = "Copying…";
  } else {
    installButton.textContent = "Working…";
  }
  updateInstallButton();
  resetProgress();
  updateProgress({
    phase: "starting",
    percent: null,
    message: copyOnly
      ? "Copying the MP4 without conversion…"
      : sourceMode === "url" ? "Starting yt-dlp download…" : "Starting video conversion…",
    diagnostic: null,
  });
  resultMessage.hidden = true;
  try {
    const result = copyOnly
      ? await invoke<InstallResult>("copy_and_install", { sourcePath: selectedVideo })
      : await invoke<InstallResult>("convert_and_install", {
        sourcePath: sourceMode === "local" ? selectedVideo : null,
        sourceUrl: sourceMode === "url" ? sourceUrl : null,
        preset: selectedConversionPreset(),
      });
    const backupMessage = result.backupPath
      ? `Existing file backed up to ${result.backupPath}`
      : "Added as a new Teams background file.";
    updateProgress({
      phase: "completed",
      percent: 100,
      message: copyOnly ? "MP4 copied to Teams without conversion." : "Background saved to Teams.",
      diagnostic: null,
    });
    showMessage(
      `${copyOnly ? "Copied as" : "Installed as"} ${result.targetPath}\n${backupMessage}\nRestart Teams if the change is not visible.`,
    );
    await loadStatus();
  } catch (error) {
    updateProgress({
      phase: "failed",
      percent: null,
      message: copyOnly
        ? "The MP4 could not be copied. Check compatibility and try Convert & install."
        : "Video processing failed. Tool details are shown below.",
      diagnostic: null,
    });
    showMessage(
      `${copyOnly ? "Video copy or installation" : "Video download, conversion, or installation"} failed: ${String(error)}`,
      true,
    );
  } finally {
    isInstalling = false;
    installButton.innerHTML = 'Convert &amp; install <span aria-hidden="true">→</span>';
    copyInstallButton.textContent = "Copy compatible MP4 & install";
    updateInstallButton();
  }
}

installButton.addEventListener("click", () => void installVideo(false));
copyInstallButton.addEventListener("click", () => void installVideo(true));

void listen<ConversionProgress>("conversion-progress", ({ payload }) => {
  if (isInstalling) updateProgress(payload);
}).catch((error: unknown) => {
  showMessage(`Couldn't receive conversion progress: ${String(error)}`, true);
});

void document.fonts.ready.then(scheduleWindowFit);

void loadStatus();
updatePresetDetails();
