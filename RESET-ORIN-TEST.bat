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
echo Any running ORIN window, tray icon, or background engine will be stopped.
echo.
set /p CONFIRM="Type RESET and press Enter to continue: "
if /I not "%CONFIRM%"=="RESET" (
  echo Cancelled. Nothing was deleted.
  pause
  exit /b 0
)

echo.
echo Stopping running ORIN processes...
taskkill /F /T /IM ORIN.exe >nul 2>&1

powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$orinDir = Join-Path $env:USERPROFILE '.orin'; Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { ($_.ExecutablePath -and $_.ExecutablePath.IndexOf($orinDir, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) -or ($_.CommandLine -and $_.CommandLine.IndexOf($orinDir, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) -or ($_.Name -ieq 'node.exe' -and $_.CommandLine -and $_.CommandLine -imatch 'ORIN' -and $_.CommandLine -imatch '(dist-server|resources[\\/]app|server[\\/]index)') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>&1

timeout /t 2 /nobreak >nul

set "FAILED=0"

call :RemoveDir "%USERPROFILE%\.orin"
call :RemoveDir "%APPDATA%\ORIN"

echo.
if "%FAILED%"=="1" (
  echo WARNING: One or more ORIN folders could not be completely deleted.
  echo Some files may still be locked by another program or antivirus scanner.
  echo Close any remaining Explorer/terminal windows using those folders and retry.
  pause
  exit /b 1
)

echo Done. Verified both folders are gone. Next launch of ORIN will start fresh.
pause
exit /b 0

:RemoveDir
set "TARGET=%~1"
if exist "%TARGET%" (
  echo Removing %TARGET% ...
  rmdir /s /q "%TARGET%" >nul 2>&1
  if exist "%TARGET%" (
    timeout /t 1 /nobreak >nul
    rmdir /s /q "%TARGET%"
  )
  if exist "%TARGET%" (
    echo   [FAILED] Still exists: %TARGET%
    set "FAILED=1"
  ) else (
    echo   [OK] Removed: %TARGET%
  )
) else (
  echo   [OK] %TARGET% not found (already clean).
)
exit /b 0
