@echo off
title LocalAI Studio Launcher
echo Starting LocalAI Studio...

set "ROOT=%~dp0"
set "BACKEND=%ROOT%backend"
set "FRONTEND=%ROOT%frontend"
set "BACKEND_PY=%BACKEND%\.venv\Scripts\python.exe"

if not exist "%BACKEND_PY%" (
    echo [ERROR] Backend Python environment not found at: %BACKEND_PY%
    pause
    exit /b 1
)

echo [1/3] Checking FastAPI backend (port 8000)...
powershell -NoProfile -Command "if (-not (Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue)) { Start-Process -FilePath '%BACKEND_PY%' -ArgumentList '-m','uvicorn','app.main:app','--host','127.0.0.1','--port','8000' -WorkingDirectory '%BACKEND%' -WindowStyle Minimized }"

echo [2/3] Waiting for backend to be ready...
powershell -NoProfile -Command "for ($i=0; $i -lt 30; $i++) { try { Invoke-RestMethod 'http://127.0.0.1:8000/api/health' -TimeoutSec 2 | Out-Null; break } catch { Start-Sleep -Milliseconds 700 } }"

echo [3/3] Requesting ComfyUI service startup via backend...
powershell -NoProfile -Command "try { Invoke-RestMethod -Method POST 'http://127.0.0.1:8000/api/services/comfyui/start' -TimeoutSec 5 | Out-Null } catch {}"

echo Starting frontend interface (port 5173)...
powershell -NoProfile -Command "if (-not (Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue)) { Start-Process -FilePath 'cmd.exe' -ArgumentList '/c','npm run dev' -WorkingDirectory '%FRONTEND%' -WindowStyle Minimized }"

timeout /t 3 /nobreak >nul
start "" "http://127.0.0.1:5173"
echo LocalAI Studio launched! You can close this window.
