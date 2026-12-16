# Typography System

本規範把字型視為影片的資訊架構與 motion geometry，不是最後才套用的裝飾。先確認授權與 glyph，再決定角色、配對、層級和動畫。

## 來源狀態

### 本地字型

直接從 Skill 的[隨包字型庫](../assets/fonts/README.md)選取。包內 53 個原版檔案共 59 個字面，使用 `scripts/audit-fonts.py` 可核對各字面的基本拉丁字元與常用繁中字元。正式製作仍須檢查本片使用的文字。

- 除 `onryou.TTF` 外，其餘檔案的 name table 都內嵌 SIL Open Font License 1.1 聲明。
- `onryou.TTF` 隨附暗黒工房原版說明，作者的商用與再散布公告見字型庫說明。
- 稽核結果只說明檔案內容，不取代 LICENSE、來源頁、下載紀錄或法律判斷。

### 中英混排如何定字

先用實際中英片名與最長數字一起試排。文化題材以思源宋體或源流明體作英文短標、Taipei Sans 作說明；運動或工業題材可用源石黑體粗字作數字主標，源樣黑體作雙語標籤；親子或口語可用粉圓作短標，正文字重回到可讀的常規黑體。把基線、英文大寫高度和中文字面同時對齊，寬度依整詞量測。用英文字母有無襯線、字重及標點密度做決定；新案有自備字檔及授權再依相同步驟替換。

## 本地家族設計說明

| 家族／檔案 | 可用 weight | 視覺性格 | 影片角色 | 動效注意 |
|---|---|---|---|---|
| Taipei Sans TC Beta | 300, 400, 700 | 中性、清楚、現代台灣感 | 正文、字幕、UI、資料標籤、企業解說 | 適合 line reveal、counter、資訊卡；Light 只在大字高對比使用 |
| 思源宋體 Source Han Serif TC | 250–900 | 正式、文化、編輯、權威 | 紀錄片標題、引言、歷史、人文、精品 | 細字重避免高速 blur；Heavy 適合短標題 punch |
| 源樣明體 GenYoMinTW | 250–900 | 溫潤、文學、帶人味的明體 | 故事標題、書摘、文化品牌、長引言 | 以行為單位 reveal；不要逐筆畫高速拆散 |
| 源樣黑體 GenYoGothicTW | 250–900（無 600） | 平衡、乾淨、通用 | 大多數解說片、字幕、產品與資料 | 是幾何英文字體的安全繁中搭配；Bold/Heavy 適合短促轉場 |
| 源雲明體 GenWanMinTW | 300–600 | 柔和、古典、抒情 | 詩性旁白、生活風格、溫柔編輯版面 | 讓進場較慢並保留 hold；不適合高密度運動資訊 |
| 源泉圓體 GenSenMaruGothicTW / GenSenRounded | 250–900 | 圓潤、親和、柔軟、數位感 | 教育、親子、生活、健康、友善科技 | 適合 rounded card、柔和 scale；避免加太多 bounce |
| 源石黑體 GenSekiGothicTW | 300–900 | 結實、銳利、工業、強勢 | 運動、科技、工程、強標題、數據 | 適合 condensed／sport 英文標題；轉場可用硬切與方向 wipe |
| 源流明體 GenRyuMinTW | 250–900 | 書法骨架、歷史、精品、儀式感 | 人文、傳統、精品、角色章名 | 適合慢速 mask、墨線或留白；避免卡通式彈跳 |
| jf open 粉圓 2.1 | 400 | 親切、日常、手作、輕鬆 | 社群短片、生活、對話標題、可愛資訊 | 適合 word cascade 與 sticker；長字幕仍要檢查字面密度 |
| onryou | 400 | 怪談、驚悚、破損感 display | 恐怖片章名、極短衝擊字 | 以短字大尺寸使用，逐字檢查繁中字形與可讀性 |

TTC 的 `GenSenRounded` 含繁中與日文 face；正式 CSS／Canvas 載入時指定正確 face，不能只靠檔名猜 family。

## 字型角色

排主標、副標、字幕與圖像時，依[文字構圖與閱讀順序](type-composition.md)決定字區、第一眼焦點與完整可讀幀；再以本頁的家族、字重與載入規格實作。

每部影片先定義角色，再選家族：

| Token | 目的 | 建議 |
|---|---|---|
| `display` | hook、章名、主視覺 | 可用高個性英文候選；每鏡短字、最大對比 |
| `heading` | 說明段落與主論點 | 清楚且有品牌性；同時承擔繁中時優先本地完整家族 |
| `body` | 句子、資料解釋 | 中性、穩定、完整 glyph；不要用 display／script |
| `caption` | 字幕、來源、單位 | 高 x-height／大字面、Regular/Medium、低 motion |
| `numeric` | 數字、倒數、圖表 | 優先 tabular numerals；小數點、負號、百分號寬度固定 |
| `accent` | 署名、單字、標籤 | script／swash 只佔少量；不能承載必要資訊 |

一般影片最多兩個主要家族：一個 display/heading、一個 body/caption。真正需要程式碼或技術資料時才加第三個 monospace utility。

## 繁英配對

先匹配視覺重量、字面高度、筆畫對比和情緒，不以「同為 serif」作為唯一理由。

| 英文方向 | 繁中首選 | 適用 |
|---|---|---|
| luxury / high-contrast serif | 思源宋體、源流明體、源樣明體 | 精品、時尚、文化、編輯 |
| classic / warm serif | 源雲明體、源樣明體 | 故事、婚禮、生活、文學 |
| modern / geometric sans | Taipei Sans、源樣黑體、源石黑體 | 科技、企業、產品、資料 |
| rounded / playful / food | jf open 粉圓、源泉圓體 | 親子、餐飲、娛樂、社群 |
| sport / condensed / engineered | 源石黑體 Heavy、源樣黑體 Heavy | 運動、汽車、工業、高能標題 |
| futuristic / experimental | 源石黑體、Taipei Sans Bold | 科幻、遊戲、電子、數位介面 |
| script / swash | 源樣明體或 Taipei Sans 作主體 | script 只作英文 accent，中文保持安定 |

混排時逐一調整：

- 英文 display 常比中文字面矮，需做 optical size 與 baseline correction，而不是任意拉伸。
- 先用最長繁中、全大寫英文、數字與標點測行寬。
- tracking 分開設定；中文字距不能直接套用全大寫英文的寬 tracking。
- 缺字不可靜默 fallback。渲染前檢查 `document.fonts.check()` 與實際 glyph。
- 不對單一語系做非等比縮放來「假裝配對」。

## 1080p 動態排版起始值

這些是測試起點，不是固定模板：

- display：96–180 px；一到三行。
- heading：56–96 px。
- body：34–52 px。
- caption／字幕：30–44 px；依觀看距離與平台縮放測試。
- line-height：sans 約 1.05–1.3；serif／繁中長句約 1.2–1.5。
- 一般安全區至少保留畫面短邊 5%；平台 UI 遮擋另行加大。

最終以實際縮圖、手機尺寸與目標播放環境驗證，不能只在 100% 桌面畫布判斷。

## Kinetic typography

- 字體完成載入後才建立 glyph bounds、斷行、mask 與字元位置。
- 英文短標題可逐字元；繁中優先逐詞／逐行，除非拆字本身有語意。
- 高對比細 serif 以 opacity、mask、低速 y movement 為主；避免高速旋轉與 blur 吃掉髮絲線。
- condensed/sport 適合 scale-x、directional wipe、硬切，但不可改變字形比例到失真。
- rounded/playful 適合小幅 overshoot；全片只保留一套彈性參數。
- script／swash 先鎖定 alternate、ligature、PUA glyph，再量測；不可在動畫中切換字形造成跳位。
- counter 使用 tabular numerals 或固定欄寬，不讓數字更新造成 layout shift。
- 所有 letter-spacing、word-spacing、font-feature-settings 都進 token 或 manifest，不散落 magic numbers。

## CSS 載入

用專案別名統一 family，不依字型內部 name table 的 weight 命名：

```css
@font-face {
  font-family: "Project Taipei Sans";
  src: url("./assets/fonts/TaipeiSansTCBeta-Regular.ttf") format("truetype");
  font-weight: 400;
  font-style: normal;
  font-display: block;
}
```

ready 條件：

```js
await document.fonts.load('400 48px "Project Taipei Sans"', '繁體中文 ABC 123');
await document.fonts.ready;
window.__VIDEO_READY__ = true;
```

正式逐幀渲染用 `font-display: block` 或預載方式避免 fallback 幀；預覽介面可以顯示明確 loading state。

## 授權 manifest

每個使用的 font asset 登記：

```json
{
  "id": "font-heading-en",
  "family": "Example Family",
  "files": ["assets/fonts/example.otf"],
  "sourceUrl": "https://example.com/product",
  "licenseType": "OFL-1.1 | single-sale | active-subscription | unknown",
  "licenseProof": "licenses/example-license.pdf",
  "acquiredAt": "YYYY-MM-DD",
  "allowedUses": ["commercial-rendered-video"],
  "redistribution": false
}
```

完成前檢查：

- 是否允許商業影片與廣告；TV ads、broadcast、app、webfont 或 server use 可能另有條款。
- 是否允許把可安裝字型檔交給客戶；多數商業字型不允許。
- 若不能散布字型，交付成片與已輪廓化／點陣化的必要圖形；原始可編程專案只提供給有相同授權的接收者。
- 訂閱字型需記錄建立此商業作品時的授權有效狀態。
- 沒有證明就標 `unknown` 並阻擋正式商業交付，不以資料夾名稱代替證明。
