param(
    [switch]$NoBrowser,
    [switch]$ExitAfterReady
)

$ErrorActionPreference = "Stop"

$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$BackendDir = Join-Path $Root "backend"
$FrontendDir = Join-Path $Root "frontend"
$BackendPy = Join-Path $BackendDir ".venv\Scripts\python.exe"
$LogsDir = Join-Path $BackendDir "logs"
$BackendLog = Join-Path $LogsDir "browser-launcher-backend.log"
$FrontendLog = Join-Path $LogsDir "browser-launcher-frontend.log"

$BackendUrl = "http://127.0.0.1:8000"
$FrontendUrl = "http://127.0.0.1:5173"

$BackendProc = $null
$FrontendProc = $null
$StartedBackend = $false
$StartedFrontend = $false

function Test-PortListening([int]$Port) {
    return [bool](Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
}

function Test-HttpOk([string]$Url, [int]$TimeoutSec = 2) {
    try {
        $resp = Invoke-WebRequest -Uri $Url -TimeoutSec $TimeoutSec -UseBasicParsing -ErrorAction Stop
        return ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 400)
    } catch {
        return $false
    }
}

function Stop-OwnedProcesses {
    if ($StartedFrontend -and $FrontendProc -and (-not $FrontendProc.HasExited)) {
        Write-Host "Stopping frontend dev server started by this launcher (PID $($FrontendProc.Id))..."
        & taskkill.exe /PID $FrontendProc.Id /T /F 2>&1 | Out-Null
    }
    if ($StartedBackend -and $BackendProc -and (-not $BackendProc.HasExited)) {
        Write-Host "Requesting managed ComfyUI shutdown (external instances are untouched)..."
        try {
            Invoke-RestMethod -Method POST -Uri "$BackendUrl/api/services/comfyui/stop-managed" -TimeoutSec 10 | Out-Null
        } catch {}
        Write-Host "Stopping FastAPI backend started by this launcher (PID $($BackendProc.Id))..."
        & taskkill.exe /PID $BackendProc.Id /T /F 2>&1 | Out-Null
    }
}

Write-Host "============================================" -ForegroundColor Magenta
Write-Host "         LocalAI Studio (Browser)" -ForegroundColor Magenta
Write-Host "============================================" -ForegroundColor Magenta
Write-Host ""

# 1. Prerequisite checks
if (-not (Test-Path $BackendPy)) {
    Write-Host "[ERROR] Backend Python environment not found at:" -ForegroundColor Red
    Write-Host "        $BackendPy"
    exit 1
}
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Write-Host "[ERROR] npm (Node.js) was not found in PATH." -ForegroundColor Red
    exit 1
}
if (-not (Test-Path (Join-Path $FrontendDir "node_modules"))) {
    Write-Host "[ERROR] frontend\node_modules is missing. Run 'npm install' inside frontend\ first." -ForegroundColor Red
    exit 1
}
New-Item -ItemType Directory -Path $LogsDir -Force | Out-Null

try {
    # 2. FastAPI Backend (port 8000)
    if (Test-HttpOk "$BackendUrl/api/health" 2) {
        Write-Host "[1/3] FastAPI backend is already running on $BackendUrl (will not be stopped on exit)." -ForegroundColor Yellow
    } elseif (Test-PortListening 8000) {
        Write-Host "[ERROR] Port 8000 is already in use, but $BackendUrl/api/health is not responding." -ForegroundColor Red
        exit 1
    } else {
        Write-Host "[1/3] Starting FastAPI backend on $BackendUrl..." -ForegroundColor Cyan
        $BackendProc = Start-Process -FilePath $BackendPy `
            -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000" `
            -WorkingDirectory $BackendDir `
            -RedirectStandardOutput $BackendLog `
            -RedirectStandardError (Join-Path $LogsDir "browser-launcher-backend-err.log") `
            -WindowStyle Hidden `
            -PassThru
        $StartedBackend = $true

        $ready = $false
        for ($i = 0; $i -lt 45; $i++) {
            if ($BackendProc.HasExited) {
                Write-Host "[ERROR] FastAPI backend exited early (code $($BackendProc.ExitCode))." -ForegroundColor Red
                $errLog = Join-Path $LogsDir "browser-launcher-backend-err.log"
                if (Test-Path $errLog) { Get-Content $errLog -Tail 20 }
                exit 1
            }
            if (Test-HttpOk "$BackendUrl/api/health" 2) {
                $ready = $true
                break
            }
            Start-Sleep -Seconds 1
        }
        if (-not $ready) {
            Write-Host "[ERROR] FastAPI backend did not become ready within 45 seconds." -ForegroundColor Red
            exit 1
        }
        Write-Host "      FastAPI backend is ready." -ForegroundColor Green
    }

    # 3. ComfyUI Engine (port 8188, managed via backend with --lowvram)
    $svc = $null
    try { $svc = Invoke-RestMethod -Uri "$BackendUrl/api/services/status" -TimeoutSec 4 } catch {}
    if ($svc -and $svc.comfyui.reachable) {
        Write-Host "[2/3] ComfyUI is already running at $($svc.comfyui.url) (will not be stopped on exit)." -ForegroundColor Yellow
    } else {
        $autoStart = $true
        try {
            $settingsResp = Invoke-RestMethod -Uri "$BackendUrl/api/settings" -TimeoutSec 4
            if ($null -ne $settingsResp.config.auto_start_comfyui) {
                $autoStart = [bool]$settingsResp.config.auto_start_comfyui
            }
        } catch {}

        if ($autoStart) {
            Write-Host "[2/3] Starting ComfyUI (--lowvram) via backend service manager..." -ForegroundColor Cyan
            try {
                $startResp = Invoke-RestMethod -Method POST -Uri "$BackendUrl/api/services/comfyui/start" -TimeoutSec 8
                if ($startResp.state -eq "error") {
                    Write-Host "[WARN] ComfyUI start reported error: $($startResp.error)" -ForegroundColor Yellow
                } else {
                    $comfyReady = $false
                    for ($i = 0; $i -lt 90; $i++) {
                        try {
                            $st = Invoke-RestMethod -Uri "$BackendUrl/api/services/status" -TimeoutSec 3
                            if ($st.comfyui.reachable) {
                                $comfyReady = $true
                                break
                            }
                            if ($st.comfyui.state -eq "error") {
                                Write-Host "[WARN] ComfyUI error: $($st.comfyui.error)" -ForegroundColor Yellow
                                break
                            }
                        } catch {}
                        Start-Sleep -Seconds 1
                    }
                    if ($comfyReady) {
                        Write-Host "      ComfyUI is ready (--lowvram)." -ForegroundColor Green
                    } else {
                        Write-Host "[WARN] ComfyUI is still initializing or failed. Check Settings -> Service Manager." -ForegroundColor Yellow
                    }
                }
            } catch {
                Write-Host "[WARN] Could not trigger ComfyUI auto-start: $_" -ForegroundColor Yellow
            }
        } else {
            Write-Host "[2/3] ComfyUI auto-start is disabled in Settings." -ForegroundColor Yellow
        }
    }

    # 4. React Frontend (Vite dev server on port 5173)
    if (Test-HttpOk $FrontendUrl 2) {
        Write-Host "[3/3] Frontend is already running on $FrontendUrl (will not be stopped on exit)." -ForegroundColor Yellow
    } elseif (Test-PortListening 5173) {
        Write-Host "[ERROR] Port 5173 is already in use, but $FrontendUrl is not responding." -ForegroundColor Red
        exit 1
    } else {
        Write-Host "[3/3] Starting React frontend on $FrontendUrl..." -ForegroundColor Cyan
        $FrontendProc = Start-Process -FilePath "cmd.exe" `
            -ArgumentList "/c", "npm run dev" `
            -WorkingDirectory $FrontendDir `
            -RedirectStandardOutput $FrontendLog `
            -RedirectStandardError (Join-Path $LogsDir "browser-launcher-frontend-err.log") `
            -WindowStyle Hidden `
            -PassThru
        $StartedFrontend = $true

        $feReady = $false
        for ($i = 0; $i -lt 30; $i++) {
            if ($FrontendProc.HasExited) {
                Write-Host "[ERROR] Frontend dev server exited early (code $($FrontendProc.ExitCode))." -ForegroundColor Red
                $feErr = Join-Path $LogsDir "browser-launcher-frontend-err.log"
                if (Test-Path $feErr) { Get-Content $feErr -Tail 20 }
                exit 1
            }
            if (Test-HttpOk $FrontendUrl 2) {
                $feReady = $true
                break
            }
            Start-Sleep -Seconds 1
        }
        if (-not $feReady) {
            Write-Host "[ERROR] Frontend did not become ready within 30 seconds." -ForegroundColor Red
            exit 1
        }
        Write-Host "      React frontend is ready." -ForegroundColor Green
    }

    Write-Host ""
    Write-Host "LocalAI Studio is running at $FrontendUrl" -ForegroundColor Green
    if (-not $NoBrowser) {
        Start-Process $FrontendUrl
    }

    if ($ExitAfterReady) {
        Write-Host "ExitAfterReady specified — stopping launcher-owned test processes."
        exit 0
    }

    Write-Host "Press ENTER (or Ctrl+C) in this window to stop services started by this launcher." -ForegroundColor DarkGray
    Write-Host "Services that were already running before launch will NOT be touched." -ForegroundColor DarkGray
    Read-Host | Out-Null
}
finally {
    Stop-OwnedProcesses
}
