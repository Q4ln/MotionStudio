Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Path $PSScriptRoot -Parent
$cliPath = Join-Path $repoRoot 'motion-studio-cli.ps1'

. $cliPath -ParserLibraryMode

function Assert-True {
    param([bool]$Condition, [string]$Message)
    if (-not $Condition) {
        throw "Assertion failed: $Message"
    }
}

function Assert-Equal {
    param($Actual, $Expected, [string]$Message)
    if ($Actual -ne $Expected) {
        throw "Assertion failed ($Message): expected '$Expected', got '$Actual'"
    }
}

function Assert-Throws {
    param([scriptblock]$Action, [string]$ExpectedPattern, [string]$Message)
    $threw = $false
    try {
        & $Action
    } catch {
        $threw = $true
        if ($ExpectedPattern -and ($_.Exception.Message -notmatch $ExpectedPattern)) {
            throw "Assertion failed ($Message): exception '$($_.Exception.Message)' did not match /$ExpectedPattern/"
        }
    }
    if (-not $threw) {
        throw "Assertion failed ($Message): expected exception matching /$ExpectedPattern/, but succeeded"
    }
}

$passed = 0
function Run-Test {
    param([string]$Name, [scriptblock]$Body)
    & $Body
    $script:passed++
    Write-Host "PASS: $Name"
}

Run-Test 'Token validation and pipe naming' {
    $goodToken = ('a' * 32) + ('0123456789abcdef' * 2)
    Assert-True (Test-MotionStudioToken -Token $goodToken) 'valid 64-hex token'
    Assert-True (-not (Test-MotionStudioToken -Token ($goodToken.ToUpper()))) 'uppercase rejected'
    Assert-True (-not (Test-MotionStudioToken -Token 'short')) 'short token rejected'
    Assert-True (-not (Test-MotionStudioToken -Token $null)) 'null token rejected'

    $pipeName = Get-MotionStudioPipeName -Token $goodToken -SessionId 7
    Assert-Equal $pipeName "MotionStudio.Automation.v1.$goodToken.7" 'pipe name format'
}

Run-Test 'Data directory and portable exe discovery' {
    $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("ms-cli-test-" + [Guid]::NewGuid().ToString('N'))
    $null = New-Item -ItemType Directory -Path $tmp -Force
    $oldEnv = $env:MOTION_STUDIO_DATA_DIR
    try {
        $env:MOTION_STUDIO_DATA_DIR = $null
        Set-Content -LiteralPath (Join-Path $tmp 'portable.flag') -Value 'Motion Studio Portable'
        Set-Content -LiteralPath (Join-Path $tmp 'Motion Studio.exe') -Value 'stub'

        $portableDir = Resolve-MotionStudioDataDir -ScriptRoot $tmp
        Assert-Equal $portableDir (Join-Path $tmp 'Data\Studio') 'portable sibling resolution'

        $exe = Resolve-MotionStudioExe -ResolvedDataDir $portableDir -ScriptRoot $tmp
        Assert-Equal $exe (Join-Path $tmp 'Motion Studio.exe') 'portable exe discovery'

        $override = Join-Path $tmp 'CustomData'
        $env:MOTION_STUDIO_DATA_DIR = $override
        Assert-Equal (Resolve-MotionStudioDataDir -ScriptRoot $tmp) $override 'env var precedence'

        $explicit = Join-Path $tmp 'ExplicitData'
        Assert-Equal (Resolve-MotionStudioDataDir -ExplicitDataDir $explicit -ScriptRoot $tmp) $explicit 'explicit param precedence'
    } finally {
        $env:MOTION_STUDIO_DATA_DIR = $oldEnv
        Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Run-Test 'ParamsJson and ParamsBase64 preserve single-element arrays and collapse newlines' {
    Assert-Equal (ConvertTo-CompactJsonObjectText) '{}' 'empty params default'

    $multiLine = @"
{
  "name": "My Game",
  "files": [
    {
      "name": "Gaming Mouse.txt",
      "text": "RESET_MAPPINGS\nS = SPACE"
    }
  ]
}
"@
    $compact = ConvertTo-CompactJsonObjectText -RawParamsJson $multiLine
    Assert-True (-not $compact.Contains("`n")) 'no raw newline in NDJSON payload'
    Assert-True ($compact.Contains('"files":[{"name":"Gaming Mouse.txt","text":"RESET_MAPPINGS\nS = SPACE"}]')) 'single-element array and string escapes preserved verbatim'

    $b64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($multiLine))
    $fromB64 = ConvertTo-CompactJsonObjectText -RawParamsBase64 $b64
    Assert-Equal $fromB64 $compact 'ParamsBase64 matches ParamsJson'

    Assert-Throws { ConvertTo-CompactJsonObjectText -RawParamsJson '{}' -RawParamsBase64 $b64 } 'only one' 'rejects both ParamsJson and ParamsBase64'
    Assert-Throws { ConvertTo-CompactJsonObjectText -RawParamsJson '[1,2,3]' } 'JSON object' 'rejects array params'
    Assert-Throws { ConvertTo-CompactJsonObjectText -RawParamsJson '{broken' } 'JSON' 'rejects malformed JSON'
}

Run-Test 'Request envelope creation and response validation' {
    $env1 = New-MotionStudioRequestEnvelope -RpcMethod 'system.ping' -CompactParamsJson '{}' -RequestId 'test123'
    Assert-Equal $env1.Id 'test123' 'request id'
    Assert-Equal $env1.Line '{"protocolVersion":1,"id":"test123","method":"system.ping","params":{}}' 'request json'

    $validResp = '{"protocolVersion":1,"id":"test123","ok":true,"result":{"pong":true},"error":null}'
    $parsed = Assert-MotionStudioResponseEnvelope -RawResponseLine $validResp -ExpectedId 'test123'
    Assert-True $parsed.ok 'parsed ok'
    Assert-True $parsed.result.pong 'parsed pong'

    Assert-Throws { Assert-MotionStudioResponseEnvelope -RawResponseLine '{"protocolVersion":1,"id":"wrong","ok":true}' -ExpectedId 'test123' } 'mismatch' 'rejects mismatched id'
    Assert-Throws { Assert-MotionStudioResponseEnvelope -RawResponseLine '{"protocolVersion":2,"id":"test123","ok":true}' -ExpectedId 'test123' } 'protocolVersion' 'rejects wrong protocolVersion'
}

Run-Test 'Live Windows named-pipe round-trip via NamedPipeClientStream and full CLI' {
    $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("ms-cli-live-" + [Guid]::NewGuid().ToString('N'))
    $null = New-Item -ItemType Directory -Path $tmp -Force
    $token = ([Guid]::NewGuid().ToString('N') + [Guid]::NewGuid().ToString('N')).ToLowerInvariant()
    [System.IO.File]::WriteAllText((Join-Path $tmp '.automation-token'), "$token`n", (New-Object System.Text.UTF8Encoding($false)))
    $pipeName = Get-MotionStudioPipeName -Token $token

    $serverJob = [PowerShell]::Create()
    [void]$serverJob.AddScript({
        param($PipeName)
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        $results = New-Object System.Collections.Generic.List[string]
        for ($i = 0; $i -lt 2; $i++) {
            $serverPipe = New-Object System.IO.Pipes.NamedPipeServerStream(
                $PipeName,
                [System.IO.Pipes.PipeDirection]::InOut,
                1,
                [System.IO.Pipes.PipeTransmissionMode]::Byte,
                [System.IO.Pipes.PipeOptions]::Asynchronous
            )
            try {
                if (-not $serverPipe.WaitForConnectionAsync().Wait(10000)) {
                    throw "Mock server timed out waiting for connection $i"
                }
                $reader = New-Object System.IO.StreamReader($serverPipe, $utf8NoBom, $false, 4096, $true)
                $line = $reader.ReadLine()
                $results.Add($line)
                $reqObj = ConvertFrom-Json -InputObject $line
                $reply = if ($reqObj.method -eq 'system.ping') {
                    "{`"protocolVersion`":1,`"id`":`"$($reqObj.id)`",`"ok`":true,`"result`":{`"pong`":true},`"error`":null}"
                } else {
                    "{`"protocolVersion`":1,`"id`":`"$($reqObj.id)`",`"ok`":false,`"result`":null,`"error`":{`"code`":`"METHOD_NOT_FOUND`",`"message`":`"Unknown`"}}"
                }
                $writer = New-Object System.IO.StreamWriter($serverPipe, $utf8NoBom, 4096, $true)
                $writer.NewLine = "`n"
                $writer.WriteLine($reply)
                $writer.Flush()
                $writer.Dispose()
                $serverPipe.WaitForPipeDrain()
                $reader.Dispose()
            } finally {
                $serverPipe.Dispose()
            }
        }
        return $results.ToArray()
    }).AddArgument($pipeName)
    $asyncServer = $serverJob.BeginInvoke()

    try {
        Start-Sleep -Milliseconds 150

        # 1. End-to-end CLI success (exit 0)
        $okJson = & powershell -NoProfile -ExecutionPolicy Bypass -File $cliPath system.ping -DataDir $tmp -NoStartApp
        $okExit = $LASTEXITCODE
        Assert-Equal $okExit 0 'CLI returns exit code 0 on ok=true'
        $okParsed = ConvertFrom-Json -InputObject ($okJson -join "`n")
        Assert-True $okParsed.ok 'CLI ok response'
        Assert-True $okParsed.result.pong 'CLI pong result'

        # 2. End-to-end CLI error (exit 1)
        $errJson = & powershell -NoProfile -ExecutionPolicy Bypass -File $cliPath unknown.method -DataDir $tmp -NoStartApp -Pretty
        $errExit = $LASTEXITCODE
        Assert-Equal $errExit 1 'CLI returns exit code 1 on ok=false'
        $errParsed = ConvertFrom-Json -InputObject ($errJson -join "`n")
        Assert-True (-not $errParsed.ok) 'CLI error response ok=false'
        Assert-Equal $errParsed.error.code 'METHOD_NOT_FOUND' 'CLI error code preserved'

        $receivedLines = $serverJob.EndInvoke($asyncServer)
        if ($serverJob.Streams.Error.Count -gt 0) {
            throw "Mock server error: $($serverJob.Streams.Error[0].Exception.Message)"
        }
        Assert-Equal $receivedLines.Count 2 'mock server handled both requests'
    } finally {
        $serverJob.Dispose()
        Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Write-Host "All $passed Motion Studio CLI tests passed."
