#!/bin/bash
clear
echo "===================================================="
echo "  Avatar 編程式影片工作包 - 電腦環境一鍵檢查 (macOS)"
echo "===================================================="
echo ""

MISSING=0

# 1. Node.js
if command -v node >/dev/null 2>&1; then
  echo "[OK] Node.js 已安裝：$(node -v)"
else
  echo "[X] 缺少 Node.js"
  echo "    建議安裝：brew install node  或至 https://nodejs.org 下載 LTS 版"
  MISSING=1
fi

# 2. FFmpeg
if command -v ffmpeg >/dev/null 2>&1; then
  echo "[OK] FFmpeg 已安裝"
else
  echo "[X] 缺少 FFmpeg（合成影片必備）"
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

echo ""
echo "----------------------------------------------------"
if [ "$MISSING" -eq 0 ]; then
  echo "全部綠燈！你可以直接用 Antigravity / Codex / Claude Code"
  echo "打開這個資料夾，對 AI 說：「我把檔案放好了，幫我做影片」"
else
  echo "請先安裝上面標記 [X] 的項目，安裝完再點一次本檔確認。"
fi
echo "----------------------------------------------------"
echo ""
read -p "按 Enter 鍵關閉視窗..."
