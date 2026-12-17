use tauri::{AppHandle, State};

const FRAME_WIDTH: u32 = 640;
const FRAME_HEIGHT: u32 = 360;
const FRAME_BYTES: usize = FRAME_WIDTH as usize * FRAME_HEIGHT as usize * 4;
const MAX_JPEG_BYTES: usize = 1_000_000;

#[cfg(windows)]
mod platform {
    use super::*;
    use std::{
        ffi::OsStr,
        io::{BufRead, BufReader},
        os::windows::{ffi::OsStrExt, process::CommandExt},
        path::PathBuf,
        process::{Child, Command, Stdio},
        ptr::{self, NonNull},
        sync::{
            Arc, Mutex,
            atomic::{AtomicI32, Ordering},
        },
        thread,
        time::{Duration, Instant},
    };
    use tauri::Manager;
    use windows_sys::Win32::{
        Foundation::{CloseHandle, HANDLE},
        System::{
            Memory::{
                FILE_MAP_WRITE, MEMORY_MAPPED_VIEW_ADDRESS, MapViewOfFile, OpenFileMappingW,
                UnmapViewOfFile,
            },
            Threading::{EVENT_MODIFY_STATE, OpenEventW, SetEvent},
        },
    };

    const FRAME_MAPPING_NAME: &str = "Global\\TeamsBackgroundsFrameV1";
    const STOP_EVENT_NAME: &str = "Local\\TeamsBackgroundsVirtualCameraStop";
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    #[repr(C)]
    struct SharedFrame {
        sequence: i32,
        pixels: [u8; FRAME_BYTES],
    }

    struct FrameMapping {
        handle: HANDLE,
        frame: NonNull<SharedFrame>,
    }

    unsafe impl Send for FrameMapping {}

    impl FrameMapping {
        fn open() -> Result<Self, String> {
            let name = wide(FRAME_MAPPING_NAME);
            let handle = unsafe { OpenFileMappingW(FILE_MAP_WRITE, 0, name.as_ptr()) };
            if handle.is_null() {
                return Err(std::io::Error::last_os_error().to_string());
            }

            let view = unsafe {
                MapViewOfFile(
                    handle,
                    FILE_MAP_WRITE,
                    0,
                    0,
                    std::mem::size_of::<SharedFrame>(),
                )
            };
            let Some(frame) = NonNull::new(view.Value.cast::<SharedFrame>()) else {
                let error = std::io::Error::last_os_error();
                unsafe { CloseHandle(handle) };
                return Err(error.to_string());
            };

            Ok(Self { handle, frame })
        }

        fn publish(&mut self, pixels: &[u8]) -> Result<(), String> {
            if pixels.len() != FRAME_BYTES {
                return Err("The processed camera frame has an invalid size.".to_string());
            }

            unsafe {
                let sequence = &*ptr::addr_of!((*self.frame.as_ptr()).sequence).cast::<AtomicI32>();
                let odd_sequence = sequence.fetch_add(1, Ordering::SeqCst).wrapping_add(1);
                if odd_sequence & 1 == 0 {
                    sequence.fetch_add(1, Ordering::SeqCst);
                    return Err("The camera frame channel is in an invalid state.".to_string());
                }

                ptr::copy_nonoverlapping(
                    pixels.as_ptr(),
                    (*self.frame.as_ptr()).pixels.as_mut_ptr(),
                    FRAME_BYTES,
                );
                let even_sequence = sequence.fetch_add(1, Ordering::SeqCst).wrapping_add(1);
                if even_sequence & 1 != 0 {
                    return Err(
                        "The camera frame channel could not publish a complete frame.".to_string(),
                    );
                }
            }

            Ok(())
        }
    }

    impl Drop for FrameMapping {
        fn drop(&mut self) {
            unsafe {
                UnmapViewOfFile(MEMORY_MAPPED_VIEW_ADDRESS {
                    Value: self.frame.as_ptr().cast(),
                });
                CloseHandle(self.handle);
            }
        }
    }

    #[derive(Default)]
    struct Runtime {
        child: Option<Child>,
        frame_mapping: Option<FrameMapping>,
    }

    impl Runtime {
        fn start(&mut self, app: &AppHandle) -> Result<(), String> {
            if let Some(child) = self.child.as_mut() {
                if child
                    .try_wait()
                    .map_err(|error| format!("Could not check the virtual-camera host: {error}"))?
                    .is_none()
                {
                    return Ok(());
                }
                self.child = None;
                self.frame_mapping = None;
                return Err(
                    "The virtual-camera host exited unexpectedly. Restart the camera.".into(),
                );
            }

            let (dll_path, host_path) = component_paths(app)?;
            if !dll_path.is_file() || !host_path.is_file() {
                return Err(
                    "The native virtual-camera components are missing. Rebuild or reinstall the application."
                        .into(),
                );
            }

            let mut command = Command::new(&host_path);
            command
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW);
            let mut child = command
                .spawn()
                .map_err(|error| format!("Could not start the virtual-camera host: {error}"))?;

            let mut stdout = BufReader::new(
                child
                    .stdout
                    .take()
                    .ok_or("The virtual-camera host did not provide startup output.")?,
            );
            let mut diagnostics = String::new();
            let mut ready = false;
            loop {
                let mut line = String::new();
                let bytes_read = stdout.read_line(&mut line).map_err(|error| {
                    format!("Could not read virtual-camera startup output: {error}")
                })?;
                if bytes_read == 0 {
                    break;
                }
                if line.trim() == "VCAM_READY" {
                    ready = true;
                    break;
                }
                diagnostics.push_str(&line);
            }

            if !ready {
                let status = child.wait().ok();
                return Err(format!(
                    "The virtual camera could not start{}{}",
                    status
                        .map(|status| format!(" (host exit: {status})"))
                        .unwrap_or_default(),
                    if diagnostics.trim().is_empty() {
                        ".".to_string()
                    } else {
                        format!(": {}", diagnostics.trim())
                    }
                ));
            }

            let mut frame_mapping = None;
            let mut last_mapping_error = String::new();
            for _ in 0..50 {
                match FrameMapping::open() {
                    Ok(mapping) => {
                        frame_mapping = Some(mapping);
                        break;
                    }
                    Err(error) => {
                        last_mapping_error = error;
                        thread::sleep(Duration::from_millis(100));
                    }
                }
            }

            let Some(frame_mapping) = frame_mapping else {
                stop_child(&mut child)?;
                return Err(format!(
                    "The virtual camera started, but its frame channel could not be opened: {last_mapping_error}"
                ));
            };

            self.child = Some(child);
            self.frame_mapping = Some(frame_mapping);
            Ok(())
        }

        fn stop(&mut self) -> Result<(), String> {
            let Some(mut child) = self.child.take() else {
                self.frame_mapping = None;
                return Ok(());
            };
            let result = stop_child(&mut child);
            self.frame_mapping = None;
            result
        }

        fn publish(&mut self, pixels: &[u8]) -> Result<(), String> {
            let mapping = self
                .frame_mapping
                .as_mut()
                .ok_or("Start the virtual camera before publishing frames.")?;
            mapping.publish(pixels)
        }
    }

    impl Drop for Runtime {
        fn drop(&mut self) {
            if let Err(error) = self.stop() {
                eprintln!("Could not stop the virtual camera during application shutdown: {error}");
            }
        }
    }

    #[derive(Clone, Default)]
    pub struct VirtualCameraState {
        runtime: Arc<Mutex<Runtime>>,
    }

    impl VirtualCameraState {
        pub fn start(&self, app: &AppHandle) -> Result<(), String> {
            self.runtime
                .lock()
                .map_err(|_| "Virtual-camera state is unavailable.".to_string())?
                .start(app)
        }

        pub fn stop(&self) -> Result<(), String> {
            self.runtime
                .lock()
                .map_err(|_| "Virtual-camera state is unavailable.".to_string())?
                .stop()
        }

        pub fn publish(&self, pixels: &[u8]) -> Result<(), String> {
            self.runtime
                .lock()
                .map_err(|_| "Virtual-camera state is unavailable.".to_string())?
                .publish(pixels)
        }
    }

    pub fn component_paths(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
        let bundled_dir = app
            .path()
            .resource_dir()
            .map_err(|error| format!("Could not locate application resources: {error}"))?
            .join("virtual-camera");
        let bundled_dll = bundled_dir.join("teams_backgrounds_vcam.dll");
        let bundled_host = bundled_dir.join("teams_backgrounds_vcam_host.exe");
        if bundled_dll.is_file() && bundled_host.is_file() {
            return Ok((bundled_dll, bundled_host));
        }

        #[cfg(debug_assertions)]
        {
            let development_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("virtual-camera")
                .join("bin");
            let development_dll = development_dir.join("teams_backgrounds_vcam.dll");
            let development_host = development_dir.join("teams_backgrounds_vcam_host.exe");
            if development_dll.is_file() && development_host.is_file() {
                return Ok((development_dll, development_host));
            }
        }

        Ok((bundled_dll, bundled_host))
    }

    fn stop_child(child: &mut Child) -> Result<(), String> {
        let name = wide(STOP_EVENT_NAME);
        let event = unsafe { OpenEventW(EVENT_MODIFY_STATE, 0, name.as_ptr()) };
        if event.is_null() {
            if child.try_wait().ok().flatten().is_some() {
                return Ok(());
            }
            let error = std::io::Error::last_os_error();
            child.kill().map_err(|kill_error| {
                format!("Could not signal or stop the virtual-camera host: {error}; {kill_error}")
            })?;
            child.wait().map_err(|wait_error| {
                format!("Could not wait for the virtual-camera host: {wait_error}")
            })?;
            return Err(format!(
                "Could not signal the virtual-camera host to stop: {error}"
            ));
        }

        let signalled = unsafe { SetEvent(event) } != 0;
        let signal_error = (!signalled).then(std::io::Error::last_os_error);
        unsafe { CloseHandle(event) };

        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            if child
                .try_wait()
                .map_err(|error| format!("Could not check virtual-camera shutdown: {error}"))?
                .is_some()
            {
                return signal_error
                    .map(|error| {
                        Err(format!(
                            "Could not signal the virtual camera to stop: {error}"
                        ))
                    })
                    .unwrap_or(Ok(()));
            }
            if Instant::now() >= deadline {
                child.kill().map_err(|error| {
                    format!("Could not terminate the virtual-camera host: {error}")
                })?;
                child.wait().map_err(|error| {
                    format!("Could not wait for the virtual-camera host: {error}")
                })?;
                return Err(
                    "The virtual-camera host did not stop in time and was terminated.".into(),
                );
            }
            thread::sleep(Duration::from_millis(50));
        }
    }

    fn wide(value: &str) -> Vec<u16> {
        OsStr::new(value).encode_wide().chain(Some(0)).collect()
    }

    pub fn decode_frame(jpeg_base64: &str) -> Result<Vec<u8>, String> {
        use base64::{Engine as _, engine::general_purpose::STANDARD};
        use image::{ImageFormat, Rgba, RgbaImage, imageops::FilterType};

        if jpeg_base64.len() > MAX_JPEG_BYTES * 2 {
            return Err("The camera frame is larger than the allowed limit.".into());
        }
        let bytes = STANDARD
            .decode(jpeg_base64)
            .map_err(|error| format!("The camera frame was not valid base64: {error}"))?;
        if bytes.len() > MAX_JPEG_BYTES {
            return Err("The camera frame is larger than the allowed limit.".into());
        }
        let image = image::load_from_memory_with_format(&bytes, ImageFormat::Jpeg)
            .map_err(|error| format!("The camera frame could not be decoded: {error}"))?;
        if image.width() > 4096 || image.height() > 4096 {
            return Err("The camera frame dimensions exceed the supported limit.".into());
        }

        let fitted = image
            .resize(FRAME_WIDTH, FRAME_HEIGHT, FilterType::Triangle)
            .to_rgba8();
        let mut canvas = RgbaImage::from_pixel(FRAME_WIDTH, FRAME_HEIGHT, Rgba([0, 0, 0, 255]));
        let left = i64::from((FRAME_WIDTH - fitted.width()) / 2);
        let top = i64::from((FRAME_HEIGHT - fitted.height()) / 2);
        image::imageops::overlay(&mut canvas, &fitted, left, top);

        let mut bgra = Vec::with_capacity(FRAME_BYTES);
        for pixel in canvas.pixels() {
            bgra.extend_from_slice(&[pixel[2], pixel[1], pixel[0], 255]);
        }
        Ok(bgra)
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use base64::{Engine as _, engine::general_purpose::STANDARD};
        use image::{DynamicImage, Rgb, RgbImage, codecs::jpeg::JpegEncoder};

        #[test]
        fn decoded_frame_is_letterboxed_bgra_at_camera_dimensions() {
            let source = RgbImage::from_pixel(4, 3, Rgb([255, 0, 0]));
            let mut jpeg = Vec::new();
            JpegEncoder::new(&mut jpeg)
                .encode_image(&DynamicImage::ImageRgb8(source))
                .unwrap();

            let frame = decode_frame(&STANDARD.encode(jpeg)).unwrap();
            assert_eq!(frame.len(), FRAME_BYTES);

            let center =
                (FRAME_HEIGHT as usize / 2 * FRAME_WIDTH as usize + FRAME_WIDTH as usize / 2) * 4;
            assert!(frame[center] < 10);
            assert!(frame[center + 1] < 10);
            assert!(frame[center + 2] > 245);
            assert_eq!(frame[center + 3], 255);

            let left_edge = (FRAME_HEIGHT as usize / 2 * FRAME_WIDTH as usize) * 4;
            assert_eq!(&frame[left_edge..left_edge + 4], &[0, 0, 0, 255]);
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;

    #[derive(Clone, Default)]
    pub struct VirtualCameraState;

    impl VirtualCameraState {
        pub fn start(&self, _app: &AppHandle) -> Result<(), String> {
            Err("The virtual camera is only available on Windows.".into())
        }

        pub fn stop(&self) -> Result<(), String> {
            Err("The virtual camera is only available on Windows.".into())
        }

        pub fn publish(&self, _pixels: &[u8]) -> Result<(), String> {
            Err("The virtual camera is only available on Windows.".into())
        }
    }
}

pub use platform::VirtualCameraState;

#[tauri::command]
pub async fn start_virtual_camera(
    app: AppHandle,
    state: State<'_, VirtualCameraState>,
) -> Result<(), String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.start(&app))
        .await
        .map_err(|error| format!("The virtual-camera start task failed: {error}"))?
}

#[tauri::command]
pub async fn stop_virtual_camera(state: State<'_, VirtualCameraState>) -> Result<(), String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.stop())
        .await
        .map_err(|error| format!("The virtual-camera stop task failed: {error}"))?
}

#[tauri::command]
pub async fn publish_virtual_camera_frame(
    state: State<'_, VirtualCameraState>,
    jpeg_base64: String,
) -> Result<(), String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(windows)]
        let pixels = platform::decode_frame(&jpeg_base64)?;
        #[cfg(not(windows))]
        let pixels = {
            let _ = jpeg_base64;
            return Err("The virtual camera is only available on Windows.".into());
        };
        state.publish(&pixels)
    })
    .await
    .map_err(|error| format!("The virtual-camera frame task failed: {error}"))?
}
