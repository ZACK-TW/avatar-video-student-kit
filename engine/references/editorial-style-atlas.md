# 12 大平面設計與動態美學總圖譜（Editorial Style Atlas · v6.10）

本規範將 [CLAUDE/ART_STYLE_RESERCH](../../CLAUDE/ART_STYLE_RESERCH/README.md) 之跨領域平面與動態美學研究正式整合進主製程，提供 **12 種視覺風格原型（`S01`–`S12`）**、**48 套 16:9 / 9:16 座標與時間藍圖**、**45 款 100% 確定性 Canvas2D 引擎配方（`assets/lib/atlas-fx.js`）**，以及離線 CLI 與圖鑑入口。

## 一、五條不可妥協的美學憲法（全製程預設門檻）

1. **徹底拒絕廉價簡報感**：每一段講述畫面與每一個轉場皆須是具備時間張力的平面落版設計，禁用千篇一律圓角白卡與單調淡入淡出。
2. **徹底拒絕死板單一黑體**：依風格選擇雕刻明體、幾何無襯線、等寬技術字或實驗展示字，建立明確**跳躍率（Jump Ratio）**與中英日混排張力（優先採用 `assets/fonts/` 53 支隨包字型）。
3. **Photoshop 等級圖層合成＋五官淨空鐵律**：實作深度三明治、跨縫反白（`difference`）、文字簍空（`source-in`）、孔版疊印（`multiply`）、焦點控制框、斜帶環繞等 18 法；**所有 `AtlasFX.mix` 呼叫強制傳入 `face` 保護框，嚴禁特效遮蓋人物五官**。
4. **拒絕偷懶**：缺素材就訂製插畫、需筆刷就走多筆毫、需 3D 幾何就寫透視投影，善用 `live2d char/` 72 組多姿態與 `v2_cli.mjs matte-pose`。
5. **聲畫節奏咬合（Rhythmic Editorial Sync）**：視覺切割、破格、字體彈出與色塊撞擊精準對拍人聲詞錨、呼吸停頓與短促 Foley。

## 二、12 大風格原型速查與 CLI 調用

```powershell
# 列出全 12 種風格原型（S01–S12）
node programmatic-video/scripts/v2_cli.mjs atlas-list --compact

# 依影片題材與畫幅自動推薦風格、藍圖與 AtlasFX 配方
node programmatic-video/scripts/v2_cli.mjs atlas-recommend "AI 工具評測 技術開箱" --aspect 16:9 --compact

# 查閱單一風格完整規格（色票、字型、曲線、反模式修正、16:9/9:16 座標格圖）
node programmatic-video/scripts/v2_cli.mjs atlas-spec S02 --layout A

# 查閱 45 款確定性 AtlasFX 配方（C=18合成 / G=6展示字 / T=9材質 / TR=12轉場）
node programmatic-video/scripts/v2_cli.mjs atlas-recipes --kind TR --compact
```

| 風格 ID | 風格名稱 | 預設合成 / 材質 / 轉場 | 最適題材 |
|---|---|---|---|
| **S01** | 瑞士幾何網格 | `C11 / T03 / TR04` | 系統關係、產品思維、商業分析 |
| **S02** | VHS 工業標籤 | `C04 / T03 / TR03` | 工具與版本比較、技術開箱、AI 製程教學 |
| **S03** | 東亞光影雕塑字 | `C03 / T09 / TR08` | 觀點與停頓、哲學思辨、美學評論 |
| **S04** | 幾何實驗展示字 | `C15 / T03 / TR07` | 章節與關鍵術語、片頭倒數、潮流轉場 |
| **S05** | 日系紅黑宣言 | `C10 / T08 / TR03` | 立場與反問、趨勢預警、高張力金句 |
| **S06** | 漫畫破格與遊戲介面 | `C08 / T02 / TR02` | 示範操作、衝突、爆款片頭鉤子 |
| **S07** | 時尚肖像與焦點窗 | `C05 / T09 / TR12` | 專訪、人物引言、個人 IP 口播 |
| **S08** | 展覽票券與索引 | `C14 / T01 / TR09` | 目錄、步驟與定位、課程章節卡 |
| **S09** | 孔版疊印與復古插畫 | `C11 / T04 / TR11` | 文化敘事、製程、品牌形象片 |
| **S10** | 日系口播資訊 | `C06 / T03 / TR12` | 問題、數字與解答、YouTube 知識口播 |
| **S11** | 日系專題雜誌跨頁 | `C12 / T01 / TR06` | 主題策展、清單導讀、產品比較 |
| **S12** | 攝影剪貼與物件拼接 | `C17 / T05 / TR01` | 隱喻、時間對照、人物故事 |

## 三、引擎調用方式（`assets/lib/atlas-fx.js` + `color-system.js`）

```html
<script src="../lib/color-system.js"></script>
<script src="../lib/editorial-craft-fx.js"></script>
<script src="../lib/atlas-fx.js"></script>
<script>
  // 0. 載入 15 套美學研究 60-30-10 色票（atlas:P01–atlas:P15）
  const theme = ColorSystem.getTheme('atlas:P01');
  // 1. 12 種風格專屬背景/前景幾何結構母題（AtlasMotif / AtlasFX.motif）
  AtlasFX.motif(ctx, 'S01', [0, 0, 1920, 1080], [theme.canvas, theme.textPrimary, theme.accent], p, 'back', faceBox);
  // 2. 印刷材質（T01–T09），自動避開五官框 face=[x,y,w,h]
  AtlasFX.texture(ctx, 4, { seed: 17, ink: '#151B20', accent: '#D73D24', face: [760, 220, 320, 360] });
  // 3. 實驗展示字（G01–G06）
  const styledGlyph = AtlasFX.glyph(glyphMaskCanvas, 2, { ink: '#17171c', paper: '#f6f1df', accent: '#f33d36', p });
  // 4. Photoshop 18 法合成（C01–C18，強制五官淨空）
  const comp = AtlasFX.mix(5, { bg, person, type, face: [760, 220, 320, 360], roi: [720, 180, 420, 440], p });
  // 5. 12 款時間性平面轉場（TR01–TR12）
  AtlasFX.transition(ctx, 10, sceneACanvas, sceneBCanvas, t, { accent: '#D73D24', ink: '#151B20' });
</script>
```

## 四、全 10 章精華規範速查（構圖／字體／色材／節奏／QA）

- **構圖與視線誘導（`v2_cli.mjs atlas-chapters 02`）**：導入日系視線誘導 9 法（`A14`：Z/F 型、大小引導、色彩跳躍、指示線、人物視線、留白聚焦等）、九大經典平面構圖骨架（`B04`：三等分、對角線、放射、對稱、框架、黃金螺線等）與開工前線框分區（`B11`）；16:9 轉 9:16 必須走原生直式重組（`S01-V`–`S12-V`），嚴禁硬縮裁切。
- **字體與混排紅線（`v2_cli.mjs atlas-chapters 03`）**：優先使用 `assets/fonts/` 53 支隨包商用字型；建立極端跳躍率（主標 160–220px vs 副標 28–36px）；嚴禁七大字體禁忌（非等比拉扁字形、無字重時強加描邊冒充粗體、無語意亂斷行、中英基線不對齊、全篇單一黑體）。
- **15 套 60-30-10 色票與去色對比（`v2_cli.mjs list-themes --group atlas`）**：`atlas:P01`–`atlas:P15` 已全數納入 `color-system.js` 48 套 14-Token 系統（含 WCAG 校準與反差幕配對）；`P11`/`P12` 紅黑白／黃黑高能系強制執行 **Desaturate-to-Pop（照片與人物去色至灰階，保留單一高飽和焦點色）**。
- **時間設計與 216 件實證研究樣本（`v2_cli.mjs atlas-works S01` / `atlas-chapters 06` / `08`）**：開篇採二幕式能量曲線（高張力短鉤子 → 呼吸定格 → 資訊推進），靜止關鍵數字／字塊至少停留 30 幀；可隨時以 `v2_cli.mjs atlas-works <S01..S12>` 調閱 216 件歷史與當代實證樣本的色群比例與構圖筆記。
- **交付前 10 點美術館級 QA 清單（`v2_cli.mjs atlas-chapters 07`）**：拒絕簡報卡、字體跳躍率達標、五官淨空無遮擋、60-30-10 色票鎖定、程序化材質消除塑膠感、12 款轉場無白閃、詞錨／拍點誤差 ≤ 3f、多姿態或訂製插畫零偷懶、橫直版原生重組、任意跳幀 RGBA 100% 一致。

## 五、原始研究文件全目錄（100% 完整保留於 `CLAUDE/ART_STYLE_RESERCH/`）

- 離線互動圖鑑：[VISUAL_INDEX.html](../../CLAUDE/ART_STYLE_RESERCH/VISUAL_INDEX.html)（亦可從 [unified-visual-gallery.html](../assets/examples/unified-visual-gallery.html) 一鍵進入）
- 全 10 章專冊（亦可執行 `v2_cli.mjs atlas-chapters [01..10]` 直接檢索）：`01_STYLE_ARCHETYPES.md`、`02_COMPOSITION_AND_EYE_GUIDANCE.md`、`03_TYPOGRAPHY_AND_BILINGUAL_CRAFT.md`、`04_PHOTOSHOP_COMPOSITING_AND_INTERPLAY.md`、`05_COLOR_SYSTEMS_AND_MATERIALITY.md`、`06_TEMPORAL_DESIGN_AND_TRANSITIONS.md`、`07_PRODUCTION_PLAYBOOK.md`、`08_DESIGN_THEORY_AND_MASTERS.md`、`09_LAYOUT_BLUEPRINTS_16x9_AND_9x16.md`、`10_CANVAS_SVG_RECIPE_SPEC.md`、`00_references/REFERENCE_CATALOG.md`。
