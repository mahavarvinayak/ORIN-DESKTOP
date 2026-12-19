@echo off
setlocal enabledelayedexpansion
title ORIN 1 — Windows Installer Builder

echo ============================================================
echo   ORIN 1 — Windows .EXE Installer Builder
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found. Install Node.js 24+ from https://nodejs.org/
  pause
  exit /b 1
)

for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODE_MAJOR=%%v
if !NODE_MAJOR! LSS 24 (
  echo [ERROR] Node.js v!NODE_MAJOR! detected. ORIN requires Node.js 24 or newer.
  echo Download from https://nodejs.org/
  pause
  exit /b 1
)

where pnpm >nul 2>nul
if errorlevel 1 (
  echo [INFO] pnpm not found — enabling via corepack...
  corepack enable
  corepack prepare pnpm@10.33.0 --activate
)

echo [1/3] Installing dependencies...
call pnpm install
if errorlevel 1 (
  echo [ERROR] pnpm install failed.
  pause
  exit /b 1
)

echo.
echo [2/3] Building ORIN frontend, server, layers, and Windows .exe...
if not defined ORIN_CLOUD_BROKER_URL (
  set "ORIN_CLOUD_BROKER_URL=https://orin-cloud-broker.mahavarvinayak.workers.dev"
)
echo [INFO] ORIN_CLOUD_BROKER_URL=!ORIN_CLOUD_BROKER_URL!
if not defined ORIN_UPDATE_URL (
  set "ORIN_UPDATE_URL=https://github.com/mahavarvinayak/ORIN-Releases-/releases/latest/download"
)
echo [INFO] ORIN_UPDATE_URL=!ORIN_UPDATE_URL!
call pnpm package:win
if errorlevel 1 (
  echo [ERROR] pnpm package:win failed.
  pause
  exit /b 1
)

echo.
echo [3/3] DONE! Your Windows installer is ready in the release\ folder:
dir /b release\*.exe 2>nul
echo.
pause
