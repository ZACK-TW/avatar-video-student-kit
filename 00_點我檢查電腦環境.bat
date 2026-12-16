@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul
title Avatar 編程式影片工作包 - 電腦環境檢查
echo ====================================================
echo   Avatar 編程式影片工作包 - 電腦環境一鍵檢查 (Windows)
echo ====================================================
echo.

set MISSING=0

:: 1. 檢查 Node.js
where node >nul 2>nul
if %errorlevel%==0 (
  for /f "tokens=*" %%v in ('node -v') do set NODE_VER=%%v
  echo [OK] Node.js 已安裝：!NODE_VER!
) else (
  echo [X] 缺少 Node.js
  echo     安裝指令：winget install OpenJS.NodeJS.LTS
  set MISSING=1
)

:: 2. 檢查 FFmpeg
where ffmpeg >nul 2>nul
if %errorlevel%==0 (
  echo [OK] FFmpeg 已安裝
) else (
  echo [X] 缺少 FFmpeg（合成影片必備）
  echo     安裝指令：winget install Gyan.FFmpeg
  set MISSING=1
)

:: 3. 檢查 Chrome 或 Edge
set BROWSER_FOUND=0
if exist "C:\Program Files\Google\Chrome\Application\chrome.exe" set BROWSER_FOUND=1
if exist "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe" set BROWSER_FOUND=1
if exist "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" set BROWSER_FOUND=1
if exist "C:\Program Files\Microsoft\Edge\Application\msedge.exe" set BROWSER_FOUND=1

if %BROWSER_FOUND%==1 (
  echo [OK] Chrome / Edge 瀏覽器已安裝
) else (
  echo [X] 找不到預設位置的 Chrome 或 Edge（請安裝 Google Chrome）
  set MISSING=1
)

echo.
echo ----------------------------------------------------
if %MISSING%==0 (
  echo 全部綠燈！你可以直接用 Antigravity / Codex / Claude Code
  echo 打開這個資料夾，對 AI 說：「我把檔案放好了，幫我做影片」
) else (
  echo 請先安裝上面標記 [X] 的項目（安裝完請重開視窗再點一次本檔確認）。
)
echo ----------------------------------------------------
echo.
pause
