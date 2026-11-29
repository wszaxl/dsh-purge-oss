param(
  [ValidateSet("web", "desktop")]
  [string]$Profile = "web"
)

$ErrorActionPreference = "Stop"
$package = Join-Path $PSScriptRoot "dsh-purge-__VERSION__.tgz"
$expectedSha256 = "__SHA256__"

if (-not (Test-Path $package)) {
  throw "Package not found: $package"
}

$actualSha256 = (Get-FileHash -Algorithm SHA256 -Path $package).Hash.ToLowerInvariant()
if ($actualSha256 -ne $expectedSha256) {
  throw "SHA-256 mismatch. Expected $expectedSha256, got $actualSha256"
}

$dsh = Get-Command dsh -ErrorAction SilentlyContinue
if (-not $dsh) {
  throw "The official 'dsh' command was not found on PATH. Install DeepSeek Harness first, then run this installer again."
}

$temp = Join-Path ([System.IO.Path]::GetTempPath()) ("dsh-purge-install-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $temp | Out-Null

$systemTar = Join-Path $env:SystemRoot "System32\tar.exe"
$tarCommand = if (Test-Path $systemTar) { $systemTar } else { "tar" }

try {
  & $tarCommand -xzf $package -C $temp
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to extract $package"
  }

  $packageRoot = Join-Path $temp "package"
  if (-not (Test-Path (Join-Path $packageRoot "package.json"))) {
    throw "The npm tarball does not contain the expected package root."
  }

  Write-Host "Installing dsh-purge __VERSION__ into the '$Profile' profile..."
  & $dsh.Source plugin --profile $Profile add $packageRoot
  if ($LASTEXITCODE -ne 0) {
    throw "dsh plugin add failed with exit code $LASTEXITCODE"
  }

  Write-Host ""
  Write-Host "Installed. Completely quit and reopen DeepSeek Harness ($Profile)."
  Write-Host "Then open dsh-purge -> Clean/清洗 -> Apply/应用."
  Write-Host "Verify with: /purge status"
} finally {
  Remove-Item -Recurse -Force -Path $temp -ErrorAction SilentlyContinue
}
