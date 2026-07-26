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

for /f "delims=" %%R in ('node scripts/next-release-dir.mjs') do set "RELEASE_DIR=%%R"

echo Release folder: %RELEASE_DIR%
echo.

call npm run dist:win -- -c.directories.output=%RELEASE_DIR% || goto :failed

echo.
echo === Done ===
echo Installer: %RELEASE_DIR%\
echo.
pause
exit /b 0

:failed
echo.
echo === BUILD FAILED (exit code %errorlevel%) ===
echo.
pause
exit /b 1
