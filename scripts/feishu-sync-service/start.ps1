$ErrorActionPreference = "Stop"
$Host.UI.RawUI.WindowTitle = "[BILIBILI UGC SYNC] Objective Metrics - Port 8765"
$serviceRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$configPath = Join-Path $serviceRoot "config.local.json"
$serverPath = Join-Path $serviceRoot "server.py"

# Keep this launcher ASCII-only so Windows PowerShell 5.1 can parse it reliably.
try {
    if (-not (Test-Path -LiteralPath $configPath)) {
        throw "Missing config.local.json. Create it before starting the service."
    }
    $pythonCommand = Get-Command python -ErrorAction SilentlyContinue
    if (-not $pythonCommand) {
        $pythonCommand = Get-Command py -ErrorAction SilentlyContinue
    }
    if (-not $pythonCommand) {
        throw "Python 3 was not found. Install Python or configure its executable path."
    }
    & $pythonCommand.Source $serverPath --config $configPath --port 8765
    if ($LASTEXITCODE -ne 0) {
        throw "Sync service exited with code: $LASTEXITCODE"
    }
}
catch {
    Write-Host "`nStartup failed: $($_.Exception.Message)" -ForegroundColor Red
    Read-Host "Press Enter to close"
    exit 1
}
