//! Same-session authenticated Windows named-pipe JSON-RPC API for local automation agents.
//!
//! Security boundaries:
//! - Transport is a local Windows named pipe (`reject_remote_clients(true)`) scoped to the
//!   current Windows logon session ID and a 256-bit secret token stored in `<data_dir>/.automation-token`.
//! - No TCP/HTTP listener is opened, no elevated privileges are required, and no extra daemon runs.
//! - Only explicitly allowlisted methods are exposed: no shell execution, no driver/HidHide
//!   install/uninstall/repair, no cloud sharing, and no arbitrary filesystem paths.
#![deny(warnings)]
use crate::{distribution::Layout, game_library, text, AppState};
use motion_core::{
    engine::Engine,
    jsm_import::{self, JsmFile},
    profile::{Profile, BUTTONS},
    protocol::Command,
    sdl::InputOrigin,
    storage::{atomic_write, parse_profile, read_small, ProfileEntry, Store},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWriteExt},
    net::windows::named_pipe::ServerOptions,
    sync::oneshot,
    task::JoinSet,
    time::timeout,
};
use windows_sys::Win32::System::RemoteDesktop::ProcessIdToSessionId;

const PROTOCOL_VERSION: u32 = 1;
const TOKEN_FILE: &str = ".automation-token";
const MAX_MESSAGE_BYTES: usize = 1024 * 1024;
const MAX_CONCURRENT_CLIENTS: usize = 16;
const IO_TIMEOUT: Duration = Duration::from_secs(10);
const DRAIN_TIMEOUT: Duration = Duration::from_secs(2);
const MAX_FILTER_LIBRARY_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RpcRequest {
    protocol_version: u32,
    id: String,
    method: String,
    #[serde(default)]
    params: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
struct RpcError {
    code: String,
    message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RpcResponse {
    protocol_version: u32,
    id: String,
    ok: bool,
    result: Option<Value>,
    error: Option<RpcError>,
}

impl RpcResponse {
    fn ok(id: String, result: Value) -> Self {
        Self {
            protocol_version: PROTOCOL_VERSION,
            id,
            ok: true,
            result: Some(result),
            error: None,
        }
    }

    fn err(id: String, code: &str, message: impl Into<String>) -> Self {
        Self {
            protocol_version: PROTOCOL_VERSION,
            id,
            ok: false,
            result: None,
            error: Some(RpcError {
                code: code.into(),
                message: message.into(),
            }),
        }
    }
}

#[derive(Debug)]
struct ApiError {
    code: &'static str,
    message: String,
}

impl ApiError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

type ApiResult = Result<Value, ApiError>;

fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn is_valid_token(token: &str) -> bool {
    token.len() == 64 && token.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn generate_token() -> String {
    let mut hasher = Sha256::new();
    for _ in 0..4 {
        hasher.update(uuid::Uuid::new_v4().as_bytes());
    }
    format!("{:x}", hasher.finalize())
}

fn is_reparse_or_symlink(path: &Path) -> io::Result<bool> {
    let meta = fs::symlink_metadata(path)?;
    if meta.file_type().is_symlink() {
        return Ok(true);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x0400 != 0 {
            return Ok(true);
        }
    }
    Ok(false)
}

fn ensure_token(root: &Path) -> io::Result<String> {
    fs::create_dir_all(root)?;
    let path = root.join(TOKEN_FILE);
    if path.symlink_metadata().is_ok() {
        if is_reparse_or_symlink(&path)? {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "Refusing to use symlinked automation token file",
            ));
        }
        let mut raw = String::new();
        if fs::File::open(&path)
            .and_then(|f| f.take(128).read_to_string(&mut raw))
            .is_ok()
        {
            let trimmed = raw.trim();
            if is_valid_token(trimmed) {
                return Ok(trimmed.to_owned());
            }
        }
    }
    let token = generate_token();
    atomic_write(&path, format!("{token}\n").as_bytes()).map_err(io::Error::other)?;
    Ok(token)
}

fn current_session_id() -> io::Result<u32> {
    let mut session = 0u32;
    if unsafe { ProcessIdToSessionId(std::process::id(), &mut session) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(session)
}

fn pipe_name_for(token: &str, session_id: u32) -> io::Result<String> {
    if !is_valid_token(token) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid automation token format",
        ));
    }
    Ok(format!(
        r"\\.\pipe\MotionStudio.Automation.v1.{token}.{session_id}"
    ))
}

fn valid_request_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| (0x21..=0x7e).contains(&b))
}

fn parse_request_bytes(bytes: &[u8]) -> Result<RpcRequest, RpcResponse> {
    let raw: Value = serde_json::from_slice(bytes)
        .map_err(|e| RpcResponse::err(String::new(), "INVALID_JSON", format!("Invalid JSON: {e}")))?;
    let fallback_id = raw
        .get("id")
        .and_then(Value::as_str)
        .filter(|s| valid_request_id(s))
        .unwrap_or_default()
        .to_owned();
    let req: RpcRequest = serde_json::from_value(raw).map_err(|e| {
        RpcResponse::err(
            fallback_id.clone(),
            "INVALID_REQUEST",
            format!("Invalid request envelope: {e}"),
        )
    })?;
    if !valid_request_id(&req.id) {
        return Err(RpcResponse::err(
            String::new(),
            "INVALID_REQUEST",
            "Request id must be 1..=128 printable non-whitespace ASCII characters",
        ));
    }
    if req.protocol_version != PROTOCOL_VERSION {
        return Err(RpcResponse::err(
            req.id,
            "UNSUPPORTED_PROTOCOL",
            format!(
                "Unsupported protocolVersion {}; expected {PROTOCOL_VERSION}",
                req.protocol_version
            ),
        ));
    }
    if req.method.trim().is_empty() || req.method.len() > 80 {
        return Err(RpcResponse::err(
            req.id,
            "INVALID_REQUEST",
            "Method name is missing or invalid",
        ));
    }
    if req
        .params
        .as_ref()
        .is_some_and(|params| !params.is_null() && !params.is_object())
    {
        return Err(RpcResponse::err(
            req.id,
            "INVALID_PARAMS",
            "Request params must be a JSON object",
        ));
    }
    Ok(req)
}

fn params_value(req: &RpcRequest) -> Value {
    match &req.params {
        Some(Value::Object(map)) => Value::Object(map.clone()),
        _ => Value::Object(Map::new()),
    }
}

fn parse_params<T: for<'de> Deserialize<'de>>(req: &RpcRequest) -> Result<T, ApiError> {
    serde_json::from_value(params_value(req))
        .map_err(|e| ApiError::new("INVALID_PARAMS", format!("Invalid parameters: {e}")))
}

fn require_empty_params(req: &RpcRequest) -> Result<(), ApiError> {
    if req
        .params
        .as_ref()
        .and_then(Value::as_object)
        .is_some_and(|map| !map.is_empty())
    {
        return Err(ApiError::new(
            "INVALID_PARAMS",
            format!("Method '{}' does not accept parameters", req.method),
        ));
    }
    Ok(())
}

async fn read_bounded_line<R: AsyncRead + Unpin>(
    reader: &mut R,
    limit: usize,
) -> io::Result<Option<Vec<u8>>> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        let n = reader.read(&mut chunk).await?;
        if n == 0 {
            if buf.last() == Some(&b'\r') {
                buf.pop();
            }
            return Ok((!buf.is_empty()).then_some(buf));
        }
        if let Some(pos) = chunk[..n].iter().position(|&b| b == b'\n') {
            if buf.len() + pos > limit {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "Request exceeds maximum message size",
                ));
            }
            buf.extend_from_slice(&chunk[..pos]);
            if buf.last() == Some(&b'\r') {
                buf.pop();
            }
            return Ok(Some(buf));
        }
        if buf.len() + n > limit {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Request exceeds maximum message size",
            ));
        }
        buf.extend_from_slice(&chunk[..n]);
    }
}

async fn handle_client(
    pipe: tokio::net::windows::named_pipe::NamedPipeServer,
    handler: Arc<dyn Fn(RpcRequest) -> RpcResponse + Send + Sync>,
) {
    let (mut reader, mut writer) = tokio::io::split(pipe);
    let response = match timeout(IO_TIMEOUT, read_bounded_line(&mut reader, MAX_MESSAGE_BYTES)).await
    {
        Ok(Ok(Some(bytes))) => match parse_request_bytes(&bytes) {
            Ok(req) => {
                let id = req.id.clone();
                match tokio::task::spawn_blocking(move || handler(req)).await {
                    Ok(resp) => resp,
                    Err(e) => {
                        RpcResponse::err(id, "INTERNAL_ERROR", format!("Handler panicked: {e}"))
                    }
                }
            }
            Err(resp) => resp,
        },
        Ok(Ok(None)) => return,
        Ok(Err(e)) if e.kind() == io::ErrorKind::InvalidData => RpcResponse::err(
            String::new(),
            "INVALID_REQUEST",
            format!("Request exceeds {MAX_MESSAGE_BYTES} byte limit"),
        ),
        Ok(Err(_)) | Err(_) => return,
    };

    let Ok(mut encoded) = serde_json::to_vec(&response) else {
        return;
    };
    encoded.push(b'\n');
    let _ = timeout(IO_TIMEOUT, async {
        writer.write_all(&encoded).await?;
        writer.flush().await
    })
    .await;
    // Let the client drain the response line and close its handle before dropping the server pipe.
    let mut drain = [0u8; 16];
    let _ = timeout(DRAIN_TIMEOUT, reader.read(&mut drain)).await;
}

struct PipeServer {
    stop: oneshot::Sender<()>,
    worker: thread::JoinHandle<()>,
}

impl PipeServer {
    fn start(
        pipe_name: String,
        handler: Arc<dyn Fn(RpcRequest) -> RpcResponse + Send + Sync>,
    ) -> io::Result<Self> {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_io()
            .enable_time()
            .build()?;
        let initial_pipe = {
            let _guard = runtime.enter();
            ServerOptions::new()
                .first_pipe_instance(true)
                .reject_remote_clients(true)
                .create(&pipe_name)?
        };
        let (stop, mut stopped) = oneshot::channel();
        let run = async move {
            let mut listener = initial_pipe;
            let mut clients = JoinSet::new();
            loop {
                tokio::select! {
                    biased;
                    _ = &mut stopped => break,
                    Some(_) = clients.join_next(), if !clients.is_empty() => {},
                    accepted = listener.connect(), if clients.len() < MAX_CONCURRENT_CLIENTS => {
                        match accepted {
                            Ok(()) => {
                                let connected = listener;
                                match ServerOptions::new()
                                    .reject_remote_clients(true)
                                    .create(&pipe_name)
                                {
                                    Ok(next) => listener = next,
                                    Err(_) => {
                                        clients.spawn(handle_client(connected, handler.clone()));
                                        break;
                                    }
                                }
                                clients.spawn(handle_client(connected, handler.clone()));
                            }
                            Err(_) => {
                                tokio::time::sleep(Duration::from_millis(50)).await;
                            }
                        }
                    }
                }
            }
            clients.shutdown().await;
        };
        let worker = thread::Builder::new()
            .name("studio-automation".into())
            .spawn(move || runtime.block_on(run))?;
        Ok(Self { stop, worker })
    }

    fn close(self) {
        let _ = self.stop.send(());
        let _ = self.worker.join();
    }
}

pub struct AutomationServer(Mutex<Option<PipeServer>>);

impl AutomationServer {
    pub fn start(state: AppState, layout: Layout) -> io::Result<Self> {
        let token = ensure_token(&state.store.root)?;
        let session_id = current_session_id()?;
        let pipe_name = pipe_name_for(&token, session_id)?;
        let handler: Arc<dyn Fn(RpcRequest) -> RpcResponse + Send + Sync> =
            Arc::new(move |req| dispatch(&state, &layout, req));
        let server = PipeServer::start(pipe_name, handler)?;
        Ok(Self(Mutex::new(Some(server))))
    }

    pub fn stop(&self) {
        if let Some(server) = self.0.lock().ok().and_then(|mut guard| guard.take()) {
            server.close();
        }
    }
}

fn dispatch(state: &AppState, layout: &Layout, req: RpcRequest) -> RpcResponse {
    let id = req.id.clone();
    let result = match req.method.as_str() {
        "system.ping" => require_empty_params(&req).map(|()| system_ping()),
        "system.schema" => require_empty_params(&req).map(|()| schema_value()),
        "system.status" => require_empty_params(&req).and_then(|()| system_status(state, layout)),
        "device.list" => require_empty_params(&req).and_then(|()| device_list(state)),
        "device.scan" => require_empty_params(&req).and_then(|()| device_scan(state)),
        "telemetry.get" => require_empty_params(&req).and_then(|()| telemetry_get(state)),
        "diagnostics.get" => require_empty_params(&req).and_then(|()| diagnostics_get(state)),
        "mapping.get" => require_empty_params(&req).and_then(|()| mapping_get(state)),
        "mapping.start" => mapping_start(state, &req, false),
        "mapping.observe" => mapping_start(state, &req, true),
        "mapping.stop" => require_empty_params(&req).and_then(|()| mapping_stop(state)),
        "mapping.recover" => require_empty_params(&req).and_then(|()| mapping_recover(state)),
        "profile.list" => require_empty_params(&req).and_then(|()| profile_list(state)),
        "profile.active" => require_empty_params(&req).and_then(|()| profile_active(state)),
        "profile.read" => profile_read(state, &req),
        "profile.create" => profile_create(state, &req),
        "profile.activate" => profile_activate(state, &req),
        "profile.save" => profile_save(state, &req),
        "profile.delete" => profile_delete(state, &req),
        "profile.import_jsm" => profile_import_jsm(state, &req),
        "calibration.calibrate" => {
            require_empty_params(&req).and_then(|()| simple_engine_cmd(state, Command::Calibrate))
        }
        "calibration.reset_pose" => {
            require_empty_params(&req).and_then(|()| simple_engine_cmd(state, Command::ResetPose))
        }
        "calibration.reset_filters" => require_empty_params(&req)
            .and_then(|()| simple_engine_cmd(state, Command::ResetFilters)),
        "settings.get" => require_empty_params(&req).and_then(|()| settings_get(state)),
        "filter.list" => require_empty_params(&req).and_then(|()| filter_list(&state.store.root)),
        other => Err(ApiError::new(
            "METHOD_NOT_FOUND",
            format!("Unknown automation method '{other}'"),
        )),
    };
    match result {
        Ok(value) => RpcResponse::ok(id, value),
        Err(error) => RpcResponse::err(id, error.code, error.message),
    }
}

fn system_ping() -> Value {
    json!({
        "pong": true,
        "protocolVersion": PROTOCOL_VERSION,
        "appVersion": env!("CARGO_PKG_VERSION"),
        "pid": std::process::id(),
    })
}

fn schema_value() -> Value {
    json!({
        "protocolVersion": PROTOCOL_VERSION,
        "appVersion": env!("CARGO_PKG_VERSION"),
        "transport": {
            "kind": "windows-named-pipe",
            "pipePattern": r"\\.\pipe\MotionStudio.Automation.v1.<token>.<sessionId>",
            "tokenFile": TOKEN_FILE,
            "framing": "ndjson-utf8",
            "maxMessageBytes": MAX_MESSAGE_BYTES,
        },
        "safety": {
            "sameSessionOnly": true,
            "rejectRemoteClients": true,
            "allowlistedMethodsOnly": true,
            "optimisticConcurrency": "sha256-revision",
            "excludedCapabilities": [
                "shell_exec",
                "driver_install_or_remove",
                "hidhide_mutation",
                "cloud_share",
                "arbitrary_file_io"
            ],
        },
        "methods": [
            { "name": "system.ping", "mutating": false, "summary": "Verify pipe connectivity and protocol version", "params": {} },
            { "name": "system.schema", "mutating": false, "summary": "Describe transport, safety boundaries, and all automation methods", "params": {} },
            { "name": "system.status", "mutating": false, "summary": "Read app layout, data directory, engine readiness, selected profile/device, and mapping status", "params": {} },
            { "name": "device.list", "mutating": false, "summary": "List detected SDL controllers and active/selected device paths", "params": {} },
            { "name": "device.scan", "mutating": true, "summary": "Trigger an SDL device rescan and return updated device list", "params": {} },
            { "name": "telemetry.get", "mutating": false, "summary": "Read live controller buttons, axes, gyro, orientation, active layers, mapping triggers, and performance stats", "params": {} },
            { "name": "diagnostics.get", "mutating": false, "summary": "Read diagnostic engine snapshot, recent logs, and stick precision summary", "params": {} },
            { "name": "mapping.get", "mutating": false, "summary": "Read current mapping/observation session state", "params": {} },
            { "name": "mapping.start", "mutating": true, "summary": "Start mapping or observation with a profile and controller", "params": { "profileId?": "string", "devicePath?": "string", "emit?": "bool (default true)", "remember?": "bool (default true)" } },
            { "name": "mapping.observe", "mutating": true, "summary": "Start non-emitting observation mode for safe telemetry inspection", "params": { "profileId?": "string", "devicePath?": "string" } },
            { "name": "mapping.stop", "mutating": true, "summary": "Stop active mapping or observation and release outputs", "params": {} },
            { "name": "mapping.recover", "mutating": true, "summary": "Restart the headless motion-engine worker into standby", "params": {} },
            { "name": "profile.list", "mutating": false, "summary": "List stored profiles with SHA-256 revisions, game groupings, and warnings", "params": {} },
            { "name": "profile.active", "mutating": false, "summary": "Read full details and TOML of the selected and currently running profile", "params": {} },
            { "name": "profile.read", "mutating": false, "summary": "Read a single profile by id or exact name, including raw TOML and SHA-256 revision", "params": { "id?": "string", "name?": "string" } },
            { "name": "profile.create", "mutating": true, "summary": "Create a profile from a built-in template (supports dryRun)", "params": { "name": "string", "template?": "blank|gyro|keyboard|shooter|adventure|gamepad|dualsense|gyro-gamepad|cursor", "gameId?": "string", "newGameName?": "string", "dryRun?": "bool" } },
            { "name": "profile.activate", "mutating": true, "summary": "Select a profile and hot-apply it if mapping is active", "params": { "id": "string", "applyIfRunning?": "bool (default true)" } },
            { "name": "profile.save", "mutating": true, "summary": "Validate and save a profile from TOML or JSON (requires expectedRevision or force=true for existing profiles; supports dryRun)", "params": { "id": "string", "toml?": "string", "profile?": "Profile object", "expectedRevision?": "sha256 hex string", "force?": "bool", "dryRun?": "bool" } },
            { "name": "profile.delete", "mutating": true, "summary": "Delete an inactive profile (requires expectedRevision or force=true; supports dryRun)", "params": { "id": "string", "expectedRevision?": "sha256 hex string", "force?": "bool", "dryRun?": "bool" } },
            { "name": "profile.import_jsm", "mutating": true, "summary": "Convert JoyShockMapper text files into a Motion Studio profile (supports dryRun)", "params": { "files": "[{ name: string, text: string }]", "name?": "string", "gameId?": "string", "newGameName?": "string", "dryRun?": "bool" } },
            { "name": "calibration.calibrate", "mutating": true, "summary": "Run stationary gyro bias calibration on the active controller", "params": {} },
            { "name": "calibration.reset_pose", "mutating": true, "summary": "Reset sensor orientation pose", "params": {} },
            { "name": "calibration.reset_filters", "mutating": true, "summary": "Reset motion filter state", "params": {} },
            { "name": "settings.get", "mutating": false, "summary": "Read current non-secret application settings and SHA-256 revision", "params": {} },
            { "name": "filter.list", "mutating": false, "summary": "List locally stored custom motion filter definitions", "params": {} }
        ]
    })
}

fn system_status(state: &AppState, layout: &Layout) -> ApiResult {
    let settings = state
        .settings
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Settings lock poisoned"))?
        .clone();
    let snapshot = state
        .client
        .snapshot
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Snapshot lock poisoned"))?
        .clone();
    let status = &snapshot.status;
    let is_active = crate::active(state);
    Ok(json!({
        "appVersion": env!("CARGO_PKG_VERSION"),
        "protocolVersion": PROTOCOL_VERSION,
        "pid": std::process::id(),
        "portable": layout.portable,
        "development": layout.development,
        "dataDir": state.store.root,
        "language": settings.language,
        "selectedProfileId": settings.selected_profile,
        "selectedDevicePath": settings.device_path,
        "engineReady": snapshot.engine_ready,
        "devicesReady": snapshot.devices_ready,
        "deviceCount": snapshot.devices.len(),
        "restartCount": snapshot.restart_count,
        "detectedGame": snapshot.detected_game,
        "policyError": snapshot.policy_error,
        "mapping": {
            "active": is_active,
            "state": status.state,
            "message": status.message,
            "emitting": status.emitting,
            "profileId": status.profile_id,
            "profileName": status.profile_name,
            "device": status.device,
            "activeLayers": status.active_layers,
            "revision": status.revision,
            "reconnects": status.reconnects,
            "bindingCapture": status.binding_capture,
            "uiNavigation": status.ui_navigation,
            "outputBackend": status.output_backend,
            "reloadError": status.reload_error,
        },
        "warnings": state.startup_warnings,
    }))
}

fn device_list(state: &AppState) -> ApiResult {
    let selected_device_path = state
        .settings
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Settings lock poisoned"))?
        .device_path
        .clone();
    let snapshot = state
        .client
        .snapshot
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Snapshot lock poisoned"))?
        .clone();
    Ok(json!({
        "devicesReady": snapshot.devices_ready,
        "selectedDevicePath": selected_device_path,
        "activeDevicePath": snapshot.status.device.as_ref().map(|d| d.path.clone()),
        "devices": snapshot.devices,
    }))
}

fn device_scan(state: &AppState) -> ApiResult {
    let _lock = state
        .operations
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Operations lock poisoned"))?;
    state
        .client
        .request(Command::Scan)
        .map_err(|e| ApiError::new("ENGINE_ERROR", e))?;
    let snapshot = state
        .client
        .snapshot
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Snapshot lock poisoned"))?
        .clone();
    Ok(json!({
        "scanned": true,
        "devicesReady": snapshot.devices_ready,
        "devices": snapshot.devices,
    }))
}

fn telemetry_get(state: &AppState) -> ApiResult {
    let snapshot = state
        .client
        .snapshot
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Snapshot lock poisoned"))?
        .clone();
    let status = &snapshot.status;
    let status_age_ms = snapshot
        .status_seen
        .map(|at| at.elapsed().as_millis() as u64);
    let pressed_buttons: Vec<&str> = BUTTONS
        .iter()
        .copied()
        .zip(&status.buttons)
        .filter_map(|(name, down)| down.then_some(name))
        .collect();
    Ok(json!({
        "engineReady": snapshot.engine_ready,
        "statusAgeMs": status_age_ms,
        "state": status.state,
        "emitting": status.emitting,
        "profileId": status.profile_id,
        "profileName": status.profile_name,
        "revision": status.revision,
        "reconnects": status.reconnects,
        "activeLayers": status.active_layers,
        "device": status.device,
        "buttonNames": BUTTONS,
        "buttons": status.buttons,
        "pressedButtons": pressed_buttons,
        "axes": {
            "leftStickX": status.axes[0],
            "leftStickY": status.axes[1],
            "rightStickX": status.axes[2],
            "rightStickY": status.axes[3],
            "leftTrigger": status.axes[4],
            "rightTrigger": status.axes[5],
        },
        "rawAxes": status.axes,
        "processedAxes": status.processed_axes,
        "stickRegions": status.stick_regions,
        "gyro": status.gyro,
        "calibrationProgress": status.calibration_progress,
        "motion": status.motion,
        "mapping": status.mapping,
        "outputPreview": status.output_preview,
        "lastInput": status.last_input,
        "inputChord": status.input_chord,
        "power": status.power,
        "stats": status.stats,
    }))
}

fn diagnostics_get(state: &AppState) -> ApiResult {
    let diagnostic = state.client.diagnostic_snapshot();
    let stick_precision = state
        .client
        .stick_trace
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Stick trace lock poisoned"))?
        .summary();
    Ok(json!({
        "appVersion": env!("CARGO_PKG_VERSION"),
        "snapshot": diagnostic,
        "stickPrecision": stick_precision,
        "startupWarnings": state.startup_warnings,
    }))
}

fn mapping_get(state: &AppState) -> ApiResult {
    let settings = state
        .settings
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Settings lock poisoned"))?
        .clone();
    let snapshot = state
        .client
        .snapshot
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Snapshot lock poisoned"))?
        .clone();
    let status = &snapshot.status;
    let is_active = crate::active(state);
    Ok(json!({
        "engineReady": snapshot.engine_ready,
        "active": is_active,
        "state": status.state,
        "emitting": status.emitting,
        "observing": status.state == "observing",
        "profileId": status.profile_id,
        "profileName": status.profile_name,
        "selectedProfileId": settings.selected_profile,
        "devicePath": status.device.as_ref().map(|d| d.path.clone()).unwrap_or(settings.device_path),
        "device": status.device,
        "activeLayers": status.active_layers,
        "revision": status.revision,
        "message": status.message,
        "reloadError": status.reload_error,
        "visibility": status.visibility,
    }))
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MappingStartParams {
    profile_id: Option<String>,
    device_path: Option<String>,
    emit: Option<bool>,
    remember: Option<bool>,
}

fn mapping_start(state: &AppState, req: &RpcRequest, force_observe: bool) -> ApiResult {
    let params: MappingStartParams = parse_params(req)?;
    let emit = if force_observe {
        false
    } else {
        params.emit.unwrap_or(true)
    };
    let remember = params.remember.unwrap_or(!force_observe);

    let _lock = state
        .operations
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Operations lock poisoned"))?;
    let runtime_settings = state
        .settings
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Settings lock poisoned"))?
        .clone();

    let profile_id = params
        .profile_id
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| runtime_settings.selected_profile.clone());
    if profile_id.is_empty() {
        return Err(ApiError::new(
            "INVALID_PARAMS",
            "No profileId provided and no selected profile is configured",
        ));
    }

    let device_path = if let Some(path) = params
        .device_path
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
    {
        path
    } else if !runtime_settings.device_path.is_empty() {
        runtime_settings.device_path.clone()
    } else {
        let snapshot = state
            .client
            .snapshot
            .lock()
            .map_err(|_| ApiError::new("INTERNAL_ERROR", "Snapshot lock poisoned"))?;
        snapshot
            .devices
            .iter()
            .find(|d| {
                d.origin == InputOrigin::Physical
                    && d.gamepad
                    && !d.path.is_empty()
                    && d.open_error.is_none()
            })
            .map(|d| d.path.clone())
            .ok_or_else(|| {
                ApiError::new(
                    "INVALID_PARAMS",
                    "No devicePath provided and no physical gamepad is selected or detected",
                )
            })?
    };

    let entry = state
        .store
        .load(&profile_id)
        .map_err(|e| ApiError::new("NOT_FOUND", format!("Failed to load profile '{profile_id}': {e}")))?;
    crate::start_entry(state, entry, &runtime_settings, &device_path, emit)
        .map_err(|e| ApiError::new("ENGINE_ERROR", e))?;
    if remember {
        crate::record_profile_use(state, Some(profile_id.as_str()), Some(device_path.clone()))
            .map_err(|e| ApiError::new("INTERNAL_ERROR", e))?;
    }
    let status = state
        .client
        .snapshot
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Snapshot lock poisoned"))?
        .status
        .clone();
    Ok(json!({
        "started": true,
        "profileId": profile_id,
        "devicePath": device_path,
        "emit": emit,
        "remember": remember,
        "state": status.state,
        "emitting": status.emitting,
        "revision": status.revision,
    }))
}

fn mapping_stop(state: &AppState) -> ApiResult {
    state.game_ui.stop();
    let _lock = state
        .operations
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Operations lock poisoned"))?;
    state
        .client
        .request(Command::Stop)
        .map_err(|e| ApiError::new("ENGINE_ERROR", e))?;
    let status = state
        .client
        .snapshot
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Snapshot lock poisoned"))?
        .status
        .clone();
    Ok(json!({
        "stopped": true,
        "state": status.state,
        "emitting": status.emitting,
    }))
}

fn mapping_recover(state: &AppState) -> ApiResult {
    let _lock = state
        .operations
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Operations lock poisoned"))?;
    state
        .client
        .restart()
        .map_err(|e| ApiError::new("ENGINE_ERROR", e))?;
    let restart_count = state
        .client
        .snapshot
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Snapshot lock poisoned"))?
        .restart_count;
    Ok(json!({
        "restarted": true,
        "restartCount": restart_count,
    }))
}

fn simple_engine_cmd(state: &AppState, command: Command) -> ApiResult {
    let _lock = state
        .operations
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Operations lock poisoned"))?;
    state
        .client
        .request(command)
        .map_err(|e| ApiError::new("ENGINE_ERROR", e))?;
    Ok(json!({ "ok": true }))
}

fn read_profile_with_revision(store: &Store, id: &str) -> Result<(ProfileEntry, String, String, PathBuf), ApiError> {
    let path = store
        .profile_path(id)
        .map_err(|e| ApiError::new("INVALID_PARAMS", e.to_string()))?;
    if !path.is_file() {
        return Err(ApiError::new("NOT_FOUND", format!("Profile '{id}' not found")));
    }
    let toml_text = read_small(&path)
        .map_err(|e| ApiError::new("INTERNAL_ERROR", format!("Unable to read profile '{id}': {e}")))?;
    let revision = sha256_hex(toml_text.as_bytes());
    let profile = parse_profile(&toml_text)
        .map_err(|e| ApiError::new("VALIDATION_ERROR", format!("Profile '{id}' is invalid: {e}")))?;
    Ok((
        ProfileEntry {
            id: id.to_owned(),
            profile,
        },
        toml_text,
        revision,
        path,
    ))
}

fn current_profile_revision(store: &Store, id: &str) -> Result<Option<String>, ApiError> {
    let path = store
        .profile_path(id)
        .map_err(|e| ApiError::new("INVALID_PARAMS", e.to_string()))?;
    if !path.exists() {
        return Ok(None);
    }
    let text = read_small(&path)
        .map_err(|e| ApiError::new("INTERNAL_ERROR", format!("Unable to read existing profile '{id}': {e}")))?;
    Ok(Some(sha256_hex(text.as_bytes())))
}

fn profile_game_id(settings: &motion_core::storage::Settings, id: &str) -> Option<String> {
    settings
        .games
        .iter()
        .find(|g| g.contains(id))
        .map(|g| g.id.clone())
}

fn profile_list(state: &AppState) -> ApiResult {
    let settings = state
        .settings
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Settings lock poisoned"))?
        .clone();
    let running_id = state
        .client
        .snapshot
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Snapshot lock poisoned"))?
        .status
        .profile_id
        .clone();
    let (entries, warnings) = state
        .store
        .list()
        .map_err(|e| ApiError::new("INTERNAL_ERROR", e.to_string()))?;

    let mut profiles = Vec::with_capacity(entries.len());
    for entry in entries {
        let path = state
            .store
            .profile_path(&entry.id)
            .map_err(|e| ApiError::new("INTERNAL_ERROR", e.to_string()))?;
        let revision = read_small(&path)
            .map(|t| sha256_hex(t.as_bytes()))
            .unwrap_or_default();
        profiles.push(json!({
            "id": entry.id,
            "name": entry.profile.name,
            "gameId": profile_game_id(&settings, &entry.id),
            "revision": revision,
            "path": path,
            "selected": settings.selected_profile == entry.id,
            "running": running_id.as_deref() == Some(entry.id.as_str()),
            "virtualGamepad": entry.profile.virtual_gamepad,
            "gyroEnabled": entry.profile.gyro.enabled,
            "actionCount": entry.profile.actions.len(),
            "layerCount": entry.profile.layers.len(),
        }));
    }
    Ok(json!({
        "selectedProfileId": settings.selected_profile,
        "runningProfileId": running_id,
        "profiles": profiles,
        "games": settings.games,
        "warnings": warnings,
    }))
}

fn profile_detail_json(
    state: &AppState,
    settings: &motion_core::storage::Settings,
    running_id: Option<&str>,
    id: &str,
) -> Result<Value, ApiError> {
    let (entry, toml_text, revision, path) = read_profile_with_revision(&state.store, id)?;
    Ok(json!({
        "id": entry.id,
        "name": entry.profile.name,
        "gameId": profile_game_id(settings, &entry.id),
        "revision": revision,
        "path": path,
        "selected": settings.selected_profile == entry.id,
        "running": running_id == Some(entry.id.as_str()),
        "toml": toml_text,
        "profile": entry.profile,
    }))
}

fn profile_active(state: &AppState) -> ApiResult {
    let settings = state
        .settings
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Settings lock poisoned"))?
        .clone();
    let running_id = state
        .client
        .snapshot
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Snapshot lock poisoned"))?
        .status
        .profile_id
        .clone();
    let selected = if !settings.selected_profile.is_empty() {
        profile_detail_json(state, &settings, running_id.as_deref(), &settings.selected_profile).ok()
    } else {
        None
    };
    let running = running_id
        .as_deref()
        .and_then(|id| profile_detail_json(state, &settings, running_id.as_deref(), id).ok());
    Ok(json!({
        "selectedProfileId": settings.selected_profile,
        "runningProfileId": running_id,
        "selected": selected,
        "running": running,
    }))
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProfileReadParams {
    id: Option<String>,
    name: Option<String>,
}

fn profile_read(state: &AppState, req: &RpcRequest) -> ApiResult {
    let params: ProfileReadParams = parse_params(req)?;
    let settings = state
        .settings
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Settings lock poisoned"))?
        .clone();
    let running_id = state
        .client
        .snapshot
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Snapshot lock poisoned"))?
        .status
        .profile_id
        .clone();

    let resolved_id = match (
        params.id.as_deref().map(str::trim).filter(|s| !s.is_empty()),
        params.name.as_deref().map(str::trim).filter(|s| !s.is_empty()),
    ) {
        (Some(id), _) => id.to_owned(),
        (None, Some(name)) => {
            let (entries, _) = state
                .store
                .list()
                .map_err(|e| ApiError::new("INTERNAL_ERROR", e.to_string()))?;
            let matches: Vec<String> = entries
                .into_iter()
                .filter(|e| e.profile.name.eq_ignore_ascii_case(name))
                .map(|e| e.id)
                .collect();
            match matches.as_slice() {
                [] => {
                    return Err(ApiError::new(
                        "NOT_FOUND",
                        format!("No profile found with name '{name}'"),
                    ))
                }
                [single] => single.clone(),
                _ => {
                    return Err(ApiError::new(
                        "CONFLICT",
                        format!(
                            "Multiple profiles match name '{name}'; specify id instead ({})",
                            matches.join(", ")
                        ),
                    ))
                }
            }
        }
        (None, None) => {
            return Err(ApiError::new(
                "INVALID_PARAMS",
                "Provide either 'id' or 'name' to read a profile",
            ))
        }
    };

    profile_detail_json(state, &settings, running_id.as_deref(), &resolved_id)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProfileCreateParams {
    name: String,
    #[serde(default)]
    template: Option<String>,
    #[serde(default)]
    game_id: Option<String>,
    #[serde(default)]
    new_game_name: Option<String>,
    #[serde(default)]
    dry_run: bool,
}

fn profile_create(state: &AppState, req: &RpcRequest) -> ApiResult {
    let params: ProfileCreateParams = parse_params(req)?;
    let name = params.name.trim().to_owned();
    if name.is_empty() {
        return Err(ApiError::new("INVALID_PARAMS", "Profile name must not be empty"));
    }
    let template = params.template.unwrap_or_else(|| "blank".into());
    let _lock = state
        .operations
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Operations lock poisoned"))?;
    game_library::check_destination(state, params.game_id.clone(), params.new_game_name.clone())
        .map_err(|e| ApiError::new("INVALID_PARAMS", e))?;
    let mut profile = crate::build_template_profile(state, &name, &template)
        .map_err(|e| ApiError::new("INVALID_PARAMS", e))?;
    profile.materialize_gamepad_bindings();
    Engine::new(profile.clone()).map_err(|e| ApiError::new("VALIDATION_ERROR", e.to_string()))?;
    let rendered = toml::to_string_pretty(&profile)
        .map_err(|e| ApiError::new("INTERNAL_ERROR", e.to_string()))?;

    if params.dry_run {
        return Ok(json!({
            "dryRun": true,
            "valid": true,
            "template": template,
            "nextRevision": sha256_hex(rendered.as_bytes()),
            "toml": rendered,
            "profile": profile,
        }));
    }

    let entry = game_library::insert_profile(state, profile, params.game_id, params.new_game_name)
        .map_err(|e| ApiError::new("INTERNAL_ERROR", e))?;
    let path = state
        .store
        .profile_path(&entry.id)
        .map_err(|e| ApiError::new("INTERNAL_ERROR", e.to_string()))?;
    let saved_toml = read_small(&path)
        .map_err(|e| ApiError::new("INTERNAL_ERROR", e.to_string()))?;
    let revision = sha256_hex(saved_toml.as_bytes());
    let game_id = state
        .settings
        .lock()
        .ok()
        .and_then(|s| profile_game_id(&s, &entry.id));
    Ok(json!({
        "dryRun": false,
        "id": entry.id,
        "name": entry.profile.name,
        "gameId": game_id,
        "revision": revision,
        "path": path,
        "toml": saved_toml,
        "profile": entry.profile,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProfileActivateParams {
    id: String,
    #[serde(default)]
    apply_if_running: Option<bool>,
}

fn profile_activate(state: &AppState, req: &RpcRequest) -> ApiResult {
    let params: ProfileActivateParams = parse_params(req)?;
    let apply_if_running = params.apply_if_running.unwrap_or(true);
    let _lock = state
        .operations
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Operations lock poisoned"))?;
    let entry = state
        .store
        .load(&params.id)
        .map_err(|e| ApiError::new("NOT_FOUND", format!("Profile '{}' not found: {e}", params.id)))?;
    let mut applied = false;
    if apply_if_running && crate::active(state) {
        let changed = state
            .client
            .snapshot
            .lock()
            .map_err(|_| ApiError::new("INTERNAL_ERROR", "Snapshot lock poisoned"))?
            .status
            .profile_id
            .as_deref()
            != Some(params.id.as_str());
        crate::apply_profile(state, &params.id).map_err(|e| ApiError::new("ENGINE_ERROR", e))?;
        applied = true;
        if changed {
            crate::notify_profile(state, &params.id);
        }
    }
    crate::record_profile_use(state, Some(&params.id), None)
        .map_err(|e| ApiError::new("INTERNAL_ERROR", e))?;
    Ok(json!({
        "id": entry.id,
        "name": entry.profile.name,
        "applied": applied,
        "selectedProfileId": params.id,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProfileSaveParams {
    id: String,
    #[serde(default)]
    toml: Option<String>,
    #[serde(default)]
    profile: Option<Profile>,
    #[serde(default)]
    expected_revision: Option<String>,
    #[serde(default)]
    force: bool,
    #[serde(default)]
    dry_run: bool,
}

struct PreparedSave {
    profile: Profile,
    rendered_toml: String,
    current_revision: Option<String>,
    next_revision: String,
    revision_matches: bool,
}

fn prepare_profile_save(store: &Store, params: &ProfileSaveParams) -> Result<PreparedSave, ApiError> {
    let current_revision = current_profile_revision(store, &params.id)?;
    let mut profile = match (&params.toml, &params.profile) {
        (Some(toml_text), None) => parse_profile(toml_text)
            .map_err(|e| ApiError::new("VALIDATION_ERROR", format!("Profile TOML invalid: {e}")))?,
        (None, Some(profile)) => {
            let mut candidate = profile.clone();
            candidate.materialize_gamepad_bindings();
            Engine::new(candidate.clone())
                .map_err(|e| ApiError::new("VALIDATION_ERROR", format!("Profile validation failed: {e}")))?;
            candidate
        }
        (Some(_), Some(_)) => {
            return Err(ApiError::new(
                "INVALID_PARAMS",
                "Provide either 'toml' or 'profile', not both",
            ))
        }
        (None, None) => {
            return Err(ApiError::new(
                "INVALID_PARAMS",
                "Provide either 'toml' or 'profile'",
            ))
        }
    };
    profile.materialize_gamepad_bindings();
    let rendered_toml = toml::to_string_pretty(&profile)
        .map_err(|e| ApiError::new("INTERNAL_ERROR", e.to_string()))?;
    let next_revision = sha256_hex(rendered_toml.as_bytes());
    let revision_matches = match (&current_revision, &params.expected_revision) {
        (Some(current), Some(expected)) => current.eq_ignore_ascii_case(expected.trim()),
        (None, None) => true,
        _ => false,
    };

    if !params.dry_run && !params.force {
        match (&current_revision, params.expected_revision.as_deref().map(str::trim).filter(|s| !s.is_empty())) {
            (Some(_), None) => {
                return Err(ApiError::new(
                    "INVALID_PARAMS",
                    "Overwriting an existing profile requires expectedRevision (from profile.read) or force=true",
                ));
            }
            (Some(current), Some(expected)) if !current.eq_ignore_ascii_case(expected) => {
                return Err(ApiError::new(
                    "REVISION_CONFLICT",
                    format!(
                        "Profile '{}' revision mismatch: expected '{}', current '{}'",
                        params.id, expected, current
                    ),
                ));
            }
            (None, Some(expected)) => {
                return Err(ApiError::new(
                    "REVISION_CONFLICT",
                    format!(
                        "Profile '{}' does not exist yet, but expectedRevision '{}' was provided",
                        params.id, expected
                    ),
                ));
            }
            _ => {}
        }
    }

    Ok(PreparedSave {
        profile,
        rendered_toml,
        current_revision,
        next_revision,
        revision_matches,
    })
}

fn profile_save(state: &AppState, req: &RpcRequest) -> ApiResult {
    let params: ProfileSaveParams = parse_params(req)?;
    let _lock = state
        .operations
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Operations lock poisoned"))?;
    let prepared = prepare_profile_save(&state.store, &params)?;

    if params.dry_run {
        let would_change = prepared.current_revision.as_deref() != Some(prepared.next_revision.as_str());
        return Ok(json!({
            "dryRun": true,
            "valid": true,
            "id": params.id,
            "currentRevision": prepared.current_revision,
            "nextRevision": prepared.next_revision,
            "revisionMatches": prepared.revision_matches,
            "wouldChange": would_change,
            "toml": prepared.rendered_toml,
            "profile": prepared.profile,
        }));
    }

    let saved = crate::save_profile_locked(
        state,
        ProfileEntry {
            id: params.id.clone(),
            profile: prepared.profile,
        },
    )
    .map_err(|e| ApiError::new("CONFLICT", e))?;
    let path = state
        .store
        .profile_path(&saved.entry.id)
        .map_err(|e| ApiError::new("INTERNAL_ERROR", e.to_string()))?;
    let toml_text = read_small(&path).map_err(|e| ApiError::new("INTERNAL_ERROR", e.to_string()))?;
    let revision = sha256_hex(toml_text.as_bytes());
    Ok(json!({
        "dryRun": false,
        "id": saved.entry.id,
        "name": saved.entry.profile.name,
        "revision": revision,
        "applied": saved.applied,
        "warning": saved.warning,
        "path": path,
        "toml": toml_text,
        "profile": saved.entry.profile,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProfileDeleteParams {
    id: String,
    #[serde(default)]
    expected_revision: Option<String>,
    #[serde(default)]
    force: bool,
    #[serde(default)]
    dry_run: bool,
}

fn profile_delete(state: &AppState, req: &RpcRequest) -> ApiResult {
    let params: ProfileDeleteParams = parse_params(req)?;
    let _lock = state
        .operations
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Operations lock poisoned"))?;
    let current = current_profile_revision(&state.store, &params.id)?
        .ok_or_else(|| ApiError::new("NOT_FOUND", format!("Profile '{}' not found", params.id)))?;

    let is_running = crate::active(state)
        && state
            .client
            .snapshot
            .lock()
            .map_err(|_| ApiError::new("INTERNAL_ERROR", "Snapshot lock poisoned"))?
            .status
            .profile_id
            .as_deref()
            == Some(params.id.as_str());
    if is_running {
        return Err(ApiError::new(
            "CONFLICT",
            format!("Stop or switch away from active profile '{}' before deleting", params.id),
        ));
    }

    let revision_matches = params
        .expected_revision
        .as_deref()
        .is_some_and(|exp| current.eq_ignore_ascii_case(exp.trim()));
    if params.dry_run {
        return Ok(json!({
            "dryRun": true,
            "id": params.id,
            "currentRevision": current,
            "revisionMatches": revision_matches,
            "deletable": true,
        }));
    }

    if !params.force {
        match &params.expected_revision {
            None => {
                return Err(ApiError::new(
                    "INVALID_PARAMS",
                    "Deleting a profile requires expectedRevision (from profile.read) or force=true",
                ));
            }
            Some(expected) if !current.eq_ignore_ascii_case(expected.trim()) => {
                return Err(ApiError::new(
                    "REVISION_CONFLICT",
                    format!(
                        "Profile '{}' revision mismatch: expected '{}', current '{}'",
                        params.id,
                        expected.trim(),
                        current
                    ),
                ));
            }
            Some(_) => {}
        }
    }

    crate::delete_profile_locked(state, &params.id).map_err(|e| ApiError::new("CONFLICT", e))?;
    Ok(json!({
        "dryRun": false,
        "deleted": true,
        "id": params.id,
        "previousRevision": current,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct JsmFileInput {
    name: String,
    #[serde(alias = "content")]
    text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProfileImportJsmParams {
    files: Vec<JsmFileInput>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    game_id: Option<String>,
    #[serde(default)]
    new_game_name: Option<String>,
    #[serde(default)]
    dry_run: bool,
}

fn convert_jsm_inputs(files: Vec<JsmFileInput>, name: Option<String>) -> Result<(jsm_import::JsmImport, String), ApiError> {
    if files.is_empty() {
        return Err(ApiError::new(
            "INVALID_PARAMS",
            "Provide at least one JSM file in 'files'",
        ));
    }
    let jsm_files: Vec<JsmFile> = files
        .into_iter()
        .map(|f| JsmFile {
            name: f.name,
            text: f.text,
        })
        .collect();
    let mut report = jsm_import::import_files(&jsm_files)
        .map_err(|e| ApiError::new("VALIDATION_ERROR", format!("JSM import failed: {e}")))?;
    if let Some(custom_name) = name.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()) {
        report.profile.name = custom_name;
    }
    report.profile.materialize_gamepad_bindings();
    Engine::new(report.profile.clone())
        .map_err(|e| ApiError::new("VALIDATION_ERROR", format!("Imported profile failed validation: {e}")))?;
    let rendered = toml::to_string_pretty(&report.profile)
        .map_err(|e| ApiError::new("INTERNAL_ERROR", e.to_string()))?;
    Ok((report, rendered))
}

fn profile_import_jsm(state: &AppState, req: &RpcRequest) -> ApiResult {
    let params: ProfileImportJsmParams = parse_params(req)?;
    let _lock = state
        .operations
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Operations lock poisoned"))?;
    game_library::check_destination(state, params.game_id.clone(), params.new_game_name.clone())
        .map_err(|e| ApiError::new("INVALID_PARAMS", e))?;
    let (report, rendered) = convert_jsm_inputs(params.files, params.name)?;

    if params.dry_run {
        return Ok(json!({
            "dryRun": true,
            "converted": report.converted,
            "approximate": report.approximate,
            "skipped": report.skipped,
            "warnings": report.warnings,
            "lines": report.lines,
            "nextRevision": sha256_hex(rendered.as_bytes()),
            "toml": rendered,
            "profile": report.profile,
        }));
    }

    if report.converted + report.approximate == 0 {
        return Err(ApiError::new(
            "VALIDATION_ERROR",
            "No convertible JSM directives found; inspect dryRun report lines",
        ));
    }
    let entry = crate::save_imported_jsm(
        state,
        report.profile,
        params.game_id,
        params.new_game_name,
    )
    .map_err(|e| ApiError::new("CONFLICT", e))?;
    let path = state
        .store
        .profile_path(&entry.id)
        .map_err(|e| ApiError::new("INTERNAL_ERROR", e.to_string()))?;
    let saved_toml = read_small(&path).map_err(|e| ApiError::new("INTERNAL_ERROR", e.to_string()))?;
    let revision = sha256_hex(saved_toml.as_bytes());
    Ok(json!({
        "dryRun": false,
        "id": entry.id,
        "name": entry.profile.name,
        "revision": revision,
        "path": path,
        "converted": report.converted,
        "approximate": report.approximate,
        "skipped": report.skipped,
        "warnings": report.warnings,
        "lines": report.lines,
        "toml": saved_toml,
        "profile": entry.profile,
    }))
}

fn settings_get(state: &AppState) -> ApiResult {
    let settings = state
        .settings
        .lock()
        .map_err(|_| ApiError::new("INTERNAL_ERROR", "Settings lock poisoned"))?
        .clone();
    let bytes = serde_json::to_vec_pretty(&settings).map_err(|e| ApiError::new("INTERNAL_ERROR", text(e)))?;
    Ok(json!({
        "revision": sha256_hex(&bytes),
        "settings": settings,
    }))
}

fn filter_list(root: &Path) -> ApiResult {
    let path = root.join("filter-library.json");
    if !path.is_file() {
        return Ok(json!({
            "exists": false,
            "filters": [],
        }));
    }
    let mut raw = Vec::new();
    fs::File::open(&path)
        .map_err(|e| ApiError::new("INTERNAL_ERROR", e.to_string()))?
        .take((MAX_FILTER_LIBRARY_BYTES + 1) as u64)
        .read_to_end(&mut raw)
        .map_err(|e| ApiError::new("INTERNAL_ERROR", e.to_string()))?;
    if raw.len() > MAX_FILTER_LIBRARY_BYTES {
        return Err(ApiError::new(
            "INTERNAL_ERROR",
            "Filter library exceeds 8 MiB limit",
        ));
    }
    let parsed: Value = serde_json::from_slice(&raw)
        .map_err(|e| ApiError::new("VALIDATION_ERROR", format!("Invalid filter library JSON: {e}")))?;
    Ok(json!({
        "exists": true,
        "filters": parsed,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};

    #[test]
    fn token_generation_persists_and_recovers_from_corruption() {
        let tmp = tempfile::tempdir().unwrap();
        let first = ensure_token(tmp.path()).unwrap();
        assert!(is_valid_token(&first));
        let second = ensure_token(tmp.path()).unwrap();
        assert_eq!(first, second);

        fs::write(tmp.path().join(TOKEN_FILE), "not-a-valid-token\n").unwrap();
        let regenerated = ensure_token(tmp.path()).unwrap();
        assert!(is_valid_token(&regenerated));
        assert_ne!(regenerated, first);

        let name = pipe_name_for(&regenerated, 42).unwrap();
        assert_eq!(
            name,
            format!(r"\\.\pipe\MotionStudio.Automation.v1.{regenerated}.42")
        );
        assert!(pipe_name_for("short", 1).is_err());
    }

    #[test]
    fn envelope_validation_enforces_protocol_id_and_params() {
        let ok = parse_request_bytes(
            br#"{"protocolVersion":1,"id":"req-1","method":"system.ping","params":{}}"#,
        )
        .unwrap();
        assert_eq!(ok.method, "system.ping");

        let bad_proto = parse_request_bytes(
            br#"{"protocolVersion":2,"id":"req-2","method":"system.ping"}"#,
        )
        .unwrap_err();
        assert_eq!(bad_proto.id, "req-2");
        assert_eq!(bad_proto.error.unwrap().code, "UNSUPPORTED_PROTOCOL");

        let bad_params = parse_request_bytes(
            br#"{"protocolVersion":1,"id":"req-3","method":"system.ping","params":[1,2]}"#,
        )
        .unwrap_err();
        assert_eq!(bad_params.id, "req-3");
        assert_eq!(bad_params.error.unwrap().code, "INVALID_PARAMS");

        let bad_id = parse_request_bytes(
            br#"{"protocolVersion":1,"id":"bad id with spaces","method":"system.ping"}"#,
        )
        .unwrap_err();
        assert_eq!(bad_id.error.unwrap().code, "INVALID_REQUEST");

        let bad_json = parse_request_bytes(b"{not json").unwrap_err();
        assert_eq!(bad_json.error.unwrap().code, "INVALID_JSON");
    }

    #[test]
    fn schema_declares_core_methods_and_safety_boundaries() {
        let schema = schema_value();
        assert_eq!(schema["protocolVersion"], PROTOCOL_VERSION);
        assert_eq!(schema["safety"]["sameSessionOnly"], true);
        assert_eq!(schema["safety"]["rejectRemoteClients"], true);
        let methods: Vec<&str> = schema["methods"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| m["name"].as_str().unwrap())
            .collect();
        for expected in [
            "system.ping",
            "system.schema",
            "system.status",
            "device.list",
            "telemetry.get",
            "mapping.start",
            "mapping.observe",
            "mapping.stop",
            "profile.list",
            "profile.read",
            "profile.save",
            "profile.import_jsm",
        ] {
            assert!(methods.contains(&expected), "Missing {expected} in schema");
        }
    }

    #[test]
    fn profile_save_enforces_revision_and_validates_toml() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::open(tmp.path().to_owned()).unwrap();
        let (_, toml_text, rev, _) = read_profile_with_revision(&store, "keyboard").unwrap();
        assert_eq!(rev.len(), 64);

        // Missing expectedRevision without force fails when not dryRun
        let missing_rev = ProfileSaveParams {
            id: "keyboard".into(),
            toml: Some(toml_text.clone()),
            profile: None,
            expected_revision: None,
            force: false,
            dry_run: false,
        };
        assert_eq!(
            prepare_profile_save(&store, &missing_rev).err().unwrap().code,
            "INVALID_PARAMS"
        );

        // Stale expectedRevision fails with REVISION_CONFLICT
        let stale_rev = ProfileSaveParams {
            id: "keyboard".into(),
            toml: Some(toml_text.clone()),
            profile: None,
            expected_revision: Some("0".repeat(64)),
            force: false,
            dry_run: false,
        };
        assert_eq!(
            prepare_profile_save(&store, &stale_rev).err().unwrap().code,
            "REVISION_CONFLICT"
        );

        // Matching expectedRevision succeeds
        let good = ProfileSaveParams {
            id: "keyboard".into(),
            toml: Some(toml_text.clone()),
            profile: None,
            expected_revision: Some(rev.clone()),
            force: false,
            dry_run: false,
        };
        let prepared = prepare_profile_save(&store, &good).unwrap();
        assert!(prepared.revision_matches);

        // Dry run reports mismatch cleanly without failing
        let dry_mismatch = ProfileSaveParams {
            id: "keyboard".into(),
            toml: Some(toml_text),
            profile: None,
            expected_revision: Some("f".repeat(64)),
            force: false,
            dry_run: true,
        };
        let dry = prepare_profile_save(&store, &dry_mismatch).unwrap();
        assert!(!dry.revision_matches);

        // Invalid TOML is rejected before writing
        let invalid = ProfileSaveParams {
            id: "keyboard".into(),
            toml: Some("not = [valid toml".into()),
            profile: None,
            expected_revision: Some(rev),
            force: false,
            dry_run: true,
        };
        assert_eq!(
            prepare_profile_save(&store, &invalid).err().unwrap().code,
            "VALIDATION_ERROR"
        );
    }

    #[test]
    fn jsm_import_conversion_parses_standard_jsm_directives() {
        let files = vec![JsmFileInput {
            name: "test.txt".into(),
            text: "RESET_MAPPINGS\nREAL_WORLD_CALIBRATION = 45\nIN_GAME_SENS = 1\nMIN_GYRO_SENS = 2\nGYRO_OFF = L\nS = SPACE\n".into(),
        }];
        let (report, rendered) = convert_jsm_inputs(files, Some("Imported FPS".into())).unwrap();
        assert!(report.converted > 0);
        assert_eq!(report.profile.name, "Imported FPS");
        assert!(rendered.contains("Imported FPS"));
    }

    #[test]
    fn named_pipe_round_trip_and_clean_shutdown() {
        let token = generate_token();
        let session = current_session_id().unwrap();
        let pipe_name = pipe_name_for(&token, session).unwrap();
        let handler: Arc<dyn Fn(RpcRequest) -> RpcResponse + Send + Sync> =
            Arc::new(|req| match req.method.as_str() {
                "system.ping" => RpcResponse::ok(req.id, system_ping()),
                other => RpcResponse::err(
                    req.id,
                    "METHOD_NOT_FOUND",
                    format!("Unknown automation method '{other}'"),
                ),
            });
        let server = PipeServer::start(pipe_name.clone(), handler).unwrap();

        let send = |line: &str| -> RpcResponse {
            let mut pipe = fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(&pipe_name)
                .unwrap();
            pipe.write_all(line.as_bytes()).unwrap();
            pipe.write_all(b"\r\n").unwrap();
            pipe.flush().unwrap();
            let mut reader = BufReader::new(pipe);
            let mut reply = String::new();
            reader.read_line(&mut reply).unwrap();
            serde_json::from_str(&reply).unwrap()
        };

        let ping = send(r#"{"protocolVersion":1,"id":"ping-1","method":"system.ping","params":{}}"#);
        assert!(ping.ok);
        assert_eq!(ping.id, "ping-1");
        assert_eq!(ping.result.unwrap()["pong"], true);

        let unknown = send(r#"{"protocolVersion":1,"id":"bad-1","method":"shell.exec"}"#);
        assert!(!unknown.ok);
        assert_eq!(unknown.id, "bad-1");
        assert_eq!(unknown.error.unwrap().code, "METHOD_NOT_FOUND");

        server.close();
        // Verify pipe is released after shutdown.
        assert!(fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&pipe_name)
            .is_err());
    }
}
