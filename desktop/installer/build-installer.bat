@echo off
setlocal
cd /d "%~dp0"

set "ROOT=%~dp0..\.."
set "DIST=%ROOT%\dist"

if not exist "%DIST%" mkdir "%DIST%"

echo [1/3] Generating icon resource...
pushd "%ROOT%\desktop"
go run github.com/akavel/rsrc@latest -ico assets\tray.ico -o rsrc_windows_amd64.syso
if errorlevel 1 goto FAIL

echo [2/3] Building exe...
go build -trimpath -ldflags "-s -w -H=windowsgui" -o "%DIST%\invoice-helper-desktop.exe" .
if errorlevel 1 goto FAIL
popd

echo [3/3] Building installer...
set "ISCC=%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe"
if not exist "%ISCC%" set "ISCC=%ProgramFiles%\Inno Setup 6\ISCC.exe"
if not exist "%ISCC%" goto NO_ISCC

"%ISCC%" "%~dp0invoice-helper.iss"
if errorlevel 1 goto FAIL

echo.
echo Done. Output: %DIST%
exit /b 0

:NO_ISCC
echo.
echo [ERROR] Inno Setup 6 not found.
echo Download: https://jrsoftware.org/isdl.php
echo Install it, then run this script again.
pause
exit /b 1

:FAIL
echo.
echo [ERROR] Build failed. See the output above.
pause
exit /b 1
