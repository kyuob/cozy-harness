# Runs only on a disposable hosted runner. Never use an existing desktop profile.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$os = Get-CimInstance Win32_OperatingSystem
$arch = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture
$interactive = [Environment]::UserInteractive
Write-Output "$($os.Caption) build $($os.BuildNumber) $arch interactive=$interactive"
if ($env:COZY_RUNNER -ne 'github-hosted' -or $os.ProductType -ne 1 -or
    [int]$os.BuildNumber -lt 22000 -or $arch -ne 'Arm64') { throw 'Expected hosted Windows 11 ARM64' }
$profileDir = Join-Path $env:LOCALAPPDATA 'CozyHarness.Store'
if (Test-Path $profileDir) { throw 'Refusing an existing profile' }
$app = (Resolve-Path candidate/CozyHarness.exe).Path
foreach ($name in @('CozyHarness.exe','CozyService.exe')) {
    $stream = [IO.File]::OpenRead((Join-Path $pwd "candidate/$name"))
    $reader = [IO.BinaryReader]::new($stream)
    try {
        $stream.Position = 60
        $stream.Position = $reader.ReadInt32()
        if ($reader.ReadUInt32() -ne 0x4550 -or $reader.ReadUInt16() -ne 0x8664) { throw "Expected x64 $name" }
        Write-Output "PASS AMD64 PE $name"
    } finally { $reader.Dispose() }
}
foreach ($flag in @('--verify-install','--self-test')) {
    $test = Start-Process -FilePath $app -ArgumentList $flag -PassThru
    try {
        if (!$test.WaitForExit(90000)) { $test.Kill($true); throw "Timeout $flag" }
        if ($test.ExitCode -ne 0) { throw "Failed $flag with exit $($test.ExitCode)" }
        Write-Output "PASS x64 $flag (unpacked, not installed)"
    } finally { $test.Dispose() }
}
if (!$interactive) { throw 'No interactive session' }
$null = New-Item -ItemType Directory -Path $profileDir -Force
'{"Started":true,"Providers":[],"Wsl":"","Automatic":false}' |
    Set-Content -LiteralPath (Join-Path $profileDir 'preferences.json') -Encoding utf8NoBOM
$hostApp = Start-Process -FilePath $app -PassThru
try {
    for ($i=0; $i -lt 45; $i++) {
        Start-Sleep -Seconds 1
        $hostApp.Refresh()
        if ($hostApp.HasExited) { throw "App exited with $($hostApp.ExitCode)" }
        $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($hostApp.Id)" -Property Name |
            ForEach-Object { $_.Name })
        if ($hostApp.MainWindowHandle -ne 0 -and $hostApp.Responding -and
            'CozyService.exe' -in $children -and 'msedgewebview2.exe' -in $children) {
            Write-Output 'PASS responsive WPF window and child service + WebView2 in demo mode'
            return
        }
    }
    throw "Startup timeout (window=$($hostApp.MainWindowHandle -ne 0), service=$('CozyService.exe' -in $children), webview=$('msedgewebview2.exe' -in $children))"
} finally {
    if (!$hostApp.HasExited) { $hostApp.Kill($true); $hostApp.WaitForExit(10000) | Out-Null }
    $hostApp.Dispose()
}
