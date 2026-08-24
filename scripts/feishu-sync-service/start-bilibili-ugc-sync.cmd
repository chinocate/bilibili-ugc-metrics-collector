@echo off
chcp 65001 >nul
title [BILIBILI UGC SYNC] Objective Metrics - Port 8765
cls
echo ============================================================
echo   BILIBILI UGC OBJECTIVE METRICS SYNC
echo   Service: Bilibili video objective metrics
echo   Port:    8765
echo   Stop:    Close this window or press Ctrl+C
echo ============================================================
echo.
powershell.exe -NoLogo -NoExit -ExecutionPolicy Bypass -File "%~dp0start.ps1"
