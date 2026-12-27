@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js tidak ditemukan. Install Node.js 20 atau lebih baru dari https://nodejs.org
  echo lalu jalankan file ini lagi.
  echo.
  pause
  exit /b 1
)

node server.js %*
if errorlevel 1 (
  echo.
  pause
)
