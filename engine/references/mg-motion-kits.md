# v6.1 MG 動效完整庫操作手冊（120 款零依賴確定性 MG）

本手冊涵蓋 v6.1 的 **6 支零依賴核心 MG 引擎**，全數遵守 `window.renderFrame(frame)` 純函式確定性契約，並於統一離線畫廊一頁全覽、分類篩選與搜尋：

- **離線 120 款 MG 總畫廊**：[mg-kit-gallery.html](../assets/examples/mg-kit-gallery.html)（支援 `?demo=<id>&render=1&alpha=1` 無頭算片與透明匯出）
- **Motion Prompt 264 項跨領域標準語彙與轉接器**：[motion-prompt-catalog.md](motion-prompt-catalog.md) · [motion-prompt-adapter.js](../assets/lib/motion-prompt-adapter.js)（涵蓋 `motion`/`motion2`、`camera`/`camera2`、`ui`、`lp`/`lp2`/`lp3`、`diagram`，可離線以 `v2_cli.mjs motion-prompt-search / motion-prompt-spec` 查詢並透過 `MotionPromptAdapter` 確定性接入 `renderFrame(frame)`）

---

## 一、6 支 MG 核心引擎總表

| 引擎模組 | 收錄數量 | 涵蓋類別 | 統一入口 |
|---|---|---|---|
| [mg-backdrops.js](../assets/lib/mg-backdrops.js) | **12 款** | 淺 6 ＋ 深 6 零隨機動態幕底（含 `dot-field-wave` 科普點陣波、`pastel-mesh-flow`、`aurora-veil`、`beams-grid`） | `MGBackdrops.render(ctx, w, h, frame, id, opts)` |
| [mg-styles-pack.js](../assets/lib/mg-styles-pack.js) | **15 種** | 全套 15 種 2D MG 風格（MIT 路線：`flat-vector`、`line-art`、`isometric`、`clay-3d-soft`、`cel-boil`、`collage`、`liquid-2d`、`morph-pure`、`bauhaus`、`synthwave`、`aurora-glass`、`hanazi-9x16`、`paperclip`、`pixel`、`cyber-hud`） | `new MGStylesPack(canvas, opts).renderFrame(f, N, fps)` |
| [mg-stage-kit.js](../assets/lib/mg-stage-kit.js) | **6 子系統** | `CameraRig` 極緩推拉、四態讓位 `DemoteMachine`、`LongTakeWorld` 長鏡頭畫布、6 式基礎轉場、8 式 `ThemeFrame` 媒體外框、`HeroHighlight` | `MGStageKit.*` |
| [mg-diagram-kit.js](../assets/lib/mg-diagram-kit.js) | **5 模組** | `PageCam` 2.5D 網頁證據巡游／放大鏡／畫中畫／角框、5 式手繪標註、`SchematicKit` 一筆畫線稿、6 款基礎數據圖表、互動元件 | `MGDiagramKit.*` |
| [mg-cards-ui-kit.js](../assets/lib/mg-cards-ui-kit.js) | **40 款** | 14 款卡片／UI 入場（發牌、扇展、3D 環轉、克隆分身、Bento、中樞光管、波紋、瀑布牆）、8 款界面劇劇場（終端因果鏈、AI 輸入框、聲紋、程式碼走讀、選擇器）、9 款多素材同屏（照片堆疊、膠片帶、畫廊推軌、60/40 分屏、模糊底床）、9 款人物包裝／社群／品牌收尾 | `MGCardsUIKit.render(ctx, w, h, f, N, id, theme)` |
| [mg-fx-transitions-kit.js](../assets/lib/mg-fx-transitions-kit.js) | **39 款** | 11 款高衝擊 3D 運鏡光效（6f 急推、3D 爆炸拆解、貼面低飛、體積聚光、5×5 碎片爆散、動漫打擊幀、孔版錯位）、10 款擴充數據圖表（地圖圖釘、儀表自檢、示波尖峰、百點重分組、清單急剎）、13 式進階轉場（全黑重砸、粒子熔焊、游標擦除、光圈切、3D 翻面、墨滲、瓦片變形、字腔穿透）、5 式節奏蒙太奇 | `MGFxTransitionsKit.render(ctx, w, h, f, N, id, theme)` |

---

## 二、快速選卡與無頭算片指令

```powershell
# 1. 依口播語意與素材模式，從全套 117+ MG 動效庫自動推薦配方
node programmatic-video/scripts/v2_cli.mjs match-recipes "2026年效能暴增三倍" --input 文 --compact
node programmatic-video/scripts/v2_cli.mjs match-recipes "截圖證據與比較" --input 網頁 --compact

# 2. 開工前 6 項分鏡前置閘（版式輪換 <=2 連用 / <=1/3 占比、純文配圖、鏡尾保護帶、掃光上限）
node programmatic-video/scripts/v2_cli.mjs preflight CASE/<案名>/video.project.json --compact

# 3. 單獨輸出任意 MG 風格或套件為透明通道素材（同時產出 WebM VP9 + MOV ProRes 4444）
node programmatic-video/scripts/v2_cli.mjs export-alpha programmatic-video/assets/examples/mg-kit-gallery.html out/alpha_frames --query "demo=fx:exploded-view&render=1" --start 0 --end 59 --alpha-out out/exploded_alpha --alpha-format both

# 4. 擷取真實網頁 2x 長截圖與 DOM 實測座標（供 PageCam 與手繪標註使用）
node programmatic-video/scripts/v2_cli.mjs capture-page https://example.com --out-dir assets/evidence --selectors "h1,main,.metric"
```
