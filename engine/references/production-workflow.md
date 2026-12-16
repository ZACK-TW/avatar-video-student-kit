# Production Workflow

## 1. 接案與盤點

新片先收使用者提供的主軸聲音、逐字稿、參考檔及設計想法。依[主軸聲音、SRT 與設計提案](audio-concept.md)從音檔擷取句段時間，對稿、回聽並輸出校訂 SRT。

記錄：

- 受眾、用途、發布位置、畫幅、解析度、fps、時長與截止條件。
- 腳本、品牌規範、正確字詞、資料來源、logo 與必要素材。
- 旁白、音樂、音效、字幕、無障礙與靜音觀看需求。
- 允許沿用的本地依賴與禁止使用的服務。
- 所有現有修改與不可動範圍。
- 本地 `sandbox.cmd` 是否可見所需工具；要使用的可商用字型檔名、weight 與嵌入／散布邊界。

若需求只是診斷或評論，不擴張為重做成片。

## 2. 參考分析

分析參考片時建立逐段表：

| 欄位 | 內容 |
|---|---|
| locator | `HH:MM:SS.mmm–HH:MM:SS.mmm` |
| observation | 可直接看見或量測的事實 |
| inference | 對目的或效果的推論 |
| mechanism | 可移植的抽象規則 |
| do_not_copy | 專名、獨特構圖、台詞、角色或標誌性組合 |
| confidence | high / medium / low |

先量測再解讀。記下本案參考中與使用者想法相關的內容及定位，分辨可見現象與設計推論。主軸時間採用校訂 SRT 與實際聲音停頓；動作設計使用[包內元件配方](motion-recipes.md)。

### 參考影片逆向重建分層 SOP（當使用者要求「照參考片節奏換成我們品牌」時）
1. **忠實基線與品牌改版分離**：先拆解參考片的鏡頭時長、節奏停頓、視覺層級與轉場文法寫入 [Motion.md](MOTION_MD_TEMPLATE.md)，確認結構對齊後再套換品牌字體、色票與文案，避免邊拆邊改造成節奏走樣。
2. **區分「原生程式重建層」與「可替換素材層」**：
   - **原生程式重建層**：標題、字幕、UI、數據圖表、幾何形體、鏡頭推拉與層間轉場一律以原生 HTML/Canvas2D/WebGL2 重建，保持 100% 參數可編輯。
   - **可替換素材層**：人物肖像、產品實拍、AI 靜態插畫、旁白與音軌作為獨立替換資產接入（若為多物件靜態插畫 Sheet，先以 `node programmatic-video/scripts/v2_cli.mjs cutout` 自動去背、Despill 去毛邊並切件）。
3. **跨鏡一致性檢查**：跨多鏡出現的同一角色、產品或品牌元素，須固定色票、輪廓尺度與底材貼圖（需要靜態無縫和紙底材時，可用 `node programmatic-video/scripts/v2_cli.mjs paper-tex` 離線預烘焙）。

將使用者方向、參考觀察與代表性語句的時間碼整理成[設計概念提案](audio-concept.md)與 [Motion.md](MOTION_MD_TEMPLATE.md)，連同校訂 SRT 交付。**此處等待使用者確認。** 若收到修改意見，先更新提案；確認該版後才進入第 3 節。

## 3. 依已確認概念製作分鏡與設計規格

在寫畫面前完成：

1. 一句影片承諾：觀眾看完會知道、感覺或採取什麼。
2. 段落弧線：hook → context → development → proof/detail → climax → resolve/CTA。
3. 每場景的 purpose、主要視覺語法、主導 motion current 與聲音功能。
4. 視覺 token：背景、前景、文字層級、accent、線寬、圓角、間距與安全區。
5. 動效 token：主要 easing、entry/exit 時長、stagger、轉場家族、camera movement 限額。

每個鏡頭只選一個主要視覺語法：大字排版、媒體卡、資料圖、流程圖、空間拆解、產品特寫或角色表演。需要第二個語法時，通常拆成下一鏡。

## 4. 專案建構

建議結構：

```text
project/
  video.project.json
  index.html
  src/
    video.js
    timeline.js
    motion.js
    scenes/
  assets/
  audio/
  output/
  qa/
```

小型影片可合併檔案；大型影片才拆模組。不要為了抽象而抽象。

實作順序：

1. 建立不透明 stage 與固定畫幅。
2. 實作 manifest loader、ready signal、frame clamp 與 `renderFrame(frame)`。
3. 先做靜態 key pose，確認字體、構圖、標籤與素材。
4. 加入場景內動作，再加入場景間轉場。
5. 接入前期使用的同版主軸聲音及校訂 SRT，將段落時碼映射到影片幀，按已確認的呈現方式落字幕與重點字，再核對語音起落與切點。
6. 最後才加入粒子、3D、motion blur 或質感層。

若需要轉錄、OCR、文件資料或媒體檢查，依 [local-toolchain.md](local-toolchain.md) 使用現有沙箱工具；不為單一影片建立另一套平行環境。

## 5. 預覽與渲染

預覽至少包含：

- 第一幀、最後一幀。
- 每場景 enter 結束、主要 action、exit 開始。
- 每個轉場前一幀、切點、後一幀。
- 文字最長、數字最大、標籤最密、遮擋最嚴重的畫面。

在完整渲染前先輸出低解析度或局部範圍。渲染命令必須寫入交付摘要，不依賴手動拖動時間軸。

## 6. 交付

至少交付：

- 原始碼與 `video.project.json`。
- 本地素材與 provenance／rights 記錄；不得把未授權來源包進去。
- 可重現的預覽、幀輸出與編碼命令。
- 成片與必要的字幕／音軌檔。
- `qa/` 中的聯絡表、動作條、錯誤清單或驗證摘要。
- 已執行與未執行的檢查、使用的工具版本、殘餘風險。

不要把 cache、瀏覽器 profile、暫存逐幀檔或機器絕對路徑當成交付內容。

