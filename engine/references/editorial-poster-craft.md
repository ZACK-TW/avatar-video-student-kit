# 動態平面落版與美術館級合成規範（Editorial Poster-in-Motion Craft Standard｜v6.8）

本規範將「**每一段、每一個轉場皆為具時間張力的平面落版設計**」確立為 `programmatic-video-studio` 的核心美學基準，徹底杜絕「圓角 SaaS 卡片簡報＋死板黑體＋人物靜態貼圖」的廉價感。

---

## 1. 禁止簡報化紅線（Hard Design Red Lines）

1. **禁止圓角簡報卡堆砌**：除非專案明確指定軟體介面展示，否則不使用一律 `border-radius: 16px` 配淡灰漸層的卡片簡報佈局；改採 **0px 銳利建築色塊切割、滿版印刷分欄、報紙／展覽海報／票券（Admission Ticket）／漫畫破格版式**。
2. **禁止死板單一黑體撐全場**：標題、數字與標語嚴禁全片只用無襯線黑體（Gothic）。必須建立**雕刻感混排系統**：
   - 中文主標：`SourceHanSerifTC-Heavy`（雕刻大明體）＋ `GenRyuMinTW` / `GenWanMinTW`（秀麗明體）
   - 巨型展示英數：`Impact` / `Agency FB` / `Gill Sans Ultra Bold Condensed`（超壓縮工業海報字，與正文拉出 **5:1–10:1 極端字級反差**）
   - 技術註腳／條碼／頁碼：`Consolas` / `Cascadia Mono` 等寬字＋程序條碼＋十字對位標（Swiss Folio Chrome）
   - 節奏穿插：適度結合**直排中文**與 **90° 旋轉展示大字**打破水平閱讀慣性。
3. **禁止人物半身懸空切邊**：無論 Live2D 角色或去背插畫人物，**嚴禁褲頭／腰線憑空懸浮在畫面中央上方**。人物只有兩種合法構圖：
   - **貼底錨定（Bottom-Grounded）**：人物底部延伸至 `y + size >= H`（如 `1085..1105`），自然從畫框下緣升起；
   - **版面精準裁切（Panel-Clipped）**：使用 `ctx.clip()` 完整裁切於雜誌插圖框、建築拱門（`archClipPath`）或斜切漫畫格內。
4. **禁止靜態講述頁**：不只是片頭／片尾需要設計，**每一段講述內容與每一個轉場都必須具備時間性節拍**（詞錨觸發色塊進場、光柱位移、毛筆劃線、3D 軌道繞行、印章落款或層次反轉）。

---

## 2. Photoshop 等級合成語法（`assets/lib/editorial-craft-fx.js`）

所有專案可直接載入核心引擎 `programmatic-video/assets/lib/editorial-craft-fx.js`（共匯出 `BrushFX`、`SpaceFX`、`PhotoshopFX`、`EditorialPrimitives`、`EditorialTransitions` 與 `withCleanContext`）：

| 視覺語法 | API 調用 | 設計用途與操作要領 |
|---|---|---|
| **文字簍空填圖遮罩** | `PhotoshopFX.drawTextKnockoutArt(ctx, text, x, y, font, artImg, f, opts)` | 以 `source-in` 將訂製插畫填入 200–450px 巨字輪廓，搭配細外框與偏移陰影，適合片頭快剪數字與品牌片尾。 |
| **孔版色彩增值疊印** | `PhotoshopFX.drawOverprintBlock(ctx, x, y, w, h, color, alpha, 'multiply')` | 模擬 Risograph 雙色油墨疊印，讓朱紅／松綠／明橘與底層插畫光學融合，取代呆板實心遮色片。 |
| **跨縫光學反白字** | `PhotoshopFX.drawDifferenceText(ctx, text, x, y, font, '#FAF8F2')` | 利用 `difference` 混合模式讓大字橫跨明／暗色塊縫線或動態斜光柱時自動反轉色彩（注意避開人物五官）。 |
| **雙重曝光人物疊影** | `PhotoshopFX.drawAvatarEcho(ctx, avatarCanvas, x, y, size, { echoes })` | 在主講人背後偏移印製 1–2 層炭墨／朱紅／松綠單色 `multiply` 或 `screen` 疊影，營造潮牌海報景深。 |
| **前後層文字人物穿插** | 背景實字 → 人物層 → 前景空心線框字 | **五官淨空鐵律**：巨字實心層放人物頭後；前景空心描邊字**只能穿過肩膀、胸口或下身衣擺，絕不可橫斬眼睛與鼻樑**。 |
| **FOCUS 眼部裁切與變形錨點** | `PhotoshopFX.drawPortraitSlice(...)` + `drawFocusHandles(...)` | 裁切 `man01` 眼部特寫（`sx:355, sy:148, sw:314, sh:96`）或加上 4 顆白底黑框 Photoshop 變形控制點方塊。 |
| **18 筆毫乾筆書法與圓相** | `BrushFX.drawBrushSlash / drawEnsoCircle / drawBrushSwath` | 以帶飛白、收鋒與墨點飛濺的真實多筆毫筆刷取代生硬直線、刪除線與標題底色矩形。 |
| **真 3D 幾何與前後層軌道** | `SpaceFX.draw3DSculpture` + `draw3DOrbits(..., { pass: 'back' \| 'front' })` | 透視投影旋轉二十面體／建築立方晶格；軌道分 `back`（人物前繪製）與 `front`（人物後繪製）形成真立體包覆。 |
| **6 款平面落版轉場** | `EditorialTransitions.compose(ctx, prevC, currC, p, type)` | `brush-sweep`（毛筆揮毫揭幕）、`manga-slash`（漫畫斜斬）、`block-slam`（色塊撞擊）、`swiss-blinds`（瑞士百葉）、`split-curtain`（雙幕對開）、`push-up`（海報上推）。 |

---

## 3. 素材多樣化策略：訂製插畫 × Live2D 多姿態混編 × 精選圖生影片

1. **訂製統一畫風主視覺插畫（必選）**：
   - 當文案需要場景意象（工作台、機構拆解、安全堡壘、階梯迭代、躍向地平線、終身學習等）時，主動規劃 4–6 張**共享同一印刷色票與版畫筆觸**的訂製插畫，經 `SpaceFX.drawArtMasked()` 配拱門／斜切遮罩與微幅 Ken Burns 視差融入構圖，絕不以空洞幾何方塊敷衍。
2. **突破 Live2D 單一正面限制：同角色多姿態混編**：
   - Live2D 預設角色（`man01`／`woman01`）負責**口播對嘴、自然眨眼與髮絲物理**；
   - 同時可調用 `live2d char/` 內建 18 組官方原畫姿態（或依 `man01_main.jpg` 參考生成同角色全身側走、回眸破格、工作室俯身等電影感姿態圖），執行：
     ```powershell
     node programmatic-video/scripts/v2_cli.mjs matte-pose "live2d char/man01_cross-arms.jpg" --out assets/pose_cross_arms.png --compact
     ```
     利用外緣 Flood-Fill 保留白色衣著並乾淨去背，穿插於片頭漫畫破格、高反差黑白疊影與章節轉折鏡頭。
3. **少量精準導入 Google Flow（Omn 1.2 Flash）圖生影片（選配）**：
   - 當某段關鍵鏡頭包含**純編程難以自然呈現的有機動態**（如手繪水流、布料飄動、角色大幅動作演繹）時，可先備妥符合本片色票與角色一致性的關鍵圖，少量使用 Google Flow（`Omn 1.2 Flash`）生成短循環或局部動作素材，再以本管線的平面落版、遮罩與文字排版精準疊合。

---

## 4. 節奏音訊與母帶規範

- **片頭／片尾音樂**：若使用者指定「進講述段不放背景音樂」，則片頭音樂必須於首句人聲開口前**完全淡出至靜音（`0.0`）**；講述段**嚴格 0% BGM**；片尾音樂於尾句結束後再平滑淡入並自然收尾。
- **節奏 Foley 音效**：依視覺切換點、漫畫破格、毛筆揮毫、快門閃切、印章落款與斜帶滑出精準配置短促瞬態音效，能量壓低於人聲以免遮蔽口播。
- **母帶標準**：`48 kHz` 立體聲，人聲響度目標約 `-16 LUFS`（True Peak `<= -1.5 dBFS`）。

---

## 5. 防卡死高速算片與 100% 確定性檢查

1. **強制狀態隔離（防跨場景跳幀漂移）**：
   - 每一個 `renderSingleScene` 必須包裹 `EditorialCraftFX.withCleanContext(ctx, W, H, () => { ... })`（且離屏 `avatarCanvas` 每次算繪前 `save/setTransform/clearRect/restore`），確保任意跳幀皆通過 SHA-256 位元一致性驗證。
2. **高速 JPEG 管線多線程無頭算片（防豐富紋理幀卡死 CDP）**：
   - 含有高密度紙紋與訂製插畫的 1920×1080 畫面若用無損 PNG 經 CDP Base64 傳回，單幀可達 4–5 MB，極易在 Node 24 造成 WebSocket 阻塞。
   - 統一使用 **`v2_cli.mjs render-video`**（內建 `image/jpeg` q=0.97 管線餵 FFmpeg `-vcodec mjpeg` 直壓 `libx264 -crf 17`，載荷縮減 10×、4 Worker 並行算完 4,140 幀約 3 分鐘，並於 `finally {}` 強制清理 `%TEMP%` 瀏覽器暫存目錄）：
     ```powershell
     # 1. 擷取關鍵幀圖卡＋自動驗證跨場景 SHA-256 確定性
     node programmatic-video/scripts/v2_cli.mjs render-video snapshots index.html --out 05_預覽驗收/style_frames --frames 22,54,300,635,1495,3030,4030 --check-determinism

     # 2. 渲染開場試播片
     node programmatic-video/scripts/v2_cli.mjs render-video pilot index.html --out 05_預覽驗收/pilot.mp4 --audio assets/master_audio.wav --start 0 --end 385

     # 3. 4 線程並行渲染全片成片
     node programmatic-video/scripts/v2_cli.mjs render-video full index.html --out 06_成片交付/final_16x9.mp4 --audio assets/master_audio.wav --workers 4
     ```
3. **交付前必做肉眼審圖**：每批 Style Frame 與成片 4×4 聯絡表都必須逐格檢視，確認「無五官遮擋、無浮空腰線、無越界字元、無殘影手臂」後才宣告交付。
