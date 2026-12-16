# 動效元件與選用方式

要直接套用，從[離線模板預覽](../assets/examples/motion-gallery.html)選取卡片，將[模板 ID](motion-templates.md)寫進[場景表](cue-production.md)。下列家族可用於組合更複雜的鏡頭。若需跨領域標準動效／運鏡編號（#001–#264）與精確秒數／緩動公式，可併查[Motion Prompt 264 項手冊](motion-prompt-catalog.md)（`v2_cli.mjs motion-prompt-search`）。

以下是跨多個 scene、layout container、cell、layer 與 motion event 整理出的 component 家族，不是按影片編號建立的清單。單一影片可同時使用多個 component；同一個 component 也可出現在多支影片與多個 cell。名稱是本 skill 的設計詞彙，不代表複製任何來源作品。

先圈出本鏡的主體、文字與揭示位置，再從下列元件選動作。多個動作可共享畫面，分別指定屬性與起訖幀。

## 文字家族

| Recipe | 核心屬性 | 適用 | 失效條件 |
|---|---|---|---|
| `word-cascade` | opacity, y, blur, stagger | hook、口語重音 | 長段落造成逐詞追逐 |
| `line-mask-reveal` | clip-path/mask, y | 標題、段落標 | mask 方向與閱讀方向衝突 |
| `headline-punch` | scale, tracking, weight | 關鍵字、數字 | 每個字都 punch，失去主次 |
| `character-assemble` | per-char x/y/rotate | 短 logo 字、章節名 | 字體未載入就量測 |
| `rolling-counter` | numeric interpolation | 指標、價格、年份 | 數值來源不可信或單位跳動 |
| `type-on` | glyph/word visibility | 程式、對話、搜尋 | 長句速度過慢或仿打字無意義 |
| `strike-highlight` | line/path draw | 更正、比較、標註 | 線條遮住正文 |
| `text-depth-stack` | duplicated layers, z/parallax | 潮流大字、標題卡 | 可讀性被 3D 效果犧牲 |

## 媒體與卡片家族

| Recipe | 核心屬性 | 適用 | 失效條件 |
|---|---|---|---|
| `masked-media-reveal` | mask/path progress | 圖片亮相 | 遮罩沒有指向資訊 |
| `media-card-rise` | y, scale, opacity | 清單、案例、產品 | 卡片與媒體同 transform 失真 |
| `stacked-cards` | z-order, offset, scale | 多案例、步驟 | 同屏層數過多 |
| `focus-crop` | object-position, scale | 人物／產品聚焦 | 裁掉必要主體或文字 |
| `parallax-depth` | layer-specific transform | 建立空間 | 所有層同速，沒有深度 |
| `before-after-wipe` | clip boundary | 對比、變化 | 兩圖未對齊同一基準 |
| `carousel-snap` | x, scale, emphasis | 選擇、比較 | 速度太快而無法辨識內容 |
| `picture-in-picture` | frame, crop, z | 解說、證據 | 主次不明或同時搶注意 |

## 圖形與資料家族

| Recipe | 核心屬性 | 適用 | 失效條件 |
|---|---|---|---|
| `path-draw` | stroke-dashoffset | 流程、路徑、因果 | 裝飾線被誤讀成連線 |
| `node-sequence` | node reveal + connector | 步驟、系統 | reveal 順序不等於因果 |
| `bar-grow` | scaleY/height from baseline | 數值比較 | 基線漂移或軸刻度不一致 |
| `radial-progress` | arc length | 單一比例、倒數 | 多分類硬塞成圓環 |
| `map-route` | path + moving carrier | 地理／網路路徑 | 地圖比例與路徑語意不明 |
| `scanline-diagnostic` | linear sweep + local highlight | 技術檢測 | 長時間循環成裝飾 |
| `state-morph` | matched geometry | 狀態轉換 | 兩端拓撲不相容仍硬 morph |
| `exploded-view` | world transform + labels | 結構、拆裝 | 零件不回到真實關係 |

## 空間、鏡頭與轉場家族

| Recipe | 核心屬性 | 適用 | 失效條件 |
|---|---|---|---|
| `camera-push` | scene scale/translate | 強調、進入細節 | layer 各自縮放造成漂移 |
| `camera-pull-reveal` | camera out + context | 揭露全貌 | 一開始沒有可辨識焦點 |
| `match-position-cut` | aligned subject bounds | 跨場連續 | 位置相似但語意無關 |
| `velocity-slide` | matched exit/entry velocity | 章節切換 | 切點速度或方向斷裂 |
| `carrier-wipe` | foreground carrier | 高能轉場 | carrier 沒有場景內理由 |
| `shape-tunnel` | scale-through aperture | 深入下一層 | 穿越過程失去視線焦點 |
| `depth-rack` | focus/blur + subtle scale | 前後景轉移 | 必要資訊被模糊 |
| `orbit-explain` | camera/object rotation | 立體結構 | 旋轉遮住關鍵零件 |

## 質感家族

| Recipe | 核心屬性 | 適用 | 失效條件 |
|---|---|---|---|
| `grain-lock` | seeded texture | 統一材質 | 每幀隨機造成閃爍 |
| `light-sweep` | gradient/mask | 材質或完成訊號 | 無限循環、過曝 |
| `breath-before-hit` | visual stillness → impact | 高潮前的視覺對比 | 每段都使用而失去對比 |
| `ambient-loop` | seamless low-amplitude state | 真正持續運作的視覺狀態 | 非必要元素也持續動 |

## 選用順序

1. 先選資訊任務：揭露、關係、強調、連續。
2. 再選內容家族：文字、媒體、圖解、空間、質感。
3. 選一個主 recipe；最多一個輔助 recipe。
4. 寫出 enter／hold-action／exit 的 frame 範圍。
5. 用最長文案、最密資料與最極端畫幅驗證。
6. 若移除 motion 後資訊完全不受影響，優先刪除它。

