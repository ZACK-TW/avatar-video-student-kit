# Motion Prompt 264 項標準動效／運鏡／圖解／視覺語彙與移植手冊

本文件整合 [Motion Prompt](https://github.com/showheyohtaki/motion-prompt)（**MIT License © 2026 Shohei Ohtaki**）共 **11 包、264 項** 帶精確秒數、緩動規格、繁中／英文標準名稱與純函式 Canvas 2D 範例的動效與視覺語彙庫，並以**零外部依賴、離線優先**方式納入本製程。

- **本機 100% 離線動態預覽畫廊**：[motion-prompt-gallery.html](../assets/examples/motion-prompt-gallery.html)（直接以瀏覽器開啟即可離線動態播放全 11 包／264 項，含 `artstyle` 27 張 MIT WebP 圖片、逐幀拖曳、多選清單複製與 `?demo=001&render=1` 無頭算片）
- **離線雙語目錄**：[motion-prompt-catalog.json](../assets/data/motion-prompt-catalog.json)（11 包／264 項完整繁中名稱、意義、對 AI 說法、英文精確 Spec 與本製程對應）
- **離線打包渲染器**：`programmatic-video/assets/lib/motion-prompt-packs/<pack>/pack.js`（全 11 包 MIT 原碼，附首行 MIT 授權宣告）
- **確定性 Canvas 2D 轉接器**：[motion-prompt-adapter.js](../assets/lib/motion-prompt-adapter.js)（`MotionPromptAdapter`）
- **本機離線查詢與按需下載 CLI**：`node programmatic-video/scripts/v2_cli.mjs motion-prompt-list / motion-prompt-search / motion-prompt-spec / motion-prompt-fetch`
- **互動線上畫廊**：https://showheyohtaki.github.io/motion-prompt/

---

## 一、11 包（264 項）與本製程對應總表

| 編號 | Pack | 項目數 | 繁中分類與涵蓋內容 | 本製程對應模組與操作文件 | 使用方式 |
|---|---|---|---|---|---|
| `#001–#024` | `motion` | 24 | Motion Graphics 動態手法（登場、文字動態、動態質感、遮罩／形狀／液態／穿越轉場、掃光、Glitch、震動） | [動效編排](../../programmatic-motion/SKILL.md) · [motion-recipes.md](motion-recipes.md) · `motion-prompt-adapter.js` · `kinetic-text-engine.js` · `motion-physics.js` | 直接執行 Canvas 2D 函式，或依 Spec 數值轉譯至 `renderFrame(frame)` |
| `#121–#144` | `motion2` | 24 | Motion Graphics 第 2 彈（預備動作、跟隨、彈跳、拍二定格、文字亂碼／波浪／路徑／遮罩、Line Boil、推移／百葉窗／立方體／翻頁／碎裂、分解圖、分割畫面） | [動效編排](../../programmatic-motion/SKILL.md) · [editorial-poster-craft.md](editorial-poster-craft.md) · `editorial-craft-fx.js` · `mg-fx-transitions-kit.js` | 直接執行或對應 `editorial-craft-fx.js` 與 MG 轉場套件 |
| `#025–#048` | `camera` | 24 | 運鏡與轉場（橫搖、直搖、Dolly in、Zoom in、跟拍、環繞、升鏡、希區考克變焦、焦點轉移、手持、FPV、荷蘭角、慢動作、速度漸變、Match cut、Whip pan、J/L-cut） | [motion-language.md](motion-language.md) · [audio-concept.md](audio-concept.md) · `cinematic-camera.js` · `mg-stage-kit.js` | 用於分鏡提案、CameraRig 參數或轉譯為 Google Flow／Veo 提示詞 |
| `#169–#192` | `camera2` | 24 | 運鏡與轉場第 2 彈（進階運鏡、視角構圖與景別切換） | [motion-language.md](motion-language.md) · [audio-concept.md](audio-concept.md) · `cinematic-camera.js` | 同上；規劃運鏡與 Google Flow 提示詞 |
| `#049–#072` | `ui` | 24 | UI 元件名稱（介面零件與互動微動效） | [mg-motion-kits.md](mg-motion-kits.md) · `mg-cards-ui-kit.js` | SaaS／軟體教學片與介面劇場，以實際事件／影格驅動取代範例游標 |
| `#073–#096` `#145–#168` `#241–#264` | `lp` / `lp2` / `lp3` | 72 | Landing Page 與網頁動態效果（視差、捲動吸附、卡片與版面互動等） | [mg-motion-kits.md](mg-motion-kits.md) · `mg-cards-ui-kit.js` · `mg-diagram-kit.js`（PageCam） | 產品解說、網頁證據巡游與品牌介紹片 |
| `#097–#120` | `photo` | 24 | 攝影光線、鏡頭與調色（逆光、輪廓光、散景、耀光、魚眼、色差、暗角、高／低調、雙色調、Teal & Orange、底片顆粒、漏光、多重曝光） | [artistic-styles.md](artistic-styles.md) · [audio-concept.md](audio-concept.md) · `cinematic-post-pipeline.js` · `color-system.js` | **純語彙與提示詞用途**（不移植 Canvas 範例碼）；用於提案、後製調色與 AI 生成提示詞 |
| `#193–#216` | `artstyle` | 24 | 圖像生成畫風（水彩、厚塗油畫、水墨、浮世繪、點描、麻膠版畫、彩繪玻璃、普普、Art Deco/Nouveau、Risograph 孔版、層疊紙雕、線稿、像素、體素、黏土、藍圖等） | [artistic-styles.md](artistic-styles.md) · [editorial-poster-craft.md](editorial-poster-craft.md) · `style-director.js` · `mg-styles-pack.js` | **純語彙與提示詞用途**；用於 Style Contract 與訂製統一畫風插畫提示詞（略去最後一行範例擦除說明） |
| `#217–#240` | `diagram` | 24 | 資料圖解與圖表（文氏圖、2×2 矩陣、邏輯樹、金字塔、心智圖、流程圖、循環圖、魚骨圖、散佈／泡泡／熱力／雷達／儀表／組合／象形／100% 堆疊／甘特／時間軸／漏斗／顧客旅程／矩形樹狀／泳道／V 形流程／同心圓） | [圖解影片](../../programmatic-diagram-video/SKILL.md) · `mg-diagram-kit.js` | 先建立資料模型與完整靜態 key pose，再按需套用逐步建構節奏 |

---

## 二、本機離線 CLI 用法（零網路即可查詢 264 項規格）

```powershell
# 1. 列出全 11 包總覽與本製程對應
node programmatic-video/scripts/v2_cli.mjs motion-prompt-list --compact

# 2. 列出特定 pack（可逗號串接同領域多包）
node programmatic-video/scripts/v2_cli.mjs motion-prompt-list --pack motion,motion2 --compact
node programmatic-video/scripts/v2_cli.mjs motion-prompt-list --pack camera,camera2 --compact
node programmatic-video/scripts/v2_cli.mjs motion-prompt-list --pack diagram --compact

# 3. 繁中／英文雙語關鍵字檢索
node programmatic-video/scripts/v2_cli.mjs motion-prompt-search "遮罩 標題" --pack motion,motion2 --compact
node programmatic-video/scripts/v2_cli.mjs motion-prompt-search "dolly zoom" --pack camera,camera2 --compact

# 4. 查閱精確秒數、緩動公式、本製程對應，或直接生成 Google Flow / Veo / Imagen 提示詞
node programmatic-video/scripts/v2_cli.mjs motion-prompt-spec 005 032
node programmatic-video/scripts/v2_cli.mjs motion-prompt-spec 032 --prompt --subject "桌上的手沖咖啡杯" --style "ZANDCLASS_01 編輯插畫" --aspect 16:9

# 5. 按需下載原始 MIT Canvas 2D 元素與所屬 Pack Kit（自動快取，支援 MOTION_PROMPT_BASE 指向本機 clone）
node programmatic-video/scripts/v2_cli.mjs motion-prompt-fetch 001 kit:motion --out out/mp_cache
```

---

## 三、確定性移植規範（接入 `window.renderFrame(frame)`）

Motion Prompt 每個可執行元素都是無狀態純函式 `CELLS[i](ctx, cardW, cardH, u)`（`0 <= u < cycle`，無牆鐘、無執行期亂數），與本製程「任意跳幀確定性」完全一致。移植時遵守以下五條紀律：

1. **時間槽位紀律（伸縮停留，不扭曲進退場速度）**  
   使用 `MotionPromptAdapter.frameToU(frame, fps, { cycle, mode, startFrame, totalFrames, holdAt, exitStart })`：
   - **循環背景／指示器**：`mode: 'loop'`（`u = t % cycle`）。
   - **進場後停留（標題／字卡）**：`mode: 'hold'`（`u = Math.min(t, holdAt)`，絕不讓 `u` 跑進退場段）。
   - **完整進出場（套入固定時段或替換既有鏡頭）**：`mode: 'in-out'`，優先拉長或縮短 `holdAt` 停留段，保持進退場原本的緩動速度；僅在鏡頭總長短於「進場＋退場」總和時，才等比縮放時間並在交付報告中註明。
2. **多包作用域隔離（Scope Isolation）**  
   不同 pack 的 kit 會宣告相同的頂層變數（`CW`、`CH`、`CYC`、`C`、`CELLS`）。**嚴禁將兩個 kit 貼在同一個全域腳本內**；每個 pack 必須包在各自獨立的 IIFE 或 ES Module 中，匯出時冠上 pack 前綴（例如 `motion_001`、`camera_032`）。
3. **卡片座標與向量縮放**  
   一律透過 `MotionPromptAdapter.drawCell(ctx, cell, u, { x, y, width, height, cardW, cardH, fit: 'contain' })` 繪製：永遠傳入該 pack 原生 `(cardW, cardH)`，並以 `ctx.scale()` 向量縮放至 1920×1080 或 1080×1920，確保字體與幾何銳利且裁切乾淨。若要疊在底圖或實拍上，移除元素首行的卡片底色繪製（如 `stage(k)`）並於報告記錄。
4. **品牌配色重映射（對接 `ColorSystem`）**  
   使用 `MotionPromptAdapter.mapColorSystemToKitPalette(theme, pack)` 將本製程 14-Token 色票一次映射給 kit 的 `C` 物件，不要逐一硬改元素內部的色碼字面值；同時確保改用隨包字型（`programmatic-video/assets/fonts/`）並在首幀前完成載入。
5. **MIT 授權首行保留（強制）**  
   凡移植 Motion Prompt 程式碼或套用其數值規格時，**必須保留首行授權宣告**：
   ```js
   // Motion Prompt #001 · MIT License (c) 2026 Shohei Ohtaki · https://showheyohtaki.github.io/motion-prompt/#001
   ```
   交付報告末尾應列出採用的編號、對應鏡頭、修改項目（如文案、色盤、去底）與範例連結。

---

## 四、Google Flow / Veo / Imagen 提示詞轉譯原則

- **影片生成（`camera` / `camera2` / `motion`）**：不貼程式碼；使用 `v2_cli.mjs motion-prompt-spec <id> --prompt` 由英文名稱＋Spec 轉為自然語言（主體、動作順序、各段秒數、緩動手感、起訖構圖、畫幅）。每鏡只放**單一明確運鏡**，並於報告標註「基於 `#ID`（生成模型僅將秒數視為參考）」。
- **靜態插畫與風格定調（`artstyle` / `photo`）**：以英文名稱＋描述媒材／光影／避免事項的 Spec 搭配本案主體與 `ZANDCLASS_01` 等風格契約；**不將 `photo` / `artstyle` 的 Canvas 範例碼直接當作產品特效移植**。
