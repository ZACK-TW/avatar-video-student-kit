# v6.2 本機 OKLCH 美術配色與 14-Token 舞台色票系統操作手冊

本系統完整實作於隨包 [assets/lib/color-system.js](../assets/lib/color-system.js)（零外部依賴，支援瀏覽器與 CommonJS），並提供互動式離線視覺畫廊 [color-palette-gallery.html](../assets/examples/color-palette-gallery.html)，且已全數串接至 [120 款 MG 動效畫廊](../assets/examples/mg-kit-gallery.html)（支援 `?palette=<themeId>` 與一鍵反差幕切換）。

---

## 一、本機直接執行指令（從 `programmatic-video` 或倉庫根目錄）

```powershell
# 1. 列出全 33 套 14-Token 策展色票（可依分組篩選：all | brand | look | mg | explainer）
node programmatic-video/scripts/v2_cli.mjs list-themes --compact
node programmatic-video/scripts/v2_cli.mjs list-themes --group look --compact

# 2. 依影片題材自動匹配「8 大垂直領域風格檔」（一次回傳主幕、反差幕、幕底、外框、4 章節色、淺底紅線）
node programmatic-video/scripts/v2_cli.mjs domain-profile "財經 商業 數據解讀 財報" --compact

# 3. 依題材推薦單一 WCAG 達標色票並輸出 14-Token / CSS Vars / WebGL2 vec3 / Beer-Lambert 吸光度
node programmatic-video/scripts/v2_cli.mjs recommend-color "AI 科技 發布會" --compact

# 4. 依 OKLCH 等明度色相輪換，為多章節影片自動產生「同族不同章」色盤
node programmatic-video/scripts/v2_cli.mjs chapter-colors zandclass-editorial-light --count 4 --compact

# 5. 真實網站／本機 HTML 品牌色自動抽取（無頭 Chrome CDP 實測 DOM + 自動 WCAG 校準輸出 14-Token JSON）
node programmatic-video/scripts/v2_cli.mjs extract-brand-colors https://example.com --out out/brand_theme.json --compact

# 6. 由單一品牌 HEX 產生 OKLCH 幾何和聲與 10 階感知色尺（50..900）
node programmatic-video/scripts/v2_cli.mjs harmony "#2f5bff" --scheme split-complementary --dark --compact
node programmatic-video/scripts/v2_cli.mjs tonal-scale "#b02e22" --compact
```

---

## 二、完整 14+ 舞台 Token 規格

所有 33 套色票經 `normalizeTheme()` 正規化後，皆保證具備以下完整舞台 Token，避免逐鏡隨手取色：

| Token | 角色說明 |
| :--- | :--- |
| `bg` / `bgGradient` | 主畫布底色與三段式舞台縱向漸層 `[top, mid, bottom]` |
| `canvasAlt` | 相鄰幕微階差交替底色 |
| `surface` / `surface2` | 主面板底色與內嵌次級底色（輸入框／膠囊／次卡） |
| `light` | 舞台主光斑顏色（radial glow） |
| `line` | 1px 髮絲線描邊（取代多餘投影建立層級） |
| `ink` / `ink2` / `ink3` | 主字、次字、弱字／刻度（淺底禁止再疊 `opacity`） |
| `accent` / `accent2` / `onAccent` | 唯一主強調色、次點綴色（≤5% 面積）、按鈕上 WCAG 達標反白/反黑字 |
| `shadow` | 帶色相陰影色（非混濁純黑） |
| `positive` / `negative` / `marker` | 語意漲跌正誤色（僅進圖表與標註）與螢光筆掃詞色 |
| `counterAct` / `defaultBackdrop` / `defaultFrame` | 淺↔深反差幕配對 ID、建議動態幕底 ID 與 8 式媒體外框 ID |

---

## 三、33 套內建策展色票目錄

### 1. 品牌、和紙、儀器與經典電影（`group: "brand"` · 12 套）
- `paper-vermilion`（淺）宣紙墨韻與朱印 ↔ `zandclass-ink-dark`
- `catppuccin-mocha`（深）舒緩暗夜 ↔ `catppuccin-latte`
- `catppuccin-latte`（淺）柔光拿鐵 ↔ `catppuccin-mocha`
- `architect-white-model`（淺）建築白模與朱點 ↔ `look:graphite`
- `lidar-instrument`（深）LiDAR 儀器實證 ↔ `look:porcelain`
- `riso-editorial`（淺）孔版雙色印刷 ↔ `cinema-teal-amber`
- `cinema-teal-amber`（深）電影冷暖雙曝 ↔ `look:sand`
- `botanical-indigo`（淺）靛青田野水彩 ↔ `catppuccin-mocha`
- `oscilloscope-phosphor`（深）示波器磷光綠 ↔ `botanical-indigo`
- `nordic-slate`（深）北歐冷灰金融 ↔ `editorial:apple-light`
- `zandclass-editorial-light`（淺）ZANDCLASS_01 東方法式和紙礦物彩 ↔ `zandclass-ink-dark`
- `zandclass-ink-dark`（深）ZANDCLASS_01 夜墨藍鼠枯草金 ↔ `zandclass-editorial-light`

### 2. 8 大電影級舞台 Look（`group: "look"` · 8 套，受 Apache-2.0 `video-shotcraft/Look.tsx` 啟發）
- `look:midnight`（深藍夜電光藍）↔ `look:porcelain`
- `look:aurora`（極光紫粉發布）↔ `look:porcelain`
- `look:ember`（餘燼暖黑燃橙）↔ `look:sand`
- `look:graphite`（石墨高級單色暗場）↔ `look:paper`
- `look:lime`（酸檸高能運動節奏）↔ `look:paper`
- `look:paper`（編輯暖紙朱印）↔ `look:graphite`
- `look:porcelain`（瓷白冷感 SaaS 介面）↔ `look:midnight`
- `look:sand`（暖沙赤陶生活風格）↔ `look:ember`

### 3. 10 套 2D MG 風格專屬色板（`group: "mg"` · 10 套，受 MIT `mg-styles-15` 啟發）
- `mg:flat-pop`（扁平幾何波普） / `mg:midnight-champagne`（午夜香檳一筆畫）
- `mg:cel-tomato`（手繪沸騰線番茄紅） / `mg:bauhaus-primary`（包豪斯三原色）
- `mg:paperclip-edu`（貼紙人藍灰科普） / `mg:cyber-hud-teal`（賽博戰術 HUD 青橘）
- `mg:synthwave-neon`（80s 合成波霓虹） / `mg:pastel-isometric`（等軸粉彩攝影棚）
- `mg:soft-clay`（柔和黏土暖杏） / `mg:pixel-pico8`（8-Bit PICO-8 像素冒險）

### 4. 科普與編輯系統色（`group: "explainer"` · 3 套）
- `explainer:turing-purple`（圖靈黑底紫光語意：焦點紫 `#6630F8` / 指標珊瑚 `#F05F41` / 綠勾 `#8FF740` / 警示紅 `#EC081F`）
- `editorial:apple-light`（簡約編輯白紙與安靜藍） ↔ `editorial:apple-dark`（中性近黑反差幕）

---

## 四、8 大垂直題材領域風格檔與淺底兩條紅線

執行 `v2_cli.mjs domain-profile "<題材>"` 可在開工定案前自動鎖定以下 8 大領域之整套美術骨架：
`tech-ai`（科技 AI）｜`finance-biz`（財經數據）｜`edu-science`（教育科普）｜`lifestyle-review`（生活測評）｜`humanities-history`（人文歷史）｜`health-psych`（健康心理）｜`workplace-method`（職場方法論）｜`entertainment-gaming`（娛樂遊戲）。

### 淺底（Light Mode）兩條實測紅線（已內建於 `theme.lightSafety`）
1. **轉場禁止白閃**：淺底基線亮度高（~237），白閃無法形成亮度峰；一律改用 `dark-dip`（切點 6–10% 全場暗壓閃 3–4 幀回彈）。
2. **次要字禁止再疊 `opacity`**：`ink2` / `ink3` 疊透明度會迅速跌破 WCAG 4.5:1 可讀門檻，務必直接使用實色 Token。

---

## 五、在程式中直接調用

- **MG 畫廊無頭算片直接指定色票**：`mg-kit-gallery.html?demo=ui:deck-deal-flyin&palette=look:midnight&render=1`
- **HTML / Canvas2D / WebGL2 場景**：引入 `<script src="../lib/color-system.js"></script>`，使用 `ColorSystem.toMGTheme('look:aurora')` 取得 2D 舞台物件，或 `ColorSystem.exportThemeForPipeline(ColorSystem.getTheme('paper-vermilion'))` 取得 `cssVars`、`tokens`、`shaderUniforms`（含 `uInkAbsorbance`）。
- **與 `scripts/color_scale.py` 分工**：`color-system.js` 負責選色票、14-Token 正規化、領域配對、章節色相輪換與網站品牌色抽取；`color_scale.py` 負責單鏡內隨幀數變色的逐幀插值與最低對比幀檢查。
