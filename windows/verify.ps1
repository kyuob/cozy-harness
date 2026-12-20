# Diagnostics only. No installation, registration, agent invocation or signing.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Join-Path $PSScriptRoot 'out'
$app = Join-Path $root 'app/CozyHarness.exe'
$setup = Join-Path $root 'installer/CozySetup.exe'
$service = Join-Path $root 'app/CozyService.exe'
$props = [xml](Get-Content -Raw (Join-Path $PSScriptRoot 'Directory.Build.props'))
$version = $props.SelectSingleNode('/Project/PropertyGroup/Version').InnerText
$numeric = [version]($version.Split('-')[0] + '.0')
foreach ($file in @($app, $setup, $service, (Join-Path $root 'app/CozyHarness.dll'))) {
    $meta = (Get-Item -LiteralPath $file).VersionInfo
    $found = [version]::new($meta.ProductMajorPart,$meta.ProductMinorPart,$meta.ProductBuildPart,$meta.ProductPrivatePart)
    if ($meta.ProductName -cne 'Cozy Harness' -or $found -ne $numeric) {
        throw "Unexpected product metadata for $file ($($meta.ProductName), $found)"
    }
    if ($file -ne $service -and $meta.ProductVersion -cne $version) {
        throw "Unexpected product version for $file"
    }
}
if ((Get-Item -LiteralPath $setup).VersionInfo.OriginalFilename -cne 'CozySetup.dll') {
    throw 'Unexpected installer identity'
}
function Invoke-CozyCheck([string]$Executable,[string]$Flag) {
    $log = New-TemporaryFile
    $proc = Start-Process -FilePath $Executable -ArgumentList $Flag -PassThru -RedirectStandardError $log.FullName
    try {
        if (-not $proc.WaitForExit(90000)) {
            $proc.Kill($true)
            throw "Timed out $Flag"
        }
        if ($proc.ExitCode -ne 0) { throw "Failed $Flag with exit $($proc.ExitCode) $(Get-Content -Raw $log.FullName)" }
        Write-Output "PASS $Flag"
    } finally { $proc.Dispose(); Remove-Item -LiteralPath $log.FullName -Force }
}
Invoke-CozyCheck $setup '--check-package'
Invoke-CozyCheck $app '--verify-install'
Invoke-CozyCheck $app '--self-test'
