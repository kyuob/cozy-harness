# Windows SDK build only. No app registration, signing, publishing or live agent calls.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Join-Path $PSScriptRoot '../out/store'
$staged = Join-Path $root 'app'
$package = Join-Path $root 'CozyHarness-x64.msix'
$unpacked = Join-Path $root 'unpacked'
if ((Test-Path $package) -or (Test-Path $unpacked)) { throw 'Move the previous Store output aside first.' }
$kits = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Windows Kits\10\bin'
$sdk = Get-ChildItem -LiteralPath $kits -Directory |
    Where-Object { $_.Name -match '^10\.0\.\d+\.0$' -and (Test-Path (Join-Path $_.FullName 'x64\makeappx.exe')) } |
    Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
if (!$sdk) { throw 'Install the Windows SDK with MakeAppx.exe.' }
$tool = Join-Path $sdk.FullName 'x64\makeappx.exe'
& $tool pack /d $staged /p $package /h SHA256 /no
if ($LASTEXITCODE -ne 0) { throw 'MakeAppx pack failed.' }
& $tool unpack /p $package /d $unpacked /no
if ($LASTEXITCODE -ne 0) { throw 'MakeAppx unpack failed.' }
$manifest = [xml](Get-Content -LiteralPath (Join-Path $unpacked 'AppxManifest.xml') -Raw)
foreach ($file in @('CozyHarness.exe','CozyHarness.dll','CozyService.exe')) {
    $info = (Get-Item -LiteralPath (Join-Path $unpacked $file)).VersionInfo
    $version = [version]::new($info.ProductMajorPart, $info.ProductMinorPart, $info.ProductBuildPart, $info.ProductPrivatePart)
    if ($info.ProductName -cne 'Cozy Harness' -or $version -ne [version]$manifest.Package.Identity.Version) {
        throw "Wrong product metadata in $file"
    }
}
foreach ($flag in @('--verify-install', '--self-test')) {
    $proc = Start-Process -FilePath (Join-Path $unpacked 'CozyHarness.exe') -ArgumentList $flag -PassThru
    try {
        if (!$proc.WaitForExit(90000)) { $proc.Kill($true); throw "Timeout $flag" }
        if ($proc.ExitCode -ne 0) { throw "Failed $flag with exit $($proc.ExitCode)" }
        Write-Output "PASS unpacked host $flag"
    } finally { $proc.Dispose() }
}
