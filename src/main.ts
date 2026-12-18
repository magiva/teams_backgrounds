import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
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

type Mp4CatalogueEntry = {
  name: string;
  id: string;
  targetFilename: string;
};

type ConversionProgress = {
  phase: string;
  percent: number | null;
  message: string;
  diagnostic: string | null;
};

type ConversionPreset = "fast" | "balanced" | "quality";

type UpdateStatus = {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  portable: boolean;
  releaseUrl: string;
  downloadUrl: string;
  downloadLabel: string;
};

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
const mp4CatalogueButton =
  document.querySelector<HTMLButtonElement>("#read-mp4-catalogue")!;
const mp4CatalogueStatus =
  document.querySelector<HTMLParagraphElement>("#mp4-catalogue-status")!;
const mp4TileGrid =
  document.querySelector<HTMLDivElement>("#mp4-tile-grid")!;
const sourcePreview =
  document.querySelector<HTMLElement>("#source-preview")!;
const sourcePreviewVideo =
  document.querySelector<HTMLVideoElement>("#source-preview-video")!;
const updateBanner =
  document.querySelector<HTMLElement>("#update-banner")!;
const updateTitle =
  document.querySelector<HTMLElement>("#update-title")!;
const updateDetails =
  document.querySelector<HTMLParagraphElement>("#update-details")!;
const updateDownload =
  document.querySelector<HTMLButtonElement>("#update-download")!;
const updateRelease =
  document.querySelector<HTMLButtonElement>("#update-release")!;
const updateDismiss =
  document.querySelector<HTMLButtonElement>("#update-dismiss")!;
const updateDot =
  document.querySelector<HTMLSpanElement>("#update-dot")!;
const updateStatusLabel =
  document.querySelector<HTMLElement>("#update-status")!;
const updateStatusDetail =
  document.querySelector<HTMLParagraphElement>("#update-status-detail")!;
const checkUpdateStatus =
  document.querySelector<HTMLButtonElement>("#check-update-status")!;
const convertTab = document.querySelector<HTMLButtonElement>("#convert-tab")!;
const statusTab = document.querySelector<HTMLButtonElement>("#status-tab")!;
const convertView = document.querySelector<HTMLDivElement>("#convert-view")!;
const liveView = document.querySelector<HTMLElement>("#live-view")!;
const statusView = document.querySelector<HTMLElement>("#status-view")!;
const overallStatusDot = document.querySelector<HTMLSpanElement>("#overall-status-dot")!;
let selectedVideo: string | null = null;
let sourceMode: "local" | "url" = "local";
let currentStatus: AppStatus | null = null;
let isInstalling = false;
let isCheckingCopyCompatibility = false;
let copyCheckGeneration = 0;
let copyCompatibility: { sourcePath: string; result: CopyCompatibility } | null = null;
let diagnosticLines: string[] = [];
let mp4CatalogueEntries: Mp4CatalogueEntry[] = [];
let selectedMp4Tile: Mp4CatalogueEntry | null = null;
let updateStatus: UpdateStatus | null = null;
function setAppTab(tab: "convert" | "live" | "status") {
  const isConvert = tab === "convert";
  const isLive = tab === "live";
  convertView.hidden = !isConvert;
  liveView.hidden = !isLive;
  statusView.hidden = tab !== "status";
  for (const [button, selected] of [
    [convertTab, isConvert],
    [statusTab, tab === "status"],
  ] as const) {
    button.classList.toggle("active", selected);
    button.setAttribute("aria-selected", String(selected));
  }
  if (!isLive) stopLiveCameraPreview();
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
    fast: "640×360 canvas · 30 fps · 4 Mbps · padded to fit",
    balanced: "640×360 canvas · 30 fps · 8 Mbps · padded to fit",
    quality: "640×360 canvas · 30 fps · 12 Mbps · padded to fit",
  };
  presetDetails.textContent = details[selectedConversionPreset()];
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
  setCopyCompatibilityMessage("Checking the MP4 codec, dimensions, frame rate, and first frame…");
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

function setSourcePreview(path: string | null) {
  sourcePreviewVideo.pause();
  sourcePreviewVideo.removeAttribute("src");
  sourcePreviewVideo.load();
  if (!path) {
    sourcePreview.hidden = true;
    return;
  }
  sourcePreviewVideo.src = convertFileSrc(path);
  sourcePreview.hidden = false;
  sourcePreviewVideo.load();
}

sourcePreview.addEventListener("mouseenter", () => {
  void sourcePreviewVideo.play().catch(() => {});
});
sourcePreview.addEventListener("mouseleave", () => {
  sourcePreviewVideo.pause();
  sourcePreviewVideo.currentTime = 0;
});
sourcePreview.addEventListener("focusin", () => {
  void sourcePreviewVideo.play().catch(() => {});
});
sourcePreview.addEventListener("focusout", () => sourcePreviewVideo.pause());

function setSourceMode(mode: "local" | "url") {
  sourceMode = mode;
  if (mode === "url") setSourcePreview(null);
  else setSourcePreview(selectedVideo);
  localSource.hidden = mode !== "local";
  urlSource.hidden = mode !== "url";
  localSourceTab.classList.toggle("active", mode === "local");
  urlSourceTab.classList.toggle("active", mode === "url");
  localSourceTab.setAttribute("aria-pressed", String(mode === "local"));
  urlSourceTab.setAttribute("aria-pressed", String(mode === "url"));
  if (mode === "url") {
    outputFilenameLabel.textContent =
      selectedMp4Tile?.targetFilename ?? "Based on downloaded video title";
  } else if (selectedVideo) {
    outputFilenameLabel.textContent =
      selectedMp4Tile?.targetFilename ??
      `${(selectedVideo.split(/[\\/]/).pop() ?? selectedVideo).replace(/\.[^.]+$/, "")}.mp4`;
  } else {
    outputFilenameLabel.textContent = "—";
  }
  resetProgress();
  resultMessage.hidden = true;
  updateInstallButton();
  void checkCopyCompatibility(selectedVideo);
}

async function checkForUpdate() {
  checkUpdateStatus.disabled = true;
  updateDot.className = "status-dot";
  updateStatusLabel.textContent = "Checking for updates…";
  updateStatusDetail.textContent = "Reading the latest GitHub release.";
  try {
    updateStatus = await invoke<UpdateStatus>("check_for_update");
    if (!updateStatus.updateAvailable) {
      updateDot.className = "status-dot ready";
      updateStatusLabel.textContent = `You are on the latest version (v${updateStatus.currentVersion})`;
      updateStatusDetail.textContent = `Latest GitHub release: v${updateStatus.latestVersion}`;
      return;
    }
    updateDot.className = "status-dot missing";
    updateTitle.textContent = `Teams Backgrounds v${updateStatus.latestVersion} is available`;
    updateDetails.textContent =
      `You are running v${updateStatus.currentVersion}. ` +
      (updateStatus.portable
        ? "Download the portable ZIP and replace the extracted app files."
        : "Run the installer to update the installed app.");
    updateDownload.textContent = updateStatus.downloadLabel;
    updateBanner.hidden = false;
    updateStatusLabel.textContent = `Update available: v${updateStatus.latestVersion}`;
    updateStatusDetail.textContent = `You are running v${updateStatus.currentVersion}.`;
  } catch (error) {
    updateDot.className = "status-dot missing";
    updateStatusLabel.textContent = "Update check failed";
    updateStatusDetail.textContent = String(error);
    console.warn(`Could not check for updates: ${String(error)}`);
  } finally {
    checkUpdateStatus.disabled = false;
  }
}

updateDownload.addEventListener("click", () => {
  if (!updateStatus) return;
  void openUrl(updateStatus.downloadUrl).catch((error: unknown) => {
    showMessage(`Couldn't open the update download: ${String(error)}`, true);
  });
});

updateRelease.addEventListener("click", () => {
  if (!updateStatus) return;
  void openUrl(updateStatus.releaseUrl).catch((error: unknown) => {
    showMessage(`Couldn't open the release page: ${String(error)}`, true);
  });
});

updateDismiss.addEventListener("click", () => {
  updateBanner.hidden = true;
});

checkUpdateStatus.addEventListener("click", () => void checkForUpdate());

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
    if (!mp4CatalogueButton.disabled) mp4CatalogueButton.click();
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
    setSourcePreview(path);
    const uploadedFilename = path.split(/[\\/]/).pop() ?? path;
    const extensionStart = uploadedFilename.lastIndexOf(".");
    const outputStem = extensionStart > 0
      ? uploadedFilename.slice(0, extensionStart)
      : uploadedFilename;
    outputFilenameLabel.textContent =
      selectedMp4Tile?.targetFilename ?? `${outputStem}.mp4`;
    resetProgress();
    resultMessage.hidden = true;
    updateInstallButton();
    void checkCopyCompatibility(path);
  } catch (error) {
    showMessage(`Couldn't open the video picker: ${String(error)}`, true);
  }
});

refreshButton.addEventListener("click", () => void loadStatus());
mp4CatalogueButton.addEventListener("click", async () => {
  mp4CatalogueButton.disabled = true;
  mp4CatalogueStatus.textContent = "Reading the Teams MP4 catalogue…";
  try {
    mp4CatalogueEntries = await invoke<Mp4CatalogueEntry[]>("get_local_mp4_tiles");
    mp4TileGrid.replaceChildren();
    if (mp4CatalogueEntries.length === 0) {
      mp4CatalogueStatus.textContent =
        "No installed animated Teams slot videos were found.";
      selectedMp4Tile = null;
      return;
    }
    for (const entry of mp4CatalogueEntries) {
      const tile = document.createElement("button");
      tile.type = "button";
      tile.className = "mp4-tile";
      tile.dataset.filename = entry.targetFilename;
      tile.setAttribute("aria-label", `Replace ${entry.name}`);

      const video = document.createElement("video");
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.preload = "metadata";
      video.controls = false;
      if (currentStatus?.backgroundFolder) {
        video.src = convertFileSrc(
          `${currentStatus.backgroundFolder}\\${entry.targetFilename}`,
        );
      }

      const label = document.createElement("span");
      label.className = "mp4-tile-label";
      label.textContent = entry.name;
      tile.append(video, label);

      tile.addEventListener("mouseenter", () => {
        void video.play().catch(() => {});
      });
      tile.addEventListener("mouseleave", () => {
        video.pause();
        video.currentTime = 0;
      });
      tile.addEventListener("focus", () => {
        void video.play().catch(() => {});
      });
      tile.addEventListener("blur", () => video.pause());
      tile.addEventListener("click", () => selectMp4Tile(entry));

      mp4TileGrid.append(tile);
    }
    mp4CatalogueStatus.textContent =
      `Found ${mp4CatalogueEntries.length} animated Teams slot${mp4CatalogueEntries.length === 1 ? "" : "s"}.`;
  } catch (error) {
    mp4CatalogueStatus.textContent = `Could not read the Teams MP4 catalogue: ${String(error)}`;
  } finally {
    mp4CatalogueButton.disabled = false;
  }
});
function selectMp4Tile(entry: Mp4CatalogueEntry) {
  selectedMp4Tile = entry;
  for (const tile of mp4TileGrid.querySelectorAll<HTMLButtonElement>(".mp4-tile")) {
    tile.classList.toggle("selected", tile.dataset.filename === entry.targetFilename);
  }
  outputFilenameLabel.textContent =
    selectedMp4Tile?.targetFilename ?? (
      selectedVideo
        ? `${(selectedVideo.split(/[\\/]/).pop() ?? "background").replace(/\.[^.]+$/, "")}.mp4`
        : "—"
    );
  mp4CatalogueStatus.textContent = selectedMp4Tile
    ? `Replacement target: ${selectedMp4Tile.targetFilename}`
    : "No MP4 tile selected.";
  updateInstallButton();
}
convertTab.addEventListener("click", () => setAppTab("convert"));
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
      ? await invoke<InstallResult>("copy_and_install", {
        sourcePath: selectedVideo,
        targetFilename: selectedMp4Tile?.targetFilename ?? null,
      })
      : await invoke<InstallResult>("convert_and_install", {
        sourcePath: sourceMode === "local" ? selectedVideo : null,
        sourceUrl: sourceMode === "url" ? sourceUrl : null,
        preset: selectedConversionPreset(),
        targetFilename: selectedMp4Tile?.targetFilename ?? null,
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

void loadStatus();
void checkForUpdate();
updatePresetDetails();
