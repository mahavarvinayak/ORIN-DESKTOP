@echo off
setlocal
title ORIN - Developer Local Data Reset

echo ============================================================
echo   ORIN - CLEAN TEST RESET (DEV ONLY)
echo ============================================================
echo.
echo This will PERMANENTLY delete your local ORIN data folders:
echo   1. %USERPROFILE%\.orin   (config, database, license, layers)
echo   2. %APPDATA%\ORIN       (Electron cache and window state)
echo.
echo Your normal Windows uninstaller keeps these folders safe.
echo Only use this script when testing a fresh first-run install.
echo Make sure ORIN is completely closed (including the system tray).
echo.
set /p CONFIRM="Type RESET and press Enter to continue: "
if /I not "%CONFIRM%"=="RESET" (
  echo Cancelled. Nothing was deleted.
  pause
  exit /b 0
)

if exist "%USERPROFILE%\.orin" (
  echo Removing %USERPROFILE%\.orin ...
  rmdir /s /q "%USERPROFILE%\.orin"
) else (
  echo %USERPROFILE%\.orin not found (already clean).
)

if exist "%APPDATA%\ORIN" (
  echo Removing %APPDATA%\ORIN ...
  rmdir /s /q "%APPDATA%\ORIN"
) else (
  echo %APPDATA%\ORIN not found (already clean).
)

echo.
echo Done. Next launch of ORIN will start as a fresh install.
pause
