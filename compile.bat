@echo off
setlocal
cd /d "%~dp0"

echo.
echo === Project Explorer - building Windows installer ===
echo.

if not exist "node_modules\" (
    echo node_modules not found, installing dependencies...
    call npm install || goto :failed
    echo.
)

call npm run dist:win || goto :failed

echo.
echo === Done ===
echo Installer: release\
echo.
pause
exit /b 0

:failed
echo.
echo === BUILD FAILED (exit code %errorlevel%) ===
echo.
pause
exit /b 1
