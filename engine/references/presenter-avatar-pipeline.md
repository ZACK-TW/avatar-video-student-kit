# v6.3 統一人物／虛擬主播合成管線（HeyGen × Live2D / Anime2.5DRig）

本管線透過統一的「講者圖層契約（Presenter Layer）」，將 **路線 1（HeyGen 真人 Avatar）** 與 **路線 2（See-through + Anime2.5DRig / Live2D Cubism 透明人物影片）** 完整收斂至本專案的零依賴、確定性編程式影片製程中。

- **舞台排版引擎**：[assets/lib/presenter-layer.js](../assets/lib/presenter-layer.js)
- **預處理與極速合成腳本**：[scripts/presenter_prep.mjs](../scripts/presenter_prep.mjs)（`v2_cli.mjs presenter-prep` / `presenter-composite`）
- **離線互動預覽與無頭範本**：[assets/examples/presenter-studio.html](../assets/examples/presenter-studio.html)

---

## 一、快速上手：四種日常實戰工作流

### 場景 1：HeyGen 綠幕人物 → 去背預處理＋抽取語音對齊字幕

在 HeyGen 生成時建議將背景設為純綠幕（`#00b140` 或 `#00ff00`），下載 MP4 後一次完成去背、Despill、抽取 `voice.wav`（供 `whisper_to_cues.py` 產字級 `timing.json`）與確定性逐幀音量包絡 `rms.json`：

```powershell
# 同時產出：voice.wav + rms.json + 透明 VP9 WebM + 確定性逐幀 PNG 序列 + presenter_manifest.json
node programmatic-video/scripts/v2_cli.mjs presenter-prep heygen_host.mp4 `
  --out-dir CASE/01_案名/02_素材/presenter `
  --key #00b140 --similarity 0.14 --blend 0.08 `
  --fps 30 --max-height 720 --to-frames --to-alpha vp9 --compact
```

> 若輸入本身已是 **Anime2.5DRig** 或 **Live2D** 匯出的透明 WebM／ProRes MOV，**省略 `--key`** 即可原樣保留 Alpha 通道並自動抽取 `voice.wav`、`rms.json` 與逐幀 PNG。

---

### 場景 2：圓形／圓角方框講者浮窗置頂（最常用：人物在編程式影片最上層）

無須重算整個網頁，FFmpeg 直接於安全區疊加抗鋸齒圓形或圓角方框（自動避開 16:9 底部字幕帶與 9:16 右側平台按鈕，且自動以頭部焦點 `--focus-y 0.20` 裁切不切頭）：

```powershell
# 16:9 右下角圓形頭像框（含主題強調色邊框）
node programmatic-video/scripts/v2_cli.mjs presenter-composite `
  --mode pip-circle `
  --bg out/main_mg.mp4 `
  --presenter heygen_host.mp4 `
  --anchor br --size 260 --border-color "#5b8cff" --border-width 6 `
  --focus-y 0.20 --out out/final_pip.mp4 --compact

# 改用圓角方框（pip-squircle）並即時去綠幕
node programmatic-video/scripts/v2_cli.mjs presenter-composite `
  --mode pip-squircle --key green `
  --bg out/main_mg.mp4 --presenter heygen_green.mp4 `
  --anchor bl --size 280 --out out/final_squircle.mp4 --compact
```

---

### 場景 3：人物做影片底層 ＋ 透明 MG 動效疊加在最上層（`bg-host`）

先用既有 `export-alpha` 把任何 120 款 MG 或 81 款文字動效算成透明 WebM（`yuva420p`），再用 `bg-host` 直接疊在 HeyGen 真人講述影片上方：

```powershell
# 1. 輸出透明通道 MG 動效
node programmatic-video/scripts/v2_cli.mjs export-alpha `
  programmatic-video/assets/examples/mg-kit-gallery.html out/alpha_frames `
  --query "demo=mg-diagram:metric-with-sparkline&palette=look:midnight&render=1&alpha=1" `
  --start 0 --end 119 --alpha-out out/mg_overlay --alpha-format vp9

# 2. 人物置於底層，透明 MG 疊於上層（--scrim 1 可微壓暗人物背景提升字體可讀性）
node programmatic-video/scripts/v2_cli.mjs presenter-composite `
  --mode bg-host --scrim 1 `
  --presenter heygen_host.mp4 `
  --overlay out/mg_overlay.webm `
  --out out/final_host_bg.mp4 --compact
```

---

### 場景 4：36/64 左右分屏（`split-left` / `split-right`）

適合教學、財報解讀與網頁實證巡游（左側人物講述、右側 120 款 MG 圖解）：

```powershell
node programmatic-video/scripts/v2_cli.mjs presenter-composite `
  --mode split-left `
  --bg out/main_mg.mp4 --presenter heygen_host.mp4 `
  --bg-color "#090d1a" --out out/final_split.mp4 --compact
```

---

## 二、YouTube 音量規範自動標準化（`-14 LUFS / -1.0 dBTP`）

`v2_cli.mjs render-video` 與 `presenter-composite` 均已內建**兩段式線性 EBU R128 響度標準化（Two-pass `loudnorm`）**，成片封裝時預設自動對齊 YouTube / Shorts / Reels 規範（**`-14.0 LUFS`、真峰值上限 `-1.0 dBTP`、LRA `11 LU`**，全靜音音檔自動跳過不報錯）：
- 預設開箱即用，不需額外傳參數。
- 若需依片型微調 `± dB`：可加 `--audio-gain +1`（變 `-13 LUFS`）或 `--audio-gain -1.5`（變 `-15.5 LUFS`），或直接指定 `--target-lufs -14 --true-peak -1.0`；若要完全保留原始音量可加 `--no-loudnorm`。

---

## 三、進階：在 HTML/Canvas 內與 120 款 MG 同畫布確定性合成（支援 2.5D 去背夾心層與跨鏡平滑轉場）

若要做到**「全幅開場 → 36/64 分屏 → 圓框浮窗（附真實音訊 RMS 聲波光環）→ 2.5D 去背夾心層（大標題在人物後、數據卡在人物前）」**等動態鏡頭變形，請在場景 HTML 引入 `presenter-layer.js` 並載入 `presenter-prep --to-frames` 產出的透明 PNG 序列：

```html
<script src="../lib/color-system.js"></script>
<script src="../lib/presenter-layer.js"></script>
```

核心 API：
- `PresenterLayer.evalTimeline(frame, segments, W, H)`：純 `frame` 函數，在 `full-bleed` / `split-left` / `pip-circle` / `pip-squircle` / `pip-frame` / `cutout-sandwich` / `hidden` 間平滑三次緩動變形。
- `PresenterLayer.draw(ctx, W, H, frame, media, config, theme)`：自動套用 16:9／9:16 安全區、頭部焦點裁切、音訊 `rmsByFrame[frame]` 聲波光環、`MGStageKit.ThemeFrame` 外框與色相軟陰影。
- `PresenterLayer.getSafeMargins(W, H)`：16:9 自動預留底部 `15.5%` 字幕保護帶；9:16 自動預留底部 `22%` 與右側 `16%` 平台按鈕保護區。

---

## 三、路線 2（See-through ＋ Anime2.5DRig / Live2D）準備清單

1. **單圖拆層**：將 1 張固定頻道角色立繪丟入 [See-through HF 線上版](https://huggingface.co/spaces/24yearsold/see-through-demo) 拆出分層 `.psd`（Apache-2.0）。
2. **一次微調、長期複用**：若眼白／口腔邊緣有輕微毛邊，進 PS / Photopea 微調一次並保存母版 PSD。
3. **快速動起來**：將 PSD 拖入 [Anime2.5DRig](https://852wa.github.io/Anime2.5DRig/)（MIT，免裝 Cubism），或進 Live2D Cubism 錄出**透明背景 WebM / ProRes MOV**。
4. **接入本專案**：執行 `v2_cli.mjs presenter-prep avatar.webm --out-dir ... --to-frames`，即刻享受與 HeyGen 相同的全套版位、33 套色票、120 款 MG 與字級時間軸對齊。
