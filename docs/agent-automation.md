# Motion Studio Local Agent Automation API

This fork adds a local, same-session Windows named-pipe JSON-RPC API and PowerShell CLI (`motion-studio-cli.ps1`) so AI coding agents and local scripts can inspect controllers, read live telemetry, manage and validate profiles, import JoyShockMapper configs, and start/observe/stop mapping safely.

## Security & Transport

- **Transport:** Local Windows named pipe (`\\.\pipe\MotionStudio.Automation.v1.<token>.<sessionId>`) with `reject_remote_clients(true)` and anonymous client impersonation (`SECURITY_SQOS_PRESENT | SECURITY_ANONYMOUS`).
- **Authentication:** 256-bit random lowercase hex token stored in `<data_dir>\.automation-token` (where `<data_dir>` is `Data\Studio` in Portable mode, `%APPDATA%\io.hotuns.motionstudio` in Installed mode, or `MOTION_STUDIO_DATA_DIR`).
- **Zero network / zero elevation:** No TCP/HTTP port is opened, no admin rights are required, and no extra daemon runs.
- **Strict allowlist:** No arbitrary shell execution, no driver/HidHide installation or mutation, no cloud sharing, and no arbitrary filesystem path access.
- **Optimistic concurrency:** Overwriting or deleting an existing profile requires `expectedRevision` (SHA-256 hex digest from `profile.read` / `profile.list`) or explicit `force: true`. Write methods also support `dryRun: true`.

## Framing

Single-line UTF-8 JSON (NDJSON, max 1 MiB per message), one request per connection:

Request:
```json
{"protocolVersion":1,"id":"req-1","method":"system.status","params":{}}
```

Response:
```json
{"protocolVersion":1,"id":"req-1","ok":true,"result":{},"error":null}
```

## CLI Usage (`motion-studio-cli.ps1`)

If Motion Studio is not already running, the CLI launches `Motion Studio.exe --tray` hidden unless `-NoStartApp` is specified.

```powershell
# Inspect system state and discover all supported methods
.\motion-studio-cli.ps1 system.status -Pretty
.\motion-studio-cli.ps1 system.schema -Pretty

# List controllers and trigger a scan
.\motion-studio-cli.ps1 device.list -Pretty
.\motion-studio-cli.ps1 device.scan -Pretty

# Observe controller inputs safely (no key/mouse/gamepad emission) and read telemetry
.\motion-studio-cli.ps1 mapping.observe -ParamsJson '{"profileId":"keyboard"}' -Pretty
.\motion-studio-cli.ps1 telemetry.get -Pretty

# Start / stop mapping
.\motion-studio-cli.ps1 mapping.start -ParamsJson '{"profileId":"keyboard"}' -Pretty
.\motion-studio-cli.ps1 mapping.stop -Pretty

# Read, validate (dryRun), and save a profile with optimistic concurrency
.\motion-studio-cli.ps1 profile.list -Pretty
.\motion-studio-cli.ps1 profile.read -ParamsJson '{"id":"keyboard"}' -Pretty
.\motion-studio-cli.ps1 profile.save -ParamsJson '{"id":"keyboard","toml":"...","expectedRevision":"<sha256>","dryRun":true}' -Pretty

# Import JoyShockMapper text files (preview first with dryRun=true)
.\motion-studio-cli.ps1 profile.import_jsm -ParamsJson '{"name":"My FPS","files":[{"name":"Gaming Mouse.txt","text":"RESET_MAPPINGS\nMIN_GYRO_SENS = 2\n"}],"dryRun":true}' -Pretty
```

### CLI Options

- `-Method <name>`: RPC method (default: `system.status`).
- `-ParamsJson <json>`: JSON object string for `params`.
- `-ParamsBase64 <base64>`: Base64-encoded UTF-8 JSON object string (handy for multiline TOML/JSM payloads without shell escaping issues).
- `-DataDir <path>`: Override automatic Portable / Installed / `MOTION_STUDIO_DATA_DIR` discovery.
- `-AppExe <path>`: Override `Motion Studio.exe` auto-discovery.
- `-TimeoutMs <ms>`: Total timeout waiting for app launch and pipe connect (default: `15000`).
- `-NoStartApp`: Fail immediately instead of launching `Motion Studio.exe --tray` when not running.
- `-Pretty`: Pretty-print JSON output.

## Supported Methods

| Method | Mutating | Summary |
| --- | --- | --- |
| `system.ping` | No | Connectivity check (`pong`, `protocolVersion`, `appVersion`, `pid`) |
| `system.schema` | No | Machine-readable schema, transport details, and safety metadata |
| `system.status` | No | Layout, data dir, engine readiness, selected profile/device, mapping state |
| `device.list` | No | Detected SDL controllers and active/selected device paths |
| `device.scan` | Yes | Rescan SDL controllers |
| `telemetry.get` | No | Live buttons, `pressedButtons`, sticks, triggers, gyro, orientation, active layers, mapping status, stats |
| `diagnostics.get` | No | Diagnostic snapshot, logs, and stick precision summary |
| `mapping.get` | No | Current mapping/observation status |
| `mapping.start` | Yes | Start mapping (`profileId?`, `devicePath?`, `emit?`, `remember?`) |
| `mapping.observe` | Yes | Start non-emitting observation mode (`profileId?`, `devicePath?`) |
| `mapping.stop` | Yes | Stop mapping/observation and release outputs |
| `mapping.recover` | Yes | Restart the `motion-engine` worker into standby |
| `profile.list` | No | List profiles with SHA-256 revisions, game groupings, warnings |
| `profile.active` | No | Full TOML + JSON for selected and running profiles |
| `profile.read` | No | Read profile by `id` or exact `name` |
| `profile.create` | Yes | Create profile from template (`blank`, `gyro`, `keyboard`, `shooter`, `adventure`, `gamepad`, `dualsense`, `gyro-gamepad`, `cursor`); supports `dryRun` |
| `profile.activate` | Yes | Select profile and hot-apply if mapping is active |
| `profile.save` | Yes | Validate & save TOML or JSON profile (`expectedRevision` or `force`, supports `dryRun`) |
| `profile.delete` | Yes | Delete inactive profile (`expectedRevision` or `force`, supports `dryRun`) |
| `profile.import_jsm` | Yes | Convert JSM text files into a Studio profile (supports `dryRun`) |
| `calibration.calibrate` | Yes | Run stationary gyro bias calibration |
| `calibration.reset_pose` | Yes | Reset sensor orientation pose |
| `calibration.reset_filters` | Yes | Reset motion filter state |
| `settings.get` | No | Read non-secret settings and SHA-256 revision |
| `filter.list` | No | List locally stored custom filter definitions |
