# QA and Delivery

## 先做機械檢查

對 `video.project.json` 執行：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/validate-project.ps1 -ProjectPath <project-folder>
```

它只阻擋可機械證明的問題：必要欄位、整數範圍、ID 重複、scene 越界、入口與素材檔缺失。美感與節奏由人工審查，不把主觀意見偽裝成測試失敗。

## 四維自動化 QA 閉環（v4）

除既有 `pointcloud_render_qa.mjs qa`（時間軸跳幀一致、pops/jumps/holds、Luma Flicker、光流 Shimmer）之外，交付前應依序執行以下三項本機零依賴自動化檢核（皆可透過 `node programmatic-video/scripts/v2_cli.mjs` 呼叫）：

1. **美學與品牌色票閘門（`look-qa`）**：
   - 使用 CIEDE2000 檢核主色群是否貼合品牌色盤（`--profile zandclass_01` / `zandclass_01_dark` / `zs_001` / `flat` / `cinematic`），同時檢驗純黑／純白裸底比例、高飽和越界、暗部 20% 礦物色溫與平坦區紙齒細度（`toothRms`）。
   - 指令：`node programmatic-video/scripts/v2_cli.mjs look-qa out/film.mp4 --at 1,5,12 --profile zandclass_01 --compact`
2. **中英文閱讀停留秒數與安全區檢核（`readcheck`）**：
   - 頁面實作 `window.TEXTS(t)` 回報可見文字與像素框（或加 `--dom-fallback` 掃描可見 DOM 文字），依中文 `字數 ÷ 4.5 + 1.5s`（國小教材加 `--preset elementary`，改為 `÷ 3.2`）驗證字卡與字幕不會過快切走，並可加 `--safe reels|tiktok|shorts` 檢查平台 UI 遮擋區。
   - 指令：`node programmatic-video/scripts/v2_cli.mjs readcheck project/index.html --preset adult --compact`
3. **盲測 A/B 視覺對比聯絡表（`ab-sheet`）**：
   - 修訂版本或比對參考圖時，將圖片亂數編號 `A / B / C` 排於中性灰底並附加局部細節放大列，答案另存 `.key.json`，審片完成前不偷看檔名，避免確認偏誤。
   - 指令：`node programmatic-video/scripts/v2_cli.mjs ab-sheet old.png new.png --crop 0.2,0.2,0.25,0.25 --out qa/ab_01.png`

> **裁決優先序**：量化指標僅作下限防呆（抓明顯跑色、過曝、切字），不代表美感滿分。任何衝突一律遵守：`使用者明示 > 風格契約（ZANDCLASS_01 / Style Card）> 參考目標 > 盲測審片 > 量化指標`。

## 視覺證據

每次交付至少建立：

1. `contact-sheet`：全片等距抽樣，再加所有 scene 邊界。
2. `transition-strip`：每個轉場取前 2–4 幀、切點與後 2–4 幀。
3. `text-extremes`：最長標題、最多行、最大數字與最密標籤。
4. `detail-crops`：重要 logo、標籤、connector、產品與臉部的 2x／4x crop。

聯絡表適合找節奏與構圖漂移；動作條適合找白閃、跳位、速度不連續與一幀錯誤。兩者不可互相替代。

## 確定性

- 同一 frame 重複輸出兩次並比較 hash。
- 直接 seek 到 frame 與從 0 順播到同 frame 的畫面要一致。
- 固定 viewport、device scale factor、字體、locale、timezone 與 seed。
- Canvas 每幀先 reset/clear 再依 frame 重畫；WebGL 的可變 uniforms 從 frame 直接計算。
- 不允許時間戳、隨機 UUID、網路回應順序或牆鐘時間進入畫面。

## 文字與資料

- 原文、顯示文字、字幕與旁白逐項核對。
- 數字、單位、日期、專名、logo、大小寫與小數位正確。
- 字體實際載入，不以 fallback 字型的量測值排版。
- 逐一檢查 overflow、clip、safe area、對比與靜音觀看可理解性。
- 圖表與圖解回查資料來源；沒有資料時不要做看似精確的視覺化。
- 以 `scripts/audit-fonts.py` 檢查實際字型 metadata、weight、基本 glyph 覆蓋與內嵌授權；商業交付再核對 `fonts` manifest、外部授權證明與可否散布字型檔。
- 英文 display 與繁中 fallback 都要實際載入；不得因 fallback 看似相近就宣告通過。

## 轉場與 motion

- 背景不透明，沒有白閃、黑幀或透明縫。
- carrier 在切點前後連續；位置、方向、比例與速度符合設計。
- motion current 未被無理由打斷。
- 沒有 idle wobble、永續脈衝或無目的粒子。
- 重要文字有足夠 hold；高潮前後有節奏對比。
- reduced-motion 或靜態 fallback 保有主要資訊。

## 聲音

可透過既有 `C:\Users\user\Documents\Codex\tools\sandbox.cmd` 使用 `ffprobe` 檢查時長、codec、sample rate、channel layout，並用 `ffmpeg` 做 loudness、silence、black frame 與音畫 mux 檢查。每次仍要查詢實際版本；完整本地工具說明見 [local-toolchain.md](local-toolchain.md)。

至少確認：

- 影片與音訊預期長度一致。
- 旁白可懂，音樂與音效不遮蔽必要語音。
- impact、切點、字幕與嘴型在預定 frame 對齊。
- 片頭片尾沒有意外爆音、截斷或長靜音。
- loop 有無縫接點，J/L cut 的來源關係清楚。

## 效能

- 只在 frame 變動時重繪；暫停時停止 requestAnimationFrame loop。
- 預先載入並快取素材；不要每幀解碼或建立新大型物件。
- DOM 大量元素改用 Canvas/SVG group；高密度粒子才考慮 WebGL。
- motion blur 採樣是可選且昂貴的最終效果，不能修補錯誤 timing。

## 交付摘要格式

```text
成果：<輸出檔、原始碼與 manifest>
規格：<width × height, fps, durationFrames, audio>
實作：<renderer、主要 scenes、motion families>
驗證：<實際執行的命令與結果>
未驗證：<缺少工具／素材／授權而未執行的項目>
殘餘風險：<仍需人工或目標環境確認的內容>
```

