$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)
if (-not $env:APP_VERSION) { $env:APP_VERSION = "0.1.0" }
python -m PyInstaller --noconfirm --workpath build/pyinstaller gui.spec
if ($LASTEXITCODE) { throw "PyInstaller failed" }

function Sign-MutualsBinary([string]$Target) {
    if (-not $env:WINDOWS_CERTIFICATE) { return }
    $certificate = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new(
        [Convert]::FromBase64String($env:WINDOWS_CERTIFICATE), $env:WINDOWS_CERTIFICATE_PASSWORD)
    $signature = Set-AuthenticodeSignature -FilePath $Target -Certificate $certificate -HashAlgorithm SHA256 -TimestampServer "http://timestamp.digicert.com"
    if ($signature.Status -ne "Valid") { throw "Invalid signature for $Target" }
}
Sign-MutualsBinary "dist/Mutuals/Mutuals.exe"
$runtime = "build/MicrosoftEdgeWebview2Setup.exe"
Invoke-WebRequest -Uri "https://go.microsoft.com/fwlink/p/?LinkId=2124703" -OutFile $runtime
$signature = Get-AuthenticodeSignature $runtime
if ($signature.Status -ne "Valid" -or $signature.SignerCertificate.Subject -notmatch "O=Microsoft Corporation,") {
    throw "WebView2 bootstrapper did not pass signature verification"
}
function Find-InnoCompiler {
    foreach ($version in 7, 6) {
        foreach ($root in $env:ProgramFiles, ${env:ProgramFiles(x86)}, "$env:LOCALAPPDATA/Programs") {
            $candidate = Join-Path $root "Inno Setup $version/ISCC.exe"
            if (Test-Path $candidate) { return $candidate }
        }
    }
}
$compiler = Find-InnoCompiler
if (-not $compiler -and $env:CI) {
    choco install innosetup --yes --no-progress
    $compiler = Find-InnoCompiler
}
if (-not $compiler) { throw "Install Inno Setup 6 or 7 to build the Windows installer." }
& $compiler "scripts/windows.iss"
if ($LASTEXITCODE) { throw "Installer compilation failed" }
$installer = "dist/Mutuals-Windows-x64-Setup.exe"
Sign-MutualsBinary $installer
if ($env:CI) {
    $result = Start-Process $installer -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART" -Wait -PassThru
    if ($result.ExitCode) { throw "Installer smoke test failed" }
    $app = Join-Path $env:LOCALAPPDATA "Programs/Mutuals/Mutuals.exe"
    foreach ($argument in "--smoke-test", "--verify-ui") {
        $result = Start-Process $app -ArgumentList $argument -PassThru
        $null = $result.Handle  # Without this, ExitCode stays empty.
        if (-not $result.WaitForExit(120000)) {
            # An app without a console shows errors in a box that waits for a click.
            $result.Refresh()
            $title = $result.MainWindowTitle
            Stop-Process $result
            throw "App did not finish $argument. Its window says: '$title'"
        }
        if ($result.ExitCode) { throw "App failed $argument" }
    }
}
