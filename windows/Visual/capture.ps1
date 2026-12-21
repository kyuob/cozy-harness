# CI only. Keep the Store app, WebView, assets and sidecar unchanged.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($env:COZY_RUNNER -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') { throw 'Requires hosted Windows' }
$driver = Join-Path $env:RUNNER_TEMP 'visual-driver'
dotnet publish windows/Visual/Visual.csproj -c Release -r win-x64 --self-contained -o $driver
if ($LASTEXITCODE -ne 0) { throw 'Driver compilation failed' }
foreach ($suffix in @('exe','dll','runtimeconfig.json','deps.json')) {
    Copy-Item -LiteralPath "$driver/Visual.$suffix" -Destination candidate
}
foreach ($dep in @('Microsoft.Windows.SDK.NET.dll','WinRT.Runtime.dll')) {
    if (Test-Path "candidate/$dep") { throw 'QA dependency collision' }
    Copy-Item -LiteralPath "$driver/$dep" -Destination candidate
}
$profileDir = Join-Path $env:LOCALAPPDATA 'CozyHarness.Store'
foreach ($lang in @('ko','en')) {
    # The probe refused a pre-existing profile. Never reuse a browser or preferences.
    if (Test-Path $profileDir) {
        Start-Sleep -Seconds 2
        Move-Item -LiteralPath $profileDir -Destination (Join-Path $env:RUNNER_TEMP "before-$lang")
    }
    & ./candidate/Visual.exe $lang
    if ($LASTEXITCODE -ne 0) { throw "Capture failed for $lang" }
}
