param(
  [string]$Version = $env:OPENKODO_VERSION,
  [string]$DownloadBase = $env:OPENKODO_DOWNLOAD_BASE
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$repo = 'OpenKodo/openkodo-cli'
if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') {
  $arch = 'arm64'
} elseif ($env:PROCESSOR_ARCHITECTURE -eq 'AMD64') {
  $arch = 'x64'
} else {
  throw 'OpenKodo CLI: only 64-bit Windows on x64 or ARM64 is supported.'
}

$asset = "openkodo-cli-win-$arch.zip"
if ($DownloadBase) {
  $base = $DownloadBase.TrimEnd('/')
} elseif ($Version) {
  $base = "https://github.com/$repo/releases/download/v$($Version.TrimStart('v'))"
} else {
  $base = "https://github.com/$repo/releases/latest/download"
}

$tmp = Join-Path ([IO.Path]::GetTempPath()) ("openkodo-install-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
try {
  $archive = Join-Path $tmp $asset
  $checksums = Join-Path $tmp 'checksums.txt'
  Write-Host "Downloading OpenKodo CLI for win-$arch..."
  Invoke-WebRequest -UseBasicParsing "$base/$asset" -OutFile $archive
  Invoke-WebRequest -UseBasicParsing "$base/checksums.txt" -OutFile $checksums

  $line = Get-Content $checksums | Where-Object { $_ -match "\s+$([regex]::Escape($asset))$" } | Select-Object -First 1
  if (-not $line) {
    throw "OpenKodo CLI: the release checksum file is missing $asset."
  }
  $expected = ($line -split '\s+')[0].ToLowerInvariant()
  $actual = (Get-FileHash -Algorithm SHA256 -Path $archive).Hash.ToLowerInvariant()
  if ($actual -ne $expected) {
    throw 'OpenKodo CLI: download checksum mismatch; nothing was installed.'
  }

  $payload = Join-Path $tmp 'payload'
  Expand-Archive -Path $archive -DestinationPath $payload -Force
  $fileVersion = (Get-Content (Join-Path $payload 'VERSION') -Raw).Trim()
  $installRoot = Join-Path $env:LOCALAPPDATA 'OpenKodo\cli'
  $target = Join-Path $installRoot "v$fileVersion"
  New-Item -ItemType Directory -Force -Path $installRoot | Out-Null
  if (-not (Test-Path (Join-Path $target 'bin\node.exe'))) {
    Move-Item -Path $payload -Destination $target
  }

  $binDir = Join-Path $env:LOCALAPPDATA 'OpenKodo\bin'
  New-Item -ItemType Directory -Force -Path $binDir | Out-Null
  $launcher = Join-Path $binDir 'ok.cmd'
  $launcherBody = @"
@echo off
set "OPENKODO_SELF_CONTAINED=1"
"$target\bin\node.exe" "$target\app\bin\ok.mjs" %*
"@
  Set-Content -Path $launcher -Value $launcherBody -Encoding ASCII

  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $entries = @($userPath -split ';' | Where-Object { $_ })
  if ($entries -notcontains $binDir) {
    [Environment]::SetEnvironmentVariable('Path', (($entries + $binDir) -join ';'), 'User')
  }

  & (Join-Path $target 'bin\ok.cmd') version
  Write-Host "Installed at $target."
  Write-Host 'Open a new terminal, then run: ok'
} finally {
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
