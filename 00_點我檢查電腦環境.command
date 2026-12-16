#!/bin/bash
clear
echo "===================================================="
echo "  Avatar 編程式影片工作包 - 電腦環境一鍵檢查 (macOS)"
echo "===================================================="
echo ""

MISSING=0

# 1. Node.js (>= 22)
if command -v node >/dev/null 2>&1; then
  NODE_VER=$(node -v)
  NODE_MAJOR=$(echo "$NODE_VER" | sed 's/^v//' | cut -d. -f1)
  if [ "$NODE_MAJOR" -ge 22 ] 2>/dev/null; then
    echo "[OK] Node.js 已安裝：$NODE_VER"
  else
    echo "[X] Node.js 版本過舊：$NODE_VER（本製程需要 v22 以上）"
    echo "    建議升級：brew install node  或至 https://nodejs.org 下載 LTS 版"
    MISSING=1
  fi
else
  echo "[X] 缺少 Node.js（需要 v22 以上）"
  echo "    建議安裝：brew install node  或至 https://nodejs.org 下載 LTS 版"
  MISSING=1
fi

# 2. Python 3
if command -v python3 >/dev/null 2>&1; then
  echo "[OK] Python 已安裝：$(python3 --version)"
else
  echo "[X] 缺少 Python 3（執行字幕對齊與 Whisper 必備）"
  echo "    建議安裝：brew install python"
  MISSING=1
fi

# 3. FFmpeg 與 ffprobe
if command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1; then
  echo "[OK] FFmpeg 與 ffprobe 已安裝"
else
  echo "[X] 缺少 FFmpeg 或 ffprobe（合成影片與讀取音檔時長必備）"
  echo "    建議安裝：brew install ffmpeg"
  MISSING=1
fi

# 3. Chrome / Edge
if [ -d "/Applications/Google Chrome.app" ] || [ -d "/Applications/Microsoft Edge.app" ]; then
  echo "[OK] Chrome / Edge 瀏覽器已安裝"
else
  echo "[X] 找不到 Google Chrome 或 Microsoft Edge（請先安裝 Google Chrome）"
  MISSING=1
fi

# 4. Whisper
WHISPER_FOUND=0
if command -v whisper >/dev/null 2>&1 || command -v faster-whisper >/dev/null 2>&1 || command -v whisper-cli >/dev/null 2>&1; then
  WHISPER_FOUND=1
elif python3 -c "import faster_whisper" >/dev/null 2>&1 || python3 -c "import whisper" >/dev/null 2>&1; then
  WHISPER_FOUND=1
fi

if [ "$WHISPER_FOUND" -eq 1 ]; then
  echo "[OK] Whisper 語音轉字幕工具已安裝"
else
  echo "[X] 缺少 Whisper（自動轉字幕與時間軸用）"
  echo "    建議交由 AI 協助安裝：pip3 install faster-whisper"
  MISSING=1
fi

# 5. Whisper Large Model
LARGE_FOUND=0
if ls -d "$HOME/.cache/huggingface/hub"/models--*whisper*large* >/dev/null 2>&1 || ls "$HOME/.cache/whisper"/large*.pt >/dev/null 2>&1; then
  LARGE_FOUND=1
fi

if [ "$LARGE_FOUND" -eq 1 ]; then
  echo "[OK] Whisper Large 模型已下載於本機快取"
else
  echo "[!] 尚未在預設快取找到 Whisper Large 模型（large-v3-turbo / large-v3）"
  echo "    可在對話中請 AI 幫你下載並測試（約 1.5~3 GB；若已有 .srt 字幕檔可略過）"
fi

echo ""
echo "----------------------------------------------------"
if [ "$MISSING" -eq 0 ]; then
  echo "核心工具皆已就位！你可以直接用 Antigravity / Codex / Claude Code"
  echo "打開這個資料夾，對 AI 說：「開始」或「有一支新影片要規劃製作」"
else
  echo "發現標記 [X] 的項目：你可以直接把結果交給 AI，請 AI 協助安裝！"
fi
echo "----------------------------------------------------"
echo ""
read -p "按 Enter 鍵關閉視窗..."
