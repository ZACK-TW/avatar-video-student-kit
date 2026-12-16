# 隨包字型

本目錄含 53 個原版 TTF、OTF、TTC 字檔，共 59 個字面。正文與字幕可從 `TaipeiSansTCBeta-Regular.ttf` 開始，強調文字可選同家族 Bold。繁中網頁使用源泉圓體時可直接取 `GenSenMaruGothicTW-Regular.ttf`；TTC 使用者另需指定集合內的字面。[各家族設計與動效用途](../../references/typography-system.md)

製作新片時，從本目錄複製用到的字檔與適用的授權文件到影片專案，以專案內的相對路徑寫入 `@font-face` 和 `video.project.json`。隨附的 [starter](../starter/index.html) 已帶 Taipei Sans 的 Regular、Bold 與授權原文，可單獨複製使用。

- 52 個 OFL 字檔保持原始位元組，個別著作權聲明保存在字檔的 name table。隨字檔交付 [SIL Open Font License 1.1 原文](licenses/OFL.txt)。
- `onryou.TTF` 的作者是暗黒工房，使用時請一起保留[原版日文說明](licenses/readme-onryou2.txt)。舊版說明與下載頁仍列有再散布限制；作者在後續公告中明確開放先前發布字型的再散布，並說明舊頁與 readme 會維持原文。[怨霊原版頁](https://ankokukoubou.com/font/onryou.htm) · [作者後續公告，見「禁止事項」](https://www.ankokukoubou.com/font/ankokuzonji.htm)
- [100 款英文展示字型](../../references/english-font-catalog.md)是另行選購的候選清單。要直接使用隨包的英數字符，可先選 Taipei Sans 或 Source Han Serif TC，並用實際文案檢查字形。
