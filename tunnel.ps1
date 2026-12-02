# Runs the Cloudflare quick tunnel for start-botc.bat.
# - If Cloudflare turns the request away (e.g. "429 Too Many Requests") or the tunnel
#   stops, it tries again every 10 seconds until you close this window.
# - Once the tunnel is connected, the https://....trycloudflare.com link opens in your
#   default browser (and is printed here to share).
param(
  [string]$Cf = "cloudflared",
  [string]$Target = "http://localhost:8080",
  [int]$RetrySeconds = 10
)

$log = Join-Path $env:TEMP "botc-tunnel.log"
$attempt = 0

# read whatever cloudflared has written so far (it keeps the file open)
function Read-Log {
  if (-not (Test-Path $log)) { return "" }
  try {
    $fs = [System.IO.File]::Open($log, 'Open', 'Read', 'ReadWrite')
    $reader = New-Object System.IO.StreamReader($fs)
    $text = $reader.ReadToEnd()
    $reader.Close()
    return $text
  } catch {
    return ""
  }
}

while ($true) {
  $attempt++
  Write-Host ""
  Write-Host "Starting tunnel (attempt $attempt)..." -ForegroundColor Cyan
  Remove-Item $log -ErrorAction SilentlyContinue

  # cloudflared writes its messages to stderr: send them to a file we can watch
  $p = Start-Process -FilePath $Cf -ArgumentList @("tunnel", "--url", $Target) `
    -RedirectStandardError $log -NoNewWindow -PassThru

  $shown = 0
  $url = $null
  $opened = $false
  while ($true) {
    $done = $p.HasExited
    $text = Read-Log
    if ($text.Length -gt $shown) {
      Write-Host -NoNewline $text.Substring($shown)
      $shown = $text.Length
    }
    if (-not $url -and $text -match 'https://[a-z0-9-]+\.trycloudflare\.com') {
      $url = $Matches[0]
    }
    # the link only works once a connection is registered
    if ($url -and -not $opened -and $text -match 'Registered tunnel connection') {
      $opened = $true
      Start-Sleep -Seconds 2   # give the new address a moment to be reachable
      Write-Host ""
      Write-Host "==================================================" -ForegroundColor Green
      Write-Host " Share this link: $url" -ForegroundColor Green
      Write-Host "==================================================" -ForegroundColor Green
      Write-Host ""
      Start-Process $url
    }
    if ($done) { break }
    Start-Sleep -Milliseconds 500
  }

  Write-Host ""
  if ($text -match 'status 429') {
    Write-Host "Cloudflare is busy (429 Too Many Requests)." -ForegroundColor Yellow
  } else {
    Write-Host "The tunnel stopped (exit code $($p.ExitCode))." -ForegroundColor Yellow
  }
  Write-Host "Trying again in $RetrySeconds seconds. Close this window to stop." -ForegroundColor Yellow
  Start-Sleep -Seconds $RetrySeconds
}
