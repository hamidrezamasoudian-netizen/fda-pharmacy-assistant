@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title دستیار سامانه امور داروخانه‌ها
set "LOG=%~dp0run-log.txt"
echo run.bat started > "%LOG%"
echo ARCH=%PROCESSOR_ARCHITECTURE% / %PROCESSOR_ARCHITEW6432% >> "%LOG%"
echo FOLDER=%CD% >> "%LOG%"

rem --- 64-bit (x64) or 32-bit (x86) Windows ---
rem Playwright has no 32-bit browser build. On 32-bit Windows we use an installed 32-bit Chrome 109.
set "WIN32BIT="
if /i "%PROCESSOR_ARCHITECTURE%"=="AMD64" goto arch_checked
if /i "%PROCESSOR_ARCHITEW6432%"=="AMD64" goto arch_checked
set "WIN32BIT=1"

:arch_checked
where node >nul 2>nul
if errorlevel 1 goto no_node

set "NODE_MAJOR="
for /f "delims=v." %%a in ('node -v') do if not defined NODE_MAJOR set "NODE_MAJOR=%%a"
for /f %%v in ('node -v 2^>nul') do echo node=%%v >> "%LOG%"
if not defined NODE_MAJOR goto no_node
if %NODE_MAJOR% GEQ 12 goto node_ok

echo.
echo نسخه Node.js نصب شده قدیمی است. نسخه 12 یا 13 لازم است.
goto no_node

:no_node
echo.
echo Node.js مناسب پیدا نشد. روی ویندوز 7 این نسخه را نصب کن:
if defined WIN32BIT goto no_node_32
echo   Node.js 13.14.0 :  https://nodejs.org/dist/v13.14.0/node-v13.14.0-x64.msi
echo اگر این نسخه نصب نشد، این را امتحان کن:
echo   Node.js 12.22.12:  https://nodejs.org/dist/v12.22.12/node-v12.22.12-x64.msi
goto no_node_end

:no_node_32
echo   Node.js 13.14.0 :  https://nodejs.org/dist/v13.14.0/node-v13.14.0-x86.msi
echo اگر این نسخه نصب نشد، این را امتحان کن:
echo   Node.js 12.22.12:  https://nodejs.org/dist/v12.22.12/node-v12.22.12-x86.msi

:no_node_end
echo بعد از نصب، این پنجره را ببند و دوباره run.bat را اجرا کن.
echo.
pause
exit /b 1

:node_ok
echo node_ok >> "%LOG%"
if not exist "src\cli.mjs" goto missing_files
if not exist "package.json" goto missing_files
if exist node_modules goto deps_ok
echo.
echo در حال نصب پیش‌نیازها...
call npm install
if errorlevel 1 goto npm_fail
echo npm_install_ok >> "%LOG%"

:deps_ok
if defined WIN32BIT goto chrome_32
if exist .setup-done-121 goto browser_ok
echo.
echo در حال دانلود مرورگر اختصاصی سازگار با ویندوز 7. چند دقیقه صبر کن...
call node node_modules\playwright\cli.js install chromium
if errorlevel 1 goto browser_fail
echo done> .setup-done-121
goto browser_ok

:chrome_32
rem 32-bit Windows: find installed 32-bit Chrome 109 (Playwright cannot download a 32-bit browser).
set "BF_CHROMIUM="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "BF_CHROMIUM=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined BF_CHROMIUM if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "BF_CHROMIUM=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined BF_CHROMIUM if exist "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" set "BF_CHROMIUM=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if defined BF_CHROMIUM goto browser_ok
echo.
echo روی ویندوز 32 بیتی مرورگر خودکار Playwright کار نمی‌کند (مرورگر آن فقط 64 بیتی است).
echo Google Chrome 109 نسخه 32 بیتی را نصب کن (آخرین نسخه Chrome برای ویندوز 7):
echo   https://dl.google.com/release2/chrome/acihtkcueyye3ymoj2afvv7ulzxa_109.0.5414.120/109.0.5414.120_chrome_installer.exe
echo بعد از نصب، دوباره run.bat را اجرا کن. برنامه خودش Chrome را پیدا می‌کند.
echo.
pause
exit /b 1

:browser_ok
echo launching >> "%LOG%"
node src\cli.mjs
if errorlevel 1 goto run_fail
goto end

:run_fail
echo node_failed >> "%LOG%"
echo.
echo برنامه با خطا بسته شد. متن خطای بالا را برایم بفرست (فایل run-log.txt هم کنار run.bat ساخته شده).
echo.
pause
exit /b 1

:missing_files
echo missing_files >> "%LOG%"
echo.
echo فایل‌های پروژه در این پوشه نیستند.
echo فقط run.bat کافی نیست. باید همه فایل‌ها (پوشه src، پوشه config و package.json) کنار run.bat باشند.
echo فایل zip پروژه را دانلود کن، آن را از حالت فشرده دربیاور و همه فایل‌های داخل آن را در یک پوشه بگذار.
echo بعد run.bat همان پوشه را دوبار کلیک کن.
echo.
pause
exit /b 1

:npm_fail
echo.
echo خطا در نصب پیش‌نیازها. اتصال اینترنت را بررسی کن و دوباره امتحان کن.
pause
exit /b 1

:browser_fail
echo.
echo خطا در دانلود مرورگر. اتصال اینترنت را بررسی کن و دوباره امتحان کن.
pause
exit /b 1

:end
pause
