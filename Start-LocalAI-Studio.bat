@echo off
title LocalAI Studio (Browser)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-studio.ps1"
if errorlevel 1 (
    echo.
    echo LocalAI Studio encountered a startup error. Review the message above.
    pause
)
