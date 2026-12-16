@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul
title Avatar 編程式影片工作包 - 電腦環境檢查
echo ====================================================
echo   Avatar 編程式影片工作包 - 電腦環境一鍵檢查 (Windows)
echo ====================================================
echo.

set MISSING=0

:: 1. 檢查 Node.js (>= 22)
where node >nul 2>nul
if %errorlevel%==0 (
  for /f "tokens=*" %%v in ('node -v') do set NODE_VER=%%v
  for /f "tokens=1 delims=." %%m in ("!NODE_VER:v=!") do set NODE_MAJOR=%%m
  if !NODE_MAJOR! GEQ 22 (
    echo [OK] Node.js 已安裝：!NODE_VER!
  ) else (
    echo [X] Node.js 版本過舊：!NODE_VER!（本製程需要 v22 以上）
    echo     升級指令：winget install OpenJS.NodeJS.LTS
    set MISSING=1
  )
) else (
  echo [X] 缺少 Node.js（需要 v22 以上）
  echo     安裝指令：winget install OpenJS.NodeJS.LTS
  set MISSING=1
)

:: 2. 檢查 Python 3
set PY_FOUND=0
where python >nul 2>nul
if %errorlevel%==0 (
  for /f "tokens=*" %%v in ('python --version 2^>^&1') do set PY_VER=%%v
  echo !PY_VER! | findstr /i "Python 3" >nul && set PY_FOUND=1
)
if !PY_FOUND!==1 (
  echo [OK] Python 已安裝：!PY_VER!
) else (
  echo [X] 缺少 Python 3（執行字幕對齊與 Whisper 必備）
  echo     安裝指令：winget install Python.Python.3.12
  set MISSING=1
)

:: 3. 檢查 FFmpeg 與 ffprobe
set FF_OK=0
where ffmpeg >nul 2>nul && where ffprobe >nul 2>nul && set FF_OK=1
if !FF_OK!==1 (
  echo [OK] FFmpeg 與 ffprobe 已安裝
) else (
  echo [X] 缺少 FFmpeg 或 ffprobe（合成影片與讀取音檔時長必備）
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

:: 4. 檢查 Whisper（CLI 或 Python 模組）
set WHISPER_FOUND=0
where whisper >nul 2>nul && set WHISPER_FOUND=1
where faster-whisper >nul 2>nul && set WHISPER_FOUND=1
where whisper-cli >nul 2>nul && set WHISPER_FOUND=1
if !WHISPER_FOUND!==0 (
  python -c "import faster_whisper" >nul 2>nul && set WHISPER_FOUND=1
)
if !WHISPER_FOUND!==0 (
  python -c "import whisper" >nul 2>nul && set WHISPER_FOUND=1
)
if !WHISPER_FOUND!==1 (
  echo [OK] Whisper 語音轉字幕工具已安裝
) else (
  echo [X] 缺少 Whisper（自動轉字幕與時間軸用）
  echo     建議交由 AI 協助安裝：pip install faster-whisper
  set MISSING=1
)

:: 5. 檢查 Whisper Large 模型快取
set LARGE_MODEL_FOUND=0
for /d %%d in ("%USERPROFILE%\.cache\huggingface\hub\models--*whisper*large*") do set LARGE_MODEL_FOUND=1
if exist "%USERPROFILE%\.cache\whisper\large*.pt" set LARGE_MODEL_FOUND=1
if !LARGE_MODEL_FOUND!==1 (
  echo [OK] Whisper Large 模型已下載於本機快取
) else (
  echo [!] 尚未在預設快取找到 Whisper Large 模型（large-v3-turbo / large-v3）
  echo     可在對話中請 AI 幫你下載並測試（約 1.5~3 GB；若已有 .srt 字幕檔可略過）
)

echo.
echo ----------------------------------------------------
if %MISSING%==0 (
  echo 核心工具皆已就位！你可以直接用 Antigravity / Codex / Claude Code
  echo 打開這個資料夾，對 AI 說：「開始」或「有一支新影片要規劃製作」
) else (
  echo 發現標記 [X] 的項目：你可以直接把結果交給 AI，請 AI 協助安裝！
)
echo ----------------------------------------------------
echo.
pause
