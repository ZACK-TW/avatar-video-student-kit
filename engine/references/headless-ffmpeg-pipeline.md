# v2 本機無頭（Headless）FFmpeg 渲染與剪輯操作手冊

本管線已完整實作於隨包 [scripts/headless_pipeline.py](../scripts/headless_pipeline.py)（純 Python 標準庫 + 本機 FFmpeg，零外部依賴）與 [scripts/capture_webgl_frames.mjs](../scripts/capture_webgl_frames.mjs)（純 Node.js 原生 WebSocket + 系統內建 Chrome/Edge，免 `npm install`）。

---

## 一、端到端全自動無頭成片流程（完全不開視窗）

從 `programmatic-video` 目錄執行：

### 步驟 1：AI 依題材選出風格與色票
```powershell
node scripts/v2_cli.mjs recommend-style "AI 系統架構 3D 點雲"
node scripts/v2_cli.mjs recommend-color "AI 系統架構 3D 點雲"
```

### 步驟 2：無頭擷取 WebGL2 / Canvas2D 藝術鏡頭序列幀
```powershell
# 單幀快速預覽（QA 驗收用）
node scripts/v2_cli.mjs render-shot 3d:point-morph out/preview.png --frame 60

# 逐幀輸出 PNG 序列（例如 0..119 共 4 秒 @ 30fps）
node scripts/v2_cli.mjs render-shot 3d:point-morph out/frames/shot_01 --start 0 --end 119 --width 1920 --height 1080
```

### 步驟 3：宣告式 JSON 渲染、片段快取與廣播級混音成片
先複製 [assets/examples/render.spec.example.json](../assets/examples/render.spec.example.json) 修改為本案規格，再執行：
```powershell
# 先機械檢查（0.1 秒印出快取命中與完整 FFmpeg 指令）
python scripts/headless_pipeline.py assets/examples/render.spec.example.json --dry-run

# 正式無頭渲染（自動偵測 h264_nvenc / qsv / amf 硬體加速，無則回退 libx264）
python scripts/headless_pipeline.py my_case/render.spec.json --encoder auto
```

---

## 二、`render.spec.json` 支援能力總表

| 欄位 | 說明與可用值 |
| :--- | :--- |
| `clips[].type` | `frames_dir`（序列幀）、`video`（支援 `cutFrom`/`cutTo` 自動 `setpts` 變速匹配 `duration`）、`image`（支援 `kenBurns: { zoomStart, zoomEnd }`）、`color` |
| `clips[].transition` | `{ "name": "fade" | "dissolve" | "wipeleft" | "smoothleft" | "circleopen" | "radial", "duration": 0.4 }` |
| `audio` | `voiceover`（主軸旁白）、`bgm`（自動循環 + `bgmFadeIn`/`bgmFadeOut`）、`ducking: true`（`sidechaincompress` 旁白發聲自動壓低 BGM）、`loudnorm: true`（EBU R128 `-14 LUFS` 響度標準化） |
| `tuneGrain` | 設為 `true` 時以 `libx264 -tune grain` 保護水墨、宣紙與 Risograph 網點顆粒 |
| 自動片段快取 | 每幕依 JSON 參數計算 SHA-256 雜湊存於 `.render_cache/`；微調單一鏡頭時未改動的幕自動跳過重算（加 `--no-cache` 可強制重算） |

---

## 三、Raw RGBA 串流 Pipe（進階零磁碟暫存寫入）

在自訂 Python 逐幀腳本中，可直接匯入 `headless_pipeline.open_raw_rgba_pipe(out_path, width, height, fps, encoder)`，將每幀 `rgba` bytes 直接寫入 `proc.stdin`，不產生任何磁碟 PNG 暫存檔。
