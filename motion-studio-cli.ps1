<#
.SYNOPSIS
    Local automation CLI for Motion Studio over its same-session Windows named-pipe JSON-RPC API.

.DESCRIPTION
    Communicates with a running Motion Studio instance (or launches it hidden via --tray unless
    -NoStartApp is specified) over \\.\pipe\MotionStudio.Automation.v1.<token>.<sessionId>.
    Uses no network ports, no elevated privileges, and no extra resident services.

.EXAMPLE
    .\motion-studio-cli.ps1 system.status -Pretty

.EXAMPLE
    .\motion-studio-cli.ps1 profile.read -ParamsJson '{"id":"keyboard"}' -Pretty

.EXAMPLE
    .\motion-studio-cli.ps1 mapping.observe -ParamsJson '{"profileId":"keyboard"}'
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [string]$Method = 'system.status',

    [string]$ParamsJson,

    [string]$ParamsBase64,

    [string]$DataDir,

    [string]$AppExe,

    [ValidateRange(500, 300000)]
    [int]$TimeoutMs = 15000,

    [switch]$NoStartApp,

    [switch]$Pretty,

    [switch]$ParserLibraryMode
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$script:ProtocolVersion = 1
$script:TokenFileName = '.automation-token'
$script:MaxMessageBytes = 1048576

function Test-MotionStudioToken {
    param([AllowNull()][string]$Token)
    if ([string]::IsNullOrEmpty($Token)) { return $false }
    return ($Token -cmatch '^[0-9a-f]{64}$')
}

function Resolve-MotionStudioDataDir {
    param(
        [string]$ExplicitDataDir,
        [string]$ExplicitAppExe,
        [string]$ScriptRoot = $PSScriptRoot
    )

    if (-not [string]::IsNullOrWhiteSpace($ExplicitDataDir)) {
        return [System.IO.Path]::GetFullPath($ExplicitDataDir.Trim())
    }

    if (-not [string]::IsNullOrWhiteSpace($env:MOTION_STUDIO_DATA_DIR)) {
        return [System.IO.Path]::GetFullPath($env:MOTION_STUDIO_DATA_DIR.Trim())
    }

    if (-not [string]::IsNullOrWhiteSpace($ExplicitAppExe)) {
        $exeDir = Split-Path -Path ([System.IO.Path]::GetFullPath($ExplicitAppExe)) -Parent
        if ($exeDir -and (Test-Path -LiteralPath (Join-Path $exeDir 'portable.flag') -PathType Leaf)) {
            return (Join-Path $exeDir 'Data\Studio')
        }
    }

    if (-not [string]::IsNullOrWhiteSpace($ScriptRoot)) {
        $portableFlag = Join-Path $ScriptRoot 'portable.flag'
        $portableData = Join-Path $ScriptRoot 'Data\Studio'
        $portableToken = Join-Path $portableData $script:TokenFileName
        if ((Test-Path -LiteralPath $portableFlag -PathType Leaf) -or (Test-Path -LiteralPath $portableToken -PathType Leaf)) {
            return [System.IO.Path]::GetFullPath($portableData)
        }
    }

    if (-not [string]::IsNullOrWhiteSpace($env:APPDATA)) {
        $installedData = Join-Path $env:APPDATA 'io.hotuns.motionstudio'
        if ((Test-Path -LiteralPath (Join-Path $installedData $script:TokenFileName) -PathType Leaf) -or
            (Test-Path -LiteralPath $installedData -PathType Container)) {
            return [System.IO.Path]::GetFullPath($installedData)
        }
    }

    if (-not [string]::IsNullOrWhiteSpace($ScriptRoot)) {
        $devData = Join-Path $ScriptRoot 'target\studio-dev-data\Studio'
        if (Test-Path -LiteralPath (Join-Path $devData $script:TokenFileName) -PathType Leaf) {
            return [System.IO.Path]::GetFullPath($devData)
        }
    }

    if (-not [string]::IsNullOrWhiteSpace($env:APPDATA)) {
        return [System.IO.Path]::GetFullPath((Join-Path $env:APPDATA 'io.hotuns.motionstudio'))
    }

    throw 'Unable to determine Motion Studio data directory; pass -DataDir explicitly.'
}

function Resolve-MotionStudioExe {
    param(
        [string]$ExplicitAppExe,
        [string]$ResolvedDataDir,
        [string]$ScriptRoot = $PSScriptRoot
    )

    if (-not [string]::IsNullOrWhiteSpace($ExplicitAppExe)) {
        $full = [System.IO.Path]::GetFullPath($ExplicitAppExe.Trim())
        if (Test-Path -LiteralPath $full -PathType Leaf) {
            return $full
        }
        throw "Specified -AppExe does not exist: $full"
    }

    $candidates = New-Object System.Collections.Generic.List[string]
    if (-not [string]::IsNullOrWhiteSpace($ScriptRoot)) {
        $candidates.Add((Join-Path $ScriptRoot 'Motion Studio.exe'))
    }
    if (-not [string]::IsNullOrWhiteSpace($ResolvedDataDir)) {
        $leaf = Split-Path -Path $ResolvedDataDir -Leaf
        $parent = Split-Path -Path $ResolvedDataDir -Parent
        if ($leaf -ieq 'Studio' -and $parent -and (Split-Path -Path $parent -Leaf) -ieq 'Data') {
            $portableRoot = Split-Path -Path $parent -Parent
            if ($portableRoot) {
                $candidates.Add((Join-Path $portableRoot 'Motion Studio.exe'))
            }
        }
    }
    if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
        $candidates.Add((Join-Path $env:LOCALAPPDATA 'Motion Studio\Motion Studio.exe'))
        $candidates.Add((Join-Path $env:LOCALAPPDATA 'Programs\Motion Studio\Motion Studio.exe'))
    }

    foreach ($candidate in $candidates) {
        if (-not [string]::IsNullOrWhiteSpace($candidate) -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            return [System.IO.Path]::GetFullPath($candidate)
        }
    }

    return $null
}

function Read-MotionStudioToken {
    param([Parameter(Mandatory = $true)][string]$ResolvedDataDir)

    $tokenPath = Join-Path $ResolvedDataDir $script:TokenFileName
    if (-not (Test-Path -LiteralPath $tokenPath -PathType Leaf)) {
        return $null
    }
    $item = Get-Item -LiteralPath $tokenPath -Force
    if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw "Refusing to read symlinked token file: $tokenPath"
    }
    $raw = [System.IO.File]::ReadAllText($tokenPath, [System.Text.Encoding]::UTF8).Trim()
    if (-not (Test-MotionStudioToken -Token $raw)) {
        throw "Invalid automation token format in $tokenPath"
    }
    return $raw
}

function Get-MotionStudioPipeName {
    param(
        [Parameter(Mandatory = $true)][string]$Token,
        [int]$SessionId = ([System.Diagnostics.Process]::GetCurrentProcess().SessionId)
    )

    if (-not (Test-MotionStudioToken -Token $Token)) {
        throw 'Invalid automation token.'
    }
    return "MotionStudio.Automation.v1.$Token.$SessionId"
}

function ConvertTo-CompactJsonObjectText {
    param(
        [string]$RawParamsJson,
        [string]$RawParamsBase64
    )

    $hasJson = -not [string]::IsNullOrWhiteSpace($RawParamsJson)
    $hasBase64 = -not [string]::IsNullOrWhiteSpace($RawParamsBase64)
    if ($hasJson -and $hasBase64) {
        throw 'Specify only one of -ParamsJson or -ParamsBase64, not both.'
    }
    if (-not $hasJson -and -not $hasBase64) {
        return '{}'
    }

    $jsonText = $RawParamsJson
    if ($hasBase64) {
        try {
            $bytes = [System.Convert]::FromBase64String($RawParamsBase64.Trim())
        } catch {
            throw "Invalid -ParamsBase64 value: $($_.Exception.Message)"
        }
        $jsonText = [System.Text.Encoding]::UTF8.GetString($bytes)
    }

    $trimmed = $jsonText.Trim()
    if (-not ($trimmed.StartsWith('{') -and $trimmed.EndsWith('}'))) {
        throw 'Parameters must be a JSON object ({...}).'
    }

    # Validate JSON syntax using PowerShell's parser without re-serializing (preserves single-element arrays in PS 5.1).
    try {
        $null = ConvertFrom-Json -InputObject $trimmed
    } catch {
        throw "Invalid JSON in parameters: $($_.Exception.Message)"
    }

    # Collapse unquoted whitespace/newlines so the NDJSON frame is guaranteed single-line.
    $sb = New-Object System.Text.StringBuilder($trimmed.Length)
    $inString = $false
    $escaped = $false
    for ($i = 0; $i -lt $trimmed.Length; $i++) {
        $ch = $trimmed[$i]
        if ($inString) {
            [void]$sb.Append($ch)
            if ($escaped) {
                $escaped = $false
            } elseif ($ch -eq '\') {
                $escaped = $true
            } elseif ($ch -eq '"') {
                $inString = $false
            }
        } else {
            if ($ch -eq '"') {
                $inString = $true
                [void]$sb.Append($ch)
            } elseif (-not [char]::IsWhiteSpace($ch)) {
                [void]$sb.Append($ch)
            }
        }
    }
    return $sb.ToString()
}

function New-MotionStudioRequestEnvelope {
    param(
        [Parameter(Mandatory = $true)][string]$RpcMethod,
        [string]$CompactParamsJson = '{}',
        [string]$RequestId
    )

    if ([string]::IsNullOrWhiteSpace($RpcMethod)) {
        throw 'Method name must not be empty.'
    }
    $id = if ([string]::IsNullOrWhiteSpace($RequestId)) {
        [System.Guid]::NewGuid().ToString('N')
    } else {
        $RequestId
    }
    $methodJson = ConvertTo-Json -InputObject $RpcMethod -Compress
    $idJson = ConvertTo-Json -InputObject $id -Compress
    $line = "{`"protocolVersion`":$($script:ProtocolVersion),`"id`":$idJson,`"method`":$methodJson,`"params`":$CompactParamsJson}"
    $byteCount = [System.Text.Encoding]::UTF8.GetByteCount($line)
    if ($byteCount -gt $script:MaxMessageBytes) {
        throw "Request exceeds maximum message size ($byteCount > $($script:MaxMessageBytes) bytes)."
    }
    return [PSCustomObject]@{
        Id   = $id
        Line = $line
    }
}

function Assert-MotionStudioResponseEnvelope {
    param(
        [Parameter(Mandatory = $true)][string]$RawResponseLine,
        [Parameter(Mandatory = $true)][string]$ExpectedId
    )

    if ([string]::IsNullOrWhiteSpace($RawResponseLine)) {
        throw 'Empty response received from Motion Studio automation pipe.'
    }
    try {
        $parsed = ConvertFrom-Json -InputObject $RawResponseLine
    } catch {
        throw "Malformed JSON response from Motion Studio: $($_.Exception.Message)"
    }
    if ($null -eq $parsed -or $parsed -isnot [PSCustomObject]) {
        throw 'Response envelope must be a JSON object.'
    }
    $props = @($parsed.PSObject.Properties | ForEach-Object { $_.Name })
    foreach ($required in @('protocolVersion', 'id', 'ok')) {
        if ($props -notcontains $required) {
            throw "Response envelope missing required field '$required'."
        }
    }
    if ([int]$parsed.protocolVersion -ne $script:ProtocolVersion) {
        throw "Unexpected protocolVersion '$($parsed.protocolVersion)' (expected $($script:ProtocolVersion))."
    }
    if ([string]$parsed.id -ne $ExpectedId) {
        throw "Response id mismatch: expected '$ExpectedId', got '$($parsed.id)'."
    }
    if ($parsed.ok -isnot [bool]) {
        throw "Response 'ok' field must be a boolean."
    }
    return $parsed
}

function Initialize-MotionStudioPipeClientType {
    if (-not ('MotionStudio.AutomationPipeClient' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Threading;
using Microsoft.Win32.SafeHandles;

namespace MotionStudio {
    public static class AutomationPipeClient {
        private const uint GENERIC_READ = 0x80000000u;
        private const uint GENERIC_WRITE = 0x40000000u;
        private const uint OPEN_EXISTING = 3u;
        private const uint SECURITY_SQOS_PRESENT = 0x00100000u; // SECURITY_ANONYMOUS (0)
        private const int ERROR_FILE_NOT_FOUND = 2;
        private const int ERROR_PIPE_BUSY = 231;

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern SafePipeHandle CreateFile(
            string lpFileName,
            uint dwDesiredAccess,
            uint dwShareMode,
            IntPtr lpSecurityAttributes,
            uint dwCreationDisposition,
            uint dwFlagsAndAttributes,
            IntPtr hTemplateFile);

        public static NamedPipeClientStream Open(string pipeName, int timeoutMs) {
            string path = @"\\.\pipe\" + pipeName;
            Stopwatch sw = Stopwatch.StartNew();
            int lastError = ERROR_FILE_NOT_FOUND;
            while (true) {
                SafePipeHandle handle = CreateFile(
                    path,
                    GENERIC_READ | GENERIC_WRITE,
                    0u,
                    IntPtr.Zero,
                    OPEN_EXISTING,
                    SECURITY_SQOS_PRESENT,
                    IntPtr.Zero);
                if (!handle.IsInvalid) {
                    return new NamedPipeClientStream(PipeDirection.InOut, false, true, handle);
                }
                lastError = Marshal.GetLastWin32Error();
                handle.Dispose();
                if (lastError != ERROR_FILE_NOT_FOUND && lastError != ERROR_PIPE_BUSY) {
                    throw new IOException("Unable to open pipe '" + pipeName + "': " + new Win32Exception(lastError).Message);
                }
                if (sw.ElapsedMilliseconds >= timeoutMs) {
                    throw new TimeoutException("Timed out connecting to Motion Studio pipe '" + pipeName + "' (Win32 error " + lastError + ").");
                }
                Thread.Sleep(25);
            }
        }
    }
}
'@
    }
}

function Invoke-MotionStudioPipeCall {
    param(
        [Parameter(Mandatory = $true)][string]$PipeName,
        [Parameter(Mandatory = $true)][string]$RequestLine,
        [Parameter(Mandatory = $true)][int]$ConnectTimeoutMs
    )

    Initialize-MotionStudioPipeClientType
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    $pipe = [MotionStudio.AutomationPipeClient]::Open($PipeName, $ConnectTimeoutMs)
    try {
        $writer = New-Object System.IO.StreamWriter($pipe, $utf8NoBom, 4096, $true)
        $writer.NewLine = "`n"
        $writer.WriteLine($RequestLine)
        $writer.Flush()
        $writer.Dispose()

        $reader = New-Object System.IO.StreamReader($pipe, $utf8NoBom, $false, 4096, $true)
        $line = $reader.ReadLine()
        $reader.Dispose()
        return $line
    } finally {
        $pipe.Dispose()
    }
}

function Format-MotionStudioJsonOutput {
    param(
        [Parameter(Mandatory = $true)][string]$RawLine,
        [switch]$PrettyPrint
    )

    if (-not $PrettyPrint) {
        return $RawLine
    }
    $obj = ConvertFrom-Json -InputObject $RawLine
    return (ConvertTo-Json -InputObject $obj -Depth 32)
}

function Write-ClientErrorJson {
    param(
        [Parameter(Mandatory = $true)][string]$RequestId,
        [Parameter(Mandatory = $true)][string]$Code,
        [Parameter(Mandatory = $true)][string]$Message,
        [switch]$PrettyPrint
    )

    $envelope = [ordered]@{
        protocolVersion = $script:ProtocolVersion
        id              = $RequestId
        ok              = $false
        result          = $null
        error           = [ordered]@{
            code    = $Code
            message = $Message
        }
    }
    if ($PrettyPrint) {
        return (ConvertTo-Json -InputObject $envelope -Depth 10)
    }
    return (ConvertTo-Json -InputObject $envelope -Depth 10 -Compress)
}

if ($ParserLibraryMode) {
    return
}

[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

$requestId = [System.Guid]::NewGuid().ToString('N')
try {
    $resolvedDataDir = Resolve-MotionStudioDataDir -ExplicitDataDir $DataDir -ExplicitAppExe $AppExe
    $compactParams = ConvertTo-CompactJsonObjectText -RawParamsJson $ParamsJson -RawParamsBase64 $ParamsBase64
    $envelope = New-MotionStudioRequestEnvelope -RpcMethod $Method -CompactParamsJson $compactParams -RequestId $requestId
    $requestId = $envelope.Id

    $deadline = [System.Diagnostics.Stopwatch]::StartNew()
    $startedApp = $false
    $rawResponse = $null
    $lastError = $null

    while ($true) {
        $remaining = $TimeoutMs - [int]$deadline.ElapsedMilliseconds
        $token = Read-MotionStudioToken -ResolvedDataDir $resolvedDataDir

        if ($null -ne $token) {
            $pipeName = Get-MotionStudioPipeName -Token $token
            $attemptTimeout = [Math]::Max(200, [Math]::Min(1500, $remaining))
            try {
                $rawResponse = Invoke-MotionStudioPipeCall -PipeName $pipeName -RequestLine $envelope.Line -ConnectTimeoutMs $attemptTimeout
                break
            } catch [System.TimeoutException], [System.IO.IOException] {
                $lastError = $_.Exception.Message
            }
        } else {
            $lastError = "Automation token not found in $resolvedDataDir"
        }

        if (-not $startedApp -and -not $NoStartApp) {
            $exe = Resolve-MotionStudioExe -ExplicitAppExe $AppExe -ResolvedDataDir $resolvedDataDir
            if ($null -eq $exe) {
                throw "Motion Studio is not running and Motion Studio.exe could not be located (pass -AppExe or start Motion Studio manually). Last error: $lastError"
            }
            $startedApp = $true
            $null = Start-Process -FilePath $exe -ArgumentList '--tray' -WindowStyle Hidden
        } elseif ($NoStartApp) {
            throw "Motion Studio automation pipe is unavailable (-NoStartApp set). Last error: $lastError"
        }

        if ($deadline.ElapsedMilliseconds -ge $TimeoutMs) {
            throw "Timed out after ${TimeoutMs}ms waiting for Motion Studio automation pipe. Last error: $lastError"
        }
        Start-Sleep -Milliseconds 150
    }

    $parsed = Assert-MotionStudioResponseEnvelope -RawResponseLine $rawResponse -ExpectedId $envelope.Id
    Write-Output (Format-MotionStudioJsonOutput -RawLine $rawResponse -PrettyPrint:$Pretty)
    if ($parsed.ok) {
        exit 0
    }
    exit 1
} catch {
    Write-Output (Write-ClientErrorJson -RequestId $requestId -Code 'CLIENT_ERROR' -Message $_.Exception.Message -PrettyPrint:$Pretty)
    exit 1
}
