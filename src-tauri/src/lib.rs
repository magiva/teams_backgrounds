use serde::{Deserialize, Serialize};
use std::{
    env, fs,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    thread,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};
use url::Url;

mod virtual_camera;

const GITHUB_LATEST_RELEASE_URL: &str =
    "https://api.github.com/repos/magiva/teams_backgrounds/releases/latest";

const TEAMS_BACKGROUND_RELATIVE_PATH: &[&str] = &[
    "Packages",
    "MSTeams_8wekyb3d8bbwe",
    "LocalCache",
    "Microsoft",
    "MSTeams",
    "Backgrounds",
];
const H264_ENCODER_FALLBACK_ORDER: &[&str] = &["h264_nvenc", "h264_qsv", "h264_mf", "libopenh264"];
const BUILT_IN_ANIMATED_SLOTS: &[&str] = &[
    "blueSparklesHolidayAnimated_v=0.1.mp4",
    "feelingDreamy2Animated_v=0.1.mp4",
    "feelingDreamy4Animated_v=0.1.mp4",
    "feelingDreamy5Animated_v=0.2.mp4",
    "feelingDreamy7Animated_v=0.1.mp4",
    "holidayLightsAnimated_v=0.1.mp4",
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Mp4CatalogueEntry {
    name: String,
    id: String,
    target_filename: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppStatus {
    background_folder: String,
    folder_exists: bool,
    ffmpeg_available: bool,
    ffmpeg_version: Option<String>,
    yt_dlp_available: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InstallResult {
    target_path: String,
    backup_path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CopyCompatibility {
    compatible: bool,
    message: String,
}

#[derive(Deserialize)]
struct GitHubRelease {
    tag_name: String,
    html_url: String,
    assets: Vec<GitHubReleaseAsset>,
}

#[derive(Deserialize)]
struct GitHubReleaseAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateStatus {
    current_version: String,
    latest_version: String,
    update_available: bool,
    portable: bool,
    release_url: String,
    download_url: String,
    download_label: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ConversionProgress {
    phase: String,
    percent: Option<f64>,
    message: String,
    diagnostic: Option<String>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum ConversionPreset {
    Fast,
    Balanced,
    Quality,
}

struct ConversionSettings {
    video_filter: &'static str,
    video_bitrate: &'static str,
}

fn conversion_settings(preset: ConversionPreset) -> ConversionSettings {
    // Teams' animated-background workaround is stable at this fixed 16:9 target.
    // Keep every preset silent and 30 fps; only encoding size/quality differs.
    match preset {
        ConversionPreset::Fast => ConversionSettings {
            video_filter: "scale=640:360:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=640:360:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30",
            video_bitrate: "4M",
        },
        ConversionPreset::Balanced => ConversionSettings {
            video_filter: "scale=640:360:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=640:360:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30",
            video_bitrate: "8M",
        },
        ConversionPreset::Quality => ConversionSettings {
            video_filter: "scale=640:360:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=640:360:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30",
            video_bitrate: "12M",
        },
    }
}

fn emit_conversion_progress(app: &AppHandle, progress: ConversionProgress) {
    if let Err(error) = app.emit("conversion-progress", progress) {
        eprintln!("Could not report conversion progress to the app: {error}");
    }
}

fn background_folder() -> Result<PathBuf, String> {
    let local_app_data =
        env::var_os("LOCALAPPDATA").ok_or("Windows LOCALAPPDATA is not available.")?;
    let app_data = env::var_os("APPDATA");

    let mut candidates = Vec::new();
    let mut new_teams_folder = PathBuf::from(&local_app_data);
    for component in TEAMS_BACKGROUND_RELATIVE_PATH {
        new_teams_folder.push(component);
    }
    candidates.push(new_teams_folder.clone());
    candidates.push(new_teams_folder.join("Uploads"));

    if let Some(app_data) = app_data {
        let app_data = PathBuf::from(app_data);
        candidates.push(app_data.join("Microsoft").join("Teams").join("Backgrounds"));
        candidates.push(
            app_data
                .join("Microsoft")
                .join("Teams")
                .join("Backgrounds")
                .join("Uploads"),
        );
        candidates.push(
            PathBuf::from(&local_app_data)
                .join("Microsoft")
                .join("Teams")
                .join("Backgrounds"),
        );
        candidates.push(
            PathBuf::from(&local_app_data)
                .join("Microsoft")
                .join("Teams")
                .join("Backgrounds")
                .join("Uploads"),
        );
    }

    let mut best: Option<(i64, PathBuf)> = None;
    for candidate in candidates {
        if !candidate.is_dir() {
            continue;
        }
        let Ok(entries) = fs::read_dir(&candidate) else {
            continue;
        };
        let mut mp4_count = 0i64;
        let mut thumb_count = 0i64;
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            match path
                .extension()
                .and_then(|extension| extension.to_str())
                .unwrap_or_default()
                .to_lowercase()
                .as_str()
            {
                "mp4" => mp4_count += 1,
                "png" | "jpg" | "jpeg" | "webp" => thumb_count += 1,
                _ => {}
            }
        }
        if mp4_count == 0 {
            continue;
        }
        let mut score = mp4_count * 100 + thumb_count * 20;
        if candidate.to_string_lossy().contains("MSTeams") {
            score += 5;
        }
        if candidate.to_string_lossy().contains("Packages") {
            score += 5;
        }
        if best
            .as_ref()
            .is_none_or(|(best_score, _)| score > *best_score)
        {
            best = Some((score, candidate));
        }
    }

    Ok(best.map(|(_, path)| path).unwrap_or(new_teams_folder))
}

fn bundled_ffmpeg_path(app: &AppHandle) -> Result<Option<PathBuf>, String> {
    let resource_path = app
        .path()
        .resource_dir()
        .map_err(|error| format!("Could not locate application resources: {error}"))?
        .join("ffmpeg")
        .join("ffmpeg.exe");
    if resource_path.is_file() {
        return Ok(Some(resource_path));
    }

    if let Ok(executable) = env::current_exe() {
        if let Some(parent) = executable.parent() {
            let portable_path = parent.join("ffmpeg").join("ffmpeg.exe");
            if portable_path.is_file() {
                return Ok(Some(portable_path));
            }
        }
    }

    #[cfg(debug_assertions)]
    {
        let development_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("ffmpeg")
            .join("ffmpeg.exe");
        if development_path.is_file() {
            return Ok(Some(development_path));
        }
    }

    Ok(None)
}

fn bundled_yt_dlp_path(app: &AppHandle) -> Result<Option<PathBuf>, String> {
    let resource_path = app
        .path()
        .resource_dir()
        .map_err(|error| format!("Could not locate application resources: {error}"))?
        .join("yt-dlp")
        .join("yt-dlp.exe");
    if resource_path.is_file() {
        return Ok(Some(resource_path));
    }

    if let Ok(executable) = env::current_exe() {
        if let Some(parent) = executable.parent() {
            let portable_path = parent.join("yt-dlp").join("yt-dlp.exe");
            if portable_path.is_file() {
                return Ok(Some(portable_path));
            }
        }
    }

    #[cfg(debug_assertions)]
    {
        let development_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("yt-dlp")
            .join("yt-dlp.exe");
        if development_path.is_file() {
            return Ok(Some(development_path));
        }
    }

    Ok(None)
}

fn hide_console_window(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    #[cfg(not(windows))]
    let _ = command;
}

fn ffmpeg_version(ffmpeg_path: Option<&Path>) -> Result<Option<String>, String> {
    let Some(ffmpeg_path) = ffmpeg_path else {
        return Ok(None);
    };

    let mut command = Command::new(ffmpeg_path);
    command.arg("-version");
    hide_console_window(&mut command);
    match command.output() {
        Ok(output) if output.status.success() => {
            let first_line = String::from_utf8_lossy(&output.stdout)
                .lines()
                .next()
                .unwrap_or("FFmpeg is installed.")
                .to_string();
            Ok(Some(first_line))
        }
        Ok(_) => Ok(None),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("Could not run FFmpeg: {error}")),
    }
}

fn normalized_version(version: &str) -> Vec<u64> {
    version
        .trim()
        .trim_start_matches(['v', 'V'])
        .split('.')
        .filter_map(|part| part.parse::<u64>().ok())
        .collect()
}

fn version_is_newer(current: &str, latest: &str) -> bool {
    let current = normalized_version(current);
    let latest = normalized_version(latest);
    let length = current.len().max(latest.len());
    for index in 0..length {
        let current_part = current.get(index).copied().unwrap_or(0);
        let latest_part = latest.get(index).copied().unwrap_or(0);
        if latest_part != current_part {
            return latest_part > current_part;
        }
    }
    false
}

fn running_portably() -> bool {
    let Ok(executable) = env::current_exe() else {
        return true;
    };
    let path = executable.to_string_lossy().to_lowercase();
    !(path.contains("\\program files\\")
        || path.contains("\\program files (x86)\\")
        || path.contains("\\windowsapps\\"))
}

#[tauri::command]
async fn check_for_update() -> Result<UpdateStatus, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let client = reqwest::blocking::Client::builder()
            .user_agent("Teams-Backgrounds-Updater")
            .timeout(std::time::Duration::from_secs(10))
            .build()
            .map_err(|error| format!("Could not initialize the update checker: {error}"))?;
        let latest_response = client.get(GITHUB_LATEST_RELEASE_URL).send();
        let release: GitHubRelease = match latest_response {
            Ok(response) if response.status().is_success() => response
                .json()
                .map_err(|error| format!("Could not decode the latest GitHub release: {error}"))?,
            _ => {
                let response = client
                    .get("https://api.github.com/repos/magiva/teams_backgrounds/releases")
                    .send()
                    .map_err(|error| format!("Could not check GitHub releases: {error}"))?;
                if !response.status().is_success() {
                    return Err(format!(
                        "GitHub release request returned HTTP {}.",
                        response.status()
                    ));
                }
                let releases: Vec<GitHubRelease> = response
                    .json()
                    .map_err(|error| format!("Could not decode GitHub releases: {error}"))?;
                releases
                    .into_iter()
                    .find(|release| !release.tag_name.trim().is_empty())
                    .ok_or("GitHub returned no releases.")?
            }
        };
        let latest_version = release.tag_name.trim().trim_start_matches(['v', 'V']);
        let portable = running_portably();
        let download_asset = if portable {
            release
                .assets
                .iter()
                .find(|asset| asset.name.contains("Portable") && asset.name.ends_with(".zip"))
        } else {
            release
                .assets
                .iter()
                .find(|asset| asset.name.ends_with("-setup.exe"))
        };
        let download_url = download_asset
            .map(|asset| asset.browser_download_url.clone())
            .unwrap_or_else(|| release.html_url.clone());
        let download_label = if portable {
            "Get portable ZIP"
        } else {
            "Update & install"
        }
        .to_string();
        let current_version = env!("CARGO_PKG_VERSION");
        Ok(UpdateStatus {
            current_version: current_version.to_string(),
            latest_version: latest_version.to_string(),
            update_available: version_is_newer(current_version, latest_version),
            portable,
            release_url: release.html_url,
            download_url,
            download_label,
        })
    })
    .await
    .map_err(|error| format!("The update-check task failed: {error}"))?
}

#[tauri::command]
fn get_app_status(app: AppHandle) -> Result<AppStatus, String> {
    let folder = background_folder()?;
    let folder_exists = folder.is_dir();

    let ffmpeg_path = bundled_ffmpeg_path(&app)?;
    let version = ffmpeg_version(ffmpeg_path.as_deref())?;
    let yt_dlp_available = bundled_yt_dlp_path(&app)?.is_some();
    Ok(AppStatus {
        background_folder: folder.to_string_lossy().into_owned(),
        folder_exists,
        ffmpeg_available: version.is_some(),
        ffmpeg_version: version,
        yt_dlp_available,
    })
}

fn uploaded_output_filename(source: &Path) -> Result<String, String> {
    let stem = source
        .file_stem()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .ok_or("Could not determine the selected video's filename.")?;
    Ok(format!("{stem}.mp4"))
}

#[tauri::command]
async fn get_local_mp4_tiles() -> Result<Vec<Mp4CatalogueEntry>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let folder = background_folder()?;
        if !folder.is_dir() {
            return Err(format!(
                "The Teams background folder does not exist: {}",
                folder.display()
            ));
        }
        let mut entries = fs::read_dir(&folder)
            .map_err(|error| format!("Could not scan Teams MP4 backgrounds: {error}"))?
            .filter_map(|item| item.ok())
            .filter_map(|item| {
                let path = item.path();
                if !path.is_file()
                    || !path
                        .extension()
                        .and_then(|extension| extension.to_str())
                        .is_some_and(|extension| extension.eq_ignore_ascii_case("mp4"))
                {
                    return None;
                }
                let filename = path.file_name()?.to_string_lossy().into_owned();
                if !BUILT_IN_ANIMATED_SLOTS.contains(&filename.as_str()) {
                    return None;
                }
                let stem = path
                    .file_stem()
                    .and_then(|value| value.to_str())
                    .unwrap_or("background")
                    .to_string();
                Some(Mp4CatalogueEntry {
                    id: filename.clone(),
                    name: stem,
                    target_filename: filename,
                })
            })
            .collect::<Vec<_>>();
        entries.sort_by(|left, right| left.name.to_lowercase().cmp(&right.name.to_lowercase()));
        Ok(entries)
    })
    .await
    .map_err(|error| format!("The Teams MP4 scan task failed: {error}"))?
}

fn unique_backup_path(folder: &Path, filename: &str, timestamp: u128) -> PathBuf {
    let backups = folder.join("Backups");
    let source = Path::new(filename);
    let stem = source.file_stem().unwrap_or_default().to_string_lossy();
    let extension = source.extension().unwrap_or_default().to_string_lossy();
    let base_name = format!("{stem}.{timestamp}.backup.{extension}");
    let mut candidate = backups.join(&base_name);
    let mut suffix = 1u32;
    while candidate.exists() {
        candidate = backups.join(format!("{stem}.{timestamp}.{suffix}.backup.{extension}"));
        suffix += 1;
    }
    candidate
}

fn validate_install_target(target: &Path) -> Result<bool, String> {
    match fs::symlink_metadata(target) {
        Ok(metadata) if metadata.file_type().is_file() => Ok(true),
        Ok(_) => Err(format!(
            "The output path is not a regular file: {}",
            target.display()
        )),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(format!(
            "Could not inspect the output path {}: {error}",
            target.display()
        )),
    }
}

fn install_staged_video(
    folder: &Path,
    output_filename: &str,
    temp_path: &Path,
    timestamp: u128,
) -> Result<InstallResult, String> {
    let target = folder.join(output_filename);
    let target_exists = validate_install_target(&target)?;
    let backup = if target_exists {
        let backup_dir = folder.join("Backups");
        fs::create_dir_all(&backup_dir)
            .map_err(|error| format!("Could not create the backup folder: {error}"))?;
        let backup = unique_backup_path(folder, output_filename, timestamp);
        fs::copy(&target, &backup).map_err(|error| {
            format!("Could not back up the existing file; it was not changed: {error}")
        })?;
        Some(backup)
    } else {
        None
    };

    if target_exists {
        if let Err(error) = fs::remove_file(&target) {
            let cleanup_note = remove_temp_file(temp_path)
                .err()
                .map(|message| format!(" {message}"))
                .unwrap_or_default();
            let backup_note = backup
                .as_ref()
                .map(|path| format!(" Its backup is at {}.", path.display()))
                .unwrap_or_default();
            return Err(format!(
                "Could not replace the existing file.{backup_note} {error}.{cleanup_note}"
            ));
        }
    }
    if let Err(error) = fs::rename(temp_path, &target) {
        let restore_note = match backup.as_ref() {
            Some(backup_path) => match fs::copy(backup_path, &target) {
                Ok(_) => " The original file was restored.".to_string(),
                Err(restore_error) => format!(
                    " Automatic restore failed: {restore_error}. Restore it manually from {}.",
                    backup_path.display()
                ),
            },
            None => String::new(),
        };
        let cleanup_result = remove_temp_file(temp_path);
        let cleanup_note = cleanup_result
            .err()
            .map(|message| format!(" {message}"))
            .unwrap_or_default();
        return Err(format!(
            "Could not install the video: {error}.{restore_note}{cleanup_note}"
        ));
    }

    Ok(InstallResult {
        target_path: target.to_string_lossy().into_owned(),
        backup_path: backup.map(|path| path.to_string_lossy().into_owned()),
    })
}

fn parse_timestamp_ms(value: &str) -> Option<u64> {
    let mut parts = value.split(':');
    let hours = parts.next()?.parse::<u64>().ok()?;
    let minutes = parts.next()?.parse::<u64>().ok()?;
    let seconds = parts.next()?.parse::<f64>().ok()?;
    if parts.next().is_some()
        || minutes >= 60
        || !seconds.is_finite()
        || !(0.0..60.0).contains(&seconds)
    {
        return None;
    }
    Some((hours * 3600 + minutes * 60) * 1000 + (seconds * 1000.0) as u64)
}

fn ffmpeg_progress_percent(out_time_ms: u64, duration_ms: u64) -> f64 {
    ((out_time_ms as f64 / duration_ms as f64) * 100.0).clamp(0.0, 100.0)
}

fn append_diagnostic(diagnostics: &mut Vec<String>, line: &str) {
    if diagnostics.len() == 16 {
        diagnostics.remove(0);
    }
    diagnostics.push(line.to_string());
}

fn format_diagnostics(diagnostics: &[String]) -> String {
    if diagnostics.is_empty() {
        "The tool exited without diagnostic output.".to_string()
    } else {
        diagnostics.join("\n").chars().take(1400).collect()
    }
}

fn emit_tool_diagnostic(app: &AppHandle, tool: &str, line: String) {
    emit_conversion_progress(
        app,
        ConversionProgress {
            phase: "diagnostic".to_string(),
            percent: None,
            message: format!("{tool} reported a warning or error."),
            diagnostic: Some(format!("[{tool}] {line}")),
        },
    );
}

fn collect_tool_diagnostics(
    app: AppHandle,
    stderr: impl Read + Send + 'static,
    tool: &'static str,
    duration_ms: Option<Arc<AtomicU64>>,
) -> thread::JoinHandle<Result<Vec<String>, String>> {
    thread::spawn(move || {
        let reader = BufReader::new(stderr);
        let mut diagnostics = Vec::new();
        for line in reader.lines() {
            let line =
                line.map_err(|error| format!("Could not read {tool} diagnostics: {error}"))?;
            if let Some(duration_ms) = duration_ms.as_ref() {
                if let Some(duration) = line
                    .split("Duration: ")
                    .nth(1)
                    .and_then(|value| value.split(',').next())
                    .and_then(parse_timestamp_ms)
                {
                    duration_ms.store(duration, Ordering::Relaxed);
                }
            }
            if line.trim().is_empty()
                || !(line.contains("[warning]")
                    || line.contains("[error]")
                    || line.contains("Error")
                    || line.contains("error")
                    || line.contains("Invalid")
                    || line.contains("failed")
                    || line.contains("Failed"))
            {
                continue;
            }
            let diagnostic = format!("[{tool}] {line}");
            append_diagnostic(&mut diagnostics, &diagnostic);
            emit_tool_diagnostic(&app, tool, line);
        }
        Ok(diagnostics)
    })
}

fn report_ffmpeg_progress(
    app: AppHandle,
    stdout: impl Read + Send + 'static,
    duration_ms: Arc<AtomicU64>,
) -> thread::JoinHandle<Result<(), String>> {
    thread::spawn(move || {
        let reader = BufReader::new(stdout);
        let mut out_time_ms = 0;
        for line in reader.lines() {
            let line = line.map_err(|error| format!("Could not read FFmpeg progress: {error}"))?;
            let Some((key, value)) = line.split_once('=') else {
                continue;
            };
            if key == "out_time_us" || key == "out_time_ms" {
                if let Ok(time) = value.parse::<u64>() {
                    out_time_ms = time / 1000;
                }
            } else if key == "out_time" {
                if let Some(time) = parse_timestamp_ms(value) {
                    out_time_ms = time;
                }
            } else if key == "progress" {
                let duration = duration_ms.load(Ordering::Relaxed);
                let percent = if duration == 0 {
                    None
                } else {
                    Some(ffmpeg_progress_percent(out_time_ms, duration))
                };
                let message = percent
                    .map(|value| format!("Converting video — {value:.0}%"))
                    .unwrap_or_else(|| "Converting video…".to_string());
                emit_conversion_progress(
                    &app,
                    ConversionProgress {
                        phase: if value == "end" {
                            "saving".to_string()
                        } else {
                            "converting".to_string()
                        },
                        percent: if value == "end" { Some(100.0) } else { percent },
                        message,
                        diagnostic: None,
                    },
                );
            }
        }
        Ok(())
    })
}

fn create_hidden_ffmpeg(
    ffmpeg_path: &Path,
    source: &Path,
    destination: &Path,
    encoder: &str,
    settings: &ConversionSettings,
) -> Command {
    let mut command = Command::new(ffmpeg_path);
    command
        .args([
            "-hide_banner",
            "-loglevel",
            "info",
            "-nostats",
            "-progress",
            "pipe:1",
            "-y",
            "-i",
        ])
        .arg(source)
        .args([
            "-map",
            "0:v:0",
            "-vf",
            settings.video_filter,
            "-an",
            "-c:v",
            encoder,
        ]);
    if encoder == "h264_nvenc" {
        command.args(["-preset", "p1"]);
    }
    command
        .args([
            "-b:v",
            settings.video_bitrate,
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            "-f",
            "mp4",
        ])
        .arg(destination)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    hide_console_window(&mut command);
    command
}

fn run_ffmpeg_with_encoder(
    app: &AppHandle,
    ffmpeg_path: &Path,
    source: &Path,
    destination: &Path,
    encoder: &str,
    settings: &ConversionSettings,
) -> Result<(), String> {
    emit_conversion_progress(
        app,
        ConversionProgress {
            phase: "starting".to_string(),
            percent: None,
            message: match encoder {
                "h264_nvenc" => "Starting NVIDIA hardware encoding…".to_string(),
                "h264_qsv" => "Starting Intel Quick Sync encoding…".to_string(),
                "h264_mf" => "Starting Windows hardware encoding…".to_string(),
                "libopenh264" => "Starting software H.264 encoding…".to_string(),
                _ => format!("Starting {encoder} encoding…"),
            },
            diagnostic: None,
        },
    );
    let mut child = create_hidden_ffmpeg(ffmpeg_path, source, destination, encoder, settings)
        .spawn()
        .map_err(|error| format!("Could not start the bundled FFmpeg executable: {error}"))?;
    let stdout = child
        .stdout
        .take()
        .ok_or("Could not capture FFmpeg progress output.")?;
    let stderr = child
        .stderr
        .take()
        .ok_or("Could not capture FFmpeg diagnostic output.")?;
    let duration_ms = Arc::new(AtomicU64::new(0));
    let diagnostics_reader = collect_tool_diagnostics(
        app.clone(),
        stderr,
        "FFmpeg",
        Some(Arc::clone(&duration_ms)),
    );
    let progress_reader = report_ffmpeg_progress(app.clone(), stdout, duration_ms);
    let status = child
        .wait()
        .map_err(|error| format!("Could not wait for FFmpeg to finish: {error}"))?;
    let diagnostics = diagnostics_reader
        .join()
        .map_err(|_| "The FFmpeg diagnostic reader stopped unexpectedly.".to_string())??;
    progress_reader
        .join()
        .map_err(|_| "The FFmpeg progress reader stopped unexpectedly.".to_string())??;

    if !status.success() {
        return Err(format!(
            "FFmpeg using {encoder} failed (exit code {}).\n{}",
            status.code().unwrap_or(-1),
            format_diagnostics(&diagnostics)
        ));
    }
    Ok(())
}

fn run_ffmpeg(
    app: &AppHandle,
    ffmpeg_path: &Path,
    source: &Path,
    destination: &Path,
    preset: ConversionPreset,
) -> Result<(), String> {
    let settings = conversion_settings(preset);
    let mut failures = Vec::new();
    for &encoder in H264_ENCODER_FALLBACK_ORDER {
        if let Err(error) =
            run_ffmpeg_with_encoder(app, ffmpeg_path, source, destination, encoder, &settings)
        {
            failures.push(format!("[{encoder}] {error}"));
            let _ = remove_temp_file(destination);
            emit_conversion_progress(
                app,
                ConversionProgress {
                    phase: "fallback".to_string(),
                    percent: None,
                    message: match encoder {
                        "h264_nvenc" => "NVIDIA encoding is unavailable; trying Intel Quick Sync…",
                        "h264_qsv" => "Intel Quick Sync is unavailable; trying Windows encoding…",
                        "h264_mf" => {
                            "Windows hardware encoding is unavailable; trying software encoding…"
                        }
                        "libopenh264" => "Software encoding was unable to finish.",
                        _ => "Trying another H.264 encoder…",
                    }
                    .to_string(),
                    diagnostic: None,
                },
            );
            continue;
        }
        return Ok(());
    }
    Err(format!(
        "All H.264 encoders failed.\n{}",
        failures.join("\n")
    ))
}

fn remove_temp_file(path: &Path) -> Result<(), String> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!(
            "Could not remove temporary output {}: {error}",
            path.display()
        )),
    }
}

fn remove_temp_dir(path: &Path) -> Result<(), String> {
    match fs::remove_dir_all(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!(
            "Could not remove temporary download folder {}: {error}",
            path.display()
        )),
    }
}

fn validate_video_url(value: &str) -> Result<Url, String> {
    let url = Url::parse(value).map_err(|error| format!("The video URL is invalid: {error}"))?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(
            "Use a valid HTTP or HTTPS video URL without embedded credentials.".to_string(),
        );
    }
    Ok(url)
}

fn create_download_dir() -> Result<PathBuf, String> {
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("System clock is before the Unix epoch: {error}"))?
        .as_nanos();
    let directory = env::temp_dir().join(format!(
        "teams-backgrounds-download-{}-{timestamp}",
        std::process::id()
    ));
    fs::create_dir(&directory).map_err(|error| {
        format!(
            "Could not create temporary download folder {}: {error}",
            directory.display()
        )
    })?;
    Ok(directory)
}

fn parse_yt_dlp_progress(line: &str) -> Option<(f64, String)> {
    let fields = line.strip_prefix("__TEAMS_BG_PROGRESS__")?;
    let mut fields = fields.splitn(3, '|');
    let percent = fields.next()?.trim().parse::<f64>().ok()?;
    if !percent.is_finite() {
        return None;
    }
    let speed = fields.next().unwrap_or("").trim();
    let eta = fields.next().unwrap_or("").trim();
    let detail = [speed, eta]
        .into_iter()
        .filter(|value| !value.is_empty() && *value != "NA")
        .collect::<Vec<_>>()
        .join(" · ");
    let message = if detail.is_empty() {
        format!("Downloading video — {percent:.0}%")
    } else {
        format!("Downloading video — {percent:.0}% ({detail})")
    };
    Some((percent.clamp(0.0, 100.0), message))
}

fn read_yt_dlp_diagnostics(
    app: AppHandle,
    stderr: impl Read + Send + 'static,
) -> thread::JoinHandle<Result<Vec<String>, String>> {
    thread::spawn(move || {
        let reader = BufReader::new(stderr);
        let mut diagnostics = Vec::new();
        for line in reader.lines() {
            let line = line.map_err(|error| format!("Could not read yt-dlp output: {error}"))?;
            if let Some((percent, message)) = parse_yt_dlp_progress(&line) {
                emit_conversion_progress(
                    &app,
                    ConversionProgress {
                        phase: "downloading".to_string(),
                        percent: Some(percent),
                        message,
                        diagnostic: None,
                    },
                );
                continue;
            }
            let lower = line.to_ascii_lowercase();
            if lower.contains("warning") || lower.contains("error") {
                append_diagnostic(&mut diagnostics, &line);
                emit_tool_diagnostic(&app, "yt-dlp", line.clone());
            }
        }
        Ok(diagnostics)
    })
}

fn is_certificate_error(error: &str) -> bool {
    let lower_error = error.to_ascii_lowercase();
    lower_error.contains("certificate_verify_failed")
        || lower_error.contains("certificate verify failed")
        || lower_error.contains("unable to get local issuer certificate")
        || lower_error.contains("ssl certificate")
}

fn download_video(
    app: &AppHandle,
    yt_dlp_path: &Path,
    ffmpeg_path: &Path,
    url: &Url,
) -> Result<(PathBuf, PathBuf), String> {
    let directory = create_download_dir()?;
    let normal_attempt = run_yt_dlp_attempt(app, yt_dlp_path, ffmpeg_path, &directory, url, &[]);
    let result = match normal_attempt {
        Ok(file_path) => Ok(file_path),
        Err(normal_error) => {
            if is_certificate_error(&normal_error) {
                emit_conversion_progress(
                    app,
                    ConversionProgress {
                        phase: "fallback".to_string(),
                        percent: None,
                        message:
                            "Certificate verification failed; retrying the download without certificate checks…"
                                .to_string(),
                        diagnostic: None,
                    },
                );
                run_yt_dlp_attempt(
                    app,
                    yt_dlp_path,
                    ffmpeg_path,
                    &directory,
                    url,
                    &["--no-check-certificates"],
                )
                .map_err(|fallback_error| {
                    format!(
                        "{normal_error}\nFallback without certificate checks also failed:\n{fallback_error}"
                    )
                })
            } else {
                Err(normal_error)
            }
        }
    };

    match result {
        Ok(file_path) => Ok((file_path, directory)),
        Err(error) => match remove_temp_dir(&directory) {
            Ok(()) => Err(error),
            Err(cleanup_error) => Err(format!("{error}\n{cleanup_error}")),
        },
    }
}

fn run_yt_dlp_attempt(
    app: &AppHandle,
    yt_dlp_path: &Path,
    ffmpeg_path: &Path,
    directory: &Path,
    url: &Url,
    extra_args: &[&str],
) -> Result<PathBuf, String> {
    (|| {
        let mut command = Command::new(yt_dlp_path);
        command
            .args([
                "--ignore-config",
                "--no-playlist",
                "--no-simulate",
                "--newline",
                "--progress-template",
                "download:__TEAMS_BG_PROGRESS__%(progress._percent)s|%(progress._speed_str)s|%(progress._eta_str)s",
                "--ffmpeg-location",
            ])
            .arg(ffmpeg_path);
        command.arg("--paths").arg(directory);
        if !extra_args.is_empty() {
            command.args(extra_args);
        }
        command
            .args([
                "-o",
                "%(title).180B [%(id)s].%(ext)s",
                "--print",
                "after_move:__TEAMS_BG_FILE__%(filepath)s",
            ])
            .arg(url.as_str())
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        hide_console_window(&mut command);
        let mut child = command
            .spawn()
            .map_err(|error| format!("Could not start the bundled yt-dlp executable: {error}"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or("Could not capture yt-dlp's output filename.")?;
        let stderr = child
            .stderr
            .take()
            .ok_or("Could not capture yt-dlp diagnostic output.")?;
        let output_reader = thread::spawn(move || {
            BufReader::new(stdout)
                .lines()
                .collect::<Result<Vec<_>, _>>()
                .map_err(|error| format!("Could not read yt-dlp's output filename: {error}"))
        });
        let diagnostics_reader = read_yt_dlp_diagnostics(app.clone(), stderr);
        let status = child
            .wait()
            .map_err(|error| format!("Could not wait for yt-dlp to finish: {error}"))?;
        let output_lines = output_reader
            .join()
            .map_err(|_| "The yt-dlp output reader stopped unexpectedly.".to_string())??;
        let diagnostics = diagnostics_reader
            .join()
            .map_err(|_| "The yt-dlp diagnostic reader stopped unexpectedly.".to_string())??;
        if !status.success() {
            return Err(format!(
                "yt-dlp failed (exit code {}).\n{}",
                status.code().unwrap_or(-1),
                format_diagnostics(&diagnostics)
            ));
        }
        let file_path = output_lines
            .iter()
            .find_map(|line| line.strip_prefix("__TEAMS_BG_FILE__"))
            .map(PathBuf::from)
            .ok_or("yt-dlp completed without reporting the downloaded video path.")?;
        if !file_path.is_file() {
            return Err(format!(
                "yt-dlp reported a downloaded file that does not exist: {}",
                file_path.display()
            ));
        }
        Ok(file_path)
    })()
}

fn convert_and_install_sync(
    app: &AppHandle,
    source_path: Option<String>,
    source_url: Option<String>,
    ffmpeg_path: &Path,
    yt_dlp_path: Option<&Path>,
    preset: ConversionPreset,
    target_filename: Option<String>,
) -> Result<InstallResult, String> {
    let (source, download_directory) = match (source_path, source_url) {
        (Some(source_path), None) => (PathBuf::from(source_path), None),
        (None, Some(source_url)) => {
            let url = validate_video_url(&source_url)?;
            let yt_dlp_path =
                yt_dlp_path.ok_or("The bundled yt-dlp files are missing. Reinstall the app.")?;
            let (source_path, directory) = download_video(app, yt_dlp_path, ffmpeg_path, &url)?;
            (source_path, Some(directory))
        }
        _ => return Err("Choose exactly one video file or video URL.".to_string()),
    };
    let result = convert_and_install_file_sync(
        app,
        &source,
        ffmpeg_path,
        preset,
        target_filename.as_deref(),
    );
    if let Some(directory) = download_directory {
        if let Err(cleanup_error) = remove_temp_dir(&directory) {
            return match result {
                Ok(_) => Err(cleanup_error),
                Err(error) => Err(format!("{error}\n{cleanup_error}")),
            };
        }
    }
    result
}

fn convert_and_install_file_sync(
    app: &AppHandle,
    source: &Path,
    ffmpeg_path: &Path,
    preset: ConversionPreset,
    target_filename: Option<&str>,
) -> Result<InstallResult, String> {
    let source_metadata = fs::metadata(&source)
        .map_err(|error| format!("Could not read the selected video: {error}"))?;
    if !source_metadata.is_file() {
        return Err("Select a video file, not a folder.".to_string());
    }
    let output_filename = target_filename
        .map(str::to_string)
        .unwrap_or(uploaded_output_filename(&source)?);

    let folder = background_folder()?;
    if !folder.is_dir() {
        return Err(format!(
            "The Teams background folder does not exist: {}",
            folder.display()
        ));
    }
    let target = folder.join(&output_filename);
    validate_install_target(&target)?;

    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("System clock is before the Unix epoch: {error}"))?
        .as_millis();
    let temp_path = folder.join(format!(
        ".teams-background-{}-{timestamp}.tmp.mp4",
        std::process::id()
    ));

    if let Err(error) = run_ffmpeg(app, ffmpeg_path, &source, &temp_path, preset) {
        return match remove_temp_file(&temp_path) {
            Ok(()) => Err(error),
            Err(cleanup_error) => Err(format!("{error}\n{cleanup_error}")),
        };
    }
    let output_metadata = fs::metadata(&temp_path)
        .map_err(|error| format!("FFmpeg reported success but no output was created: {error}"))?;
    if output_metadata.len() == 0 {
        remove_temp_file(&temp_path)?;
        return Err("FFmpeg produced an empty video file.".to_string());
    }
    emit_conversion_progress(
        app,
        ConversionProgress {
            phase: "saving".to_string(),
            percent: Some(100.0),
            message: "Saving the converted background to Teams…".to_string(),
            diagnostic: None,
        },
    );

    install_staged_video(&folder, &output_filename, &temp_path, timestamp)
}

fn copy_and_install_file_sync(
    source: &Path,
    folder: &Path,
    target_filename: Option<&str>,
) -> Result<InstallResult, String> {
    if !source
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("mp4"))
    {
        return Err("Copy without conversion is only available for MP4 files.".to_string());
    }
    let source_metadata = fs::metadata(source)
        .map_err(|error| format!("Could not read the selected video: {error}"))?;
    if !source_metadata.is_file() {
        return Err("Select a video file, not a folder.".to_string());
    }
    if source_metadata.len() == 0 {
        return Err("The selected MP4 is empty.".to_string());
    }
    if !folder.is_dir() {
        return Err(format!(
            "The Teams background folder does not exist: {}",
            folder.display()
        ));
    }
    let output_filename = target_filename
        .map(str::to_string)
        .unwrap_or(uploaded_output_filename(source)?);
    let target = folder.join(&output_filename);
    validate_install_target(&target)?;
    let source_path = fs::canonicalize(source)
        .map_err(|error| format!("Could not resolve the selected video path: {error}"))?;
    if target.exists() {
        let target_path = fs::canonicalize(&target)
            .map_err(|error| format!("Could not resolve the Teams output path: {error}"))?;
        if source_path == target_path {
            return Err("This MP4 is already in the Teams background folder.".to_string());
        }
    }

    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("System clock is before the Unix epoch: {error}"))?
        .as_millis();
    let temp_path = folder.join(format!(
        ".teams-background-copy-{}-{timestamp}.tmp.mp4",
        std::process::id()
    ));
    if let Err(error) = fs::copy(source, &temp_path) {
        let cleanup_note = remove_temp_file(&temp_path)
            .err()
            .map(|message| format!(" {message}"))
            .unwrap_or_default();
        return Err(format!(
            "Could not copy the selected MP4: {error}.{cleanup_note}"
        ));
    }

    match install_staged_video(&folder, &output_filename, &temp_path, timestamp) {
        Ok(result) => Ok(result),
        Err(error) => {
            let cleanup_note = remove_temp_file(&temp_path)
                .err()
                .map(|message| format!(" {message}"))
                .unwrap_or_default();
            Err(format!("{error}{cleanup_note}"))
        }
    }
}

fn parse_copy_compatible_stream(output: &str) -> Result<(), String> {
    let input_format = output
        .lines()
        .find_map(|line| line.strip_prefix("Input #0, "))
        .and_then(|line| line.split(',').next())
        .unwrap_or_default();
    if input_format != "mov" {
        return Err("The file is not recognized as an MP4-family video.".to_string());
    }

    let video_stream = output
        .lines()
        .find(|line| line.contains(": Video:"))
        .and_then(|line| line.split_once(": Video:").map(|(_, details)| details))
        .ok_or("The MP4 does not contain a video stream.")?;
    let mut fields = video_stream.splitn(2, ',');
    let codec = fields
        .next()
        .unwrap_or_default()
        .split_whitespace()
        .next()
        .unwrap_or_default();
    if !codec.eq_ignore_ascii_case("h264") {
        return Err(format!(
            "The video codec is {codec}; copy-only install requires H.264."
        ));
    }

    let pixel_format = fields
        .next()
        .unwrap_or_default()
        .trim()
        .split(|character: char| character == '(' || character.is_whitespace())
        .next()
        .unwrap_or_default();
    if pixel_format != "yuv420p" {
        return Err(format!(
            "The pixel format is {pixel_format}; copy-only install requires 8-bit yuv420p."
        ));
    }
    if !video_stream.contains("640x360") {
        return Err("The video resolution is not 640x360; use Convert & install.".to_string());
    }
    if !video_stream.contains("30 fps") && !video_stream.contains("30 tbr") {
        return Err("The video frame rate is not 30 fps; use Convert & install.".to_string());
    }

    Ok(())
}

fn inspect_copy_compatibility(
    ffmpeg_path: &Path,
    source: &Path,
) -> Result<CopyCompatibility, String> {
    if !source
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("mp4"))
    {
        return Ok(CopyCompatibility {
            compatible: false,
            message: "Copy-only install is available for MP4 files.".to_string(),
        });
    }
    let metadata = fs::metadata(source)
        .map_err(|error| format!("Could not read the selected video: {error}"))?;
    if !metadata.is_file() {
        return Err("Select a video file, not a folder.".to_string());
    }
    if metadata.len() == 0 {
        return Ok(CopyCompatibility {
            compatible: false,
            message: "The selected MP4 is empty.".to_string(),
        });
    }

    let output = Command::new(ffmpeg_path)
        .arg("-hide_banner")
        .arg("-i")
        .arg(source)
        .args(["-map", "0:v:0", "-frames:v", "1", "-f", "null", "NUL"])
        .output()
        .map_err(|error| format!("Could not check the MP4 with FFmpeg: {error}"))?;
    let diagnostics = String::from_utf8_lossy(&output.stderr);
    if let Err(message) = parse_copy_compatible_stream(&diagnostics) {
        return Ok(CopyCompatibility {
            compatible: false,
            message,
        });
    }
    if !output.status.success() {
        return Ok(CopyCompatibility {
            compatible: false,
            message: "FFmpeg could not decode the first video frame; use Convert & install."
                .to_string(),
        });
    }

    Ok(CopyCompatibility {
        compatible: true,
        message:
            "H.264 / yuv420p MP4 at 640×360, 30 fps; the first frame decoded. Audio is allowed."
                .to_string(),
    })
}

#[tauri::command]
async fn convert_and_install(
    app: AppHandle,
    source_path: Option<String>,
    source_url: Option<String>,
    preset: ConversionPreset,
    target_filename: Option<String>,
) -> Result<InstallResult, String> {
    let ffmpeg_path = bundled_ffmpeg_path(&app)?
        .ok_or("The bundled FFmpeg files are missing. Reinstall the application.")?;
    let yt_dlp_path = if source_url.is_some() {
        Some(
            bundled_yt_dlp_path(&app)?
                .ok_or("The bundled yt-dlp files are missing. Reinstall the application.")?,
        )
    } else {
        None
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        convert_and_install_sync(
            &app,
            source_path,
            source_url,
            &ffmpeg_path,
            yt_dlp_path.as_deref(),
            preset,
            target_filename,
        )
    })
    .await
    .map_err(|error| format!("The conversion task failed: {error}"))??;
    Ok(result)
}

#[tauri::command]
async fn check_copy_compatibility(
    app: AppHandle,
    source_path: String,
) -> Result<CopyCompatibility, String> {
    let ffmpeg_path = bundled_ffmpeg_path(&app)?
        .ok_or("The bundled FFmpeg files are missing. Reinstall the application.")?;
    tauri::async_runtime::spawn_blocking(move || {
        inspect_copy_compatibility(&ffmpeg_path, Path::new(&source_path))
    })
    .await
    .map_err(|error| format!("The MP4 compatibility check failed: {error}"))?
}

#[tauri::command]
async fn copy_and_install(
    app: AppHandle,
    source_path: String,
    target_filename: Option<String>,
) -> Result<InstallResult, String> {
    let ffmpeg_path = bundled_ffmpeg_path(&app)?
        .ok_or("The bundled FFmpeg files are missing. Reinstall the application.")?;
    let folder = background_folder()?;
    let result = tauri::async_runtime::spawn_blocking(move || {
        let compatibility = inspect_copy_compatibility(&ffmpeg_path, Path::new(&source_path))?;
        if !compatibility.compatible {
            return Err(compatibility.message);
        }
        copy_and_install_file_sync(Path::new(&source_path), &folder, target_filename.as_deref())
    })
    .await
    .map_err(|error| format!("The copy task failed: {error}"))??;
    Ok(result)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(virtual_camera::VirtualCameraState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_app_status,
            get_local_mp4_tiles,
            check_for_update,
            convert_and_install,
            check_copy_compatibility,
            copy_and_install,
            virtual_camera::start_virtual_camera,
            virtual_camera::stop_virtual_camera,
            virtual_camera::publish_virtual_camera_frame
        ])
        .run(tauri::generate_context!())
        .expect("error while running Teams Backgrounds");
}

#[cfg(test)]
mod tests {
    use super::{
        ConversionPreset, H264_ENCODER_FALLBACK_ORDER, append_diagnostic, conversion_settings,
        copy_and_install_file_sync, ffmpeg_progress_percent, is_certificate_error,
        parse_copy_compatible_stream, parse_timestamp_ms, parse_yt_dlp_progress,
        unique_backup_path, uploaded_output_filename, validate_video_url, version_is_newer,
    };
    use std::{
        fs,
        path::{Path, PathBuf},
        time::{SystemTime, UNIX_EPOCH},
    };

    fn test_directory(label: &str) -> PathBuf {
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "teams-backgrounds-{label}-{}-{timestamp}",
            std::process::id()
        ));
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn output_name_uses_uploaded_stem_and_mp4_extension() {
        let output = uploaded_output_filename(Path::new(r"C:\videos\My scene.mov")).unwrap();
        assert_eq!(output, "My scene.mp4");
    }

    #[test]
    fn update_version_comparison_detects_new_release() {
        assert!(version_is_newer("0.2.0", "v0.3.0"));
        assert!(!version_is_newer("0.3.0", "v0.2.0"));
        assert!(!version_is_newer("0.2.0", "0.2.0"));
    }

    #[test]
    fn h264_encoder_fallback_includes_hardware_and_software() {
        assert_eq!(
            H264_ENCODER_FALLBACK_ORDER,
            &["h264_nvenc", "h264_qsv", "h264_mf", "libopenh264"]
        );
    }

    #[test]
    fn certificate_error_is_detected_for_yt_dlp_fallback() {
        assert!(is_certificate_error(
            "SSL: CERTIFICATE_VERIFY_FAILED unable to get local issuer certificate"
        ));
        assert!(is_certificate_error(
            "certificate verify failed: unable to get local issuer certificate"
        ));
        assert!(!is_certificate_error("Video unavailable"));
    }

    #[test]
    fn backup_path_preserves_mp4_extension() {
        let backup = unique_backup_path(Path::new("Teams"), "preset.mp4", 123);
        assert_eq!(backup.file_name().unwrap(), "preset.123.backup.mp4");
    }

    #[test]
    fn copy_install_preserves_mp4_bytes_and_backs_up_replaced_file() {
        let root = test_directory("copy");
        let source = root.join("source");
        let folder = root.join("Teams");
        fs::create_dir_all(&source).unwrap();
        fs::create_dir_all(&folder).unwrap();
        let source_file = source.join("scene.MP4");
        let target_file = folder.join("scene.mp4");
        fs::write(&source_file, b"source-mp4-bytes").unwrap();
        fs::write(&target_file, b"preset-video-bytes").unwrap();

        let result = copy_and_install_file_sync(&source_file, &folder, None).unwrap();

        assert_eq!(fs::read(&target_file).unwrap(), b"source-mp4-bytes");
        let backup_path = result.backup_path.unwrap();
        assert_eq!(fs::read(&backup_path).unwrap(), b"preset-video-bytes");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn copy_install_rejects_non_mp4_files_without_changing_destination() {
        let root = test_directory("copy-reject");
        let source = root.join("scene.mov");
        let folder = root.join("Teams");
        fs::create_dir_all(&folder).unwrap();
        fs::write(&source, b"video-bytes").unwrap();

        let error = match copy_and_install_file_sync(&source, &folder, None) {
            Err(error) => error,
            Ok(_) => panic!("a MOV file must not be copied without conversion"),
        };

        assert!(error.contains("only available for MP4"));
        assert!(!folder.join("scene.mp4").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn copy_compatibility_accepts_mp4_family_h264_yuv420p() {
        let output = "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'scene.mp4':\n  Stream #0:0: Video: h264 (High), yuv420p(tv, progressive), 640x360, 30 fps";
        assert!(parse_copy_compatible_stream(output).is_ok());
    }

    #[test]
    fn copy_compatibility_rejects_non_h264_and_high_bit_depth_video() {
        let hevc = "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'scene.mp4':\n  Stream #0:0: Video: hevc, yuv420p(tv), 640x360, 30 fps";
        let ten_bit = "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'scene.mp4':\n  Stream #0:0: Video: h264, yuv420p10le(tv), 640x360, 30 fps";

        assert!(
            parse_copy_compatible_stream(hevc)
                .unwrap_err()
                .contains("H.264")
        );
        assert!(
            parse_copy_compatible_stream(ten_bit)
                .unwrap_err()
                .contains("8-bit yuv420p")
        );
    }

    #[test]
    fn copy_compatibility_rejects_non_mp4_containers_and_missing_video() {
        let webm = "Input #0, matroska,webm, from 'scene.mp4':\n  Stream #0:0: Video: h264, yuv420p, 640x360, 30 fps";

        assert!(
            parse_copy_compatible_stream(webm)
                .unwrap_err()
                .contains("MP4-family")
        );
    }

    #[test]
    fn copy_compatibility_allows_audio_in_valid_mp4() {
        let with_audio = "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'scene.mp4':\n  Stream #0:0: Video: h264 (High), yuv420p(tv, progressive), 640x360, 30 fps\n  Stream #0:1: Audio: aac, 48000 Hz";
        assert!(parse_copy_compatible_stream(with_audio).is_ok());
    }

    #[test]
    fn parses_ffmpeg_timestamps_and_rejects_invalid_values() {
        assert_eq!(parse_timestamp_ms("00:01:02.500"), Some(62_500));
        assert_eq!(parse_timestamp_ms("N/A"), None);
        assert_eq!(parse_timestamp_ms("00:60:00.000"), None);
    }

    #[test]
    fn progress_percent_is_clamped_to_the_media_duration() {
        assert_eq!(ffmpeg_progress_percent(5_000, 10_000), 50.0);
        assert_eq!(ffmpeg_progress_percent(12_000, 10_000), 100.0);
    }

    #[test]
    fn validates_http_video_urls_and_rejects_other_schemes_or_credentials() {
        assert!(validate_video_url("https://example.com/video").is_ok());
        assert!(validate_video_url("file:///video.mp4").is_err());
        assert!(validate_video_url("https://user:pass@example.com/video").is_err());
    }

    #[test]
    fn parses_yt_dlp_progress_and_ignores_invalid_values() {
        let progress = parse_yt_dlp_progress("__TEAMS_BG_PROGRESS__42.5|3.2MiB/s|00:12").unwrap();
        assert_eq!(progress.0, 42.5);
        assert!(progress.1.contains("3.2MiB/s"));
        assert!(parse_yt_dlp_progress("__TEAMS_BG_PROGRESS__NA|NA|NA").is_none());
    }

    #[test]
    fn diagnostics_keep_the_latest_lines_for_the_error_report() {
        let mut diagnostics = Vec::new();
        for index in 0..17 {
            append_diagnostic(&mut diagnostics, &format!("line {index}"));
        }
        assert_eq!(diagnostics.len(), 16);
        assert_eq!(diagnostics.first().unwrap(), "line 1");
        assert_eq!(diagnostics.last().unwrap(), "line 16");
    }

    #[test]
    fn conversion_presets_select_the_documented_encoding_targets() {
        let fast = conversion_settings(ConversionPreset::Fast);
        assert!(fast.video_filter.contains("640:360"));
        assert!(fast.video_filter.contains("fps=30"));
        assert_eq!(fast.video_bitrate, "4M");

        let balanced = conversion_settings(ConversionPreset::Balanced);
        assert!(balanced.video_filter.contains("fps=30"));
        assert!(balanced.video_filter.contains("pad=640:360"));
        assert_eq!(balanced.video_bitrate, "8M");

        let quality = conversion_settings(ConversionPreset::Quality);
        assert_eq!(quality.video_filter, balanced.video_filter);
        assert_eq!(quality.video_bitrate, "12M");
    }
}
