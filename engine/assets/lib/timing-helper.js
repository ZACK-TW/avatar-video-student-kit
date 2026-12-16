/**
 * timing-helper.js (v6 Phase 3)
 * 零依賴字級時間軸查詢工具（Browser Global + CommonJS）
 * 讀取由 whisper_to_cues.py 產出之 timing.json，提供精準詞錨查詢與鏡尾保護帶檢查。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.TimingHelper = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  class TimingIndex {
    constructor(timingJson, fpsOverride = null) {
      this.data = timingJson || { fps: 30, durationSec: 0, sentences: [] };
      this.fps = fpsOverride || this.data.fps || 30;
      this.sentences = this.data.sentences || [];
    }

    getSentence(idx) {
      return this.sentences[idx] || this.sentences.find((s) => s.i === idx || s.id === idx) || null;
    }

    /**
     * 查詢第 sentenceIdx 句中，子字串 keyword 首次出現的精準秒數。
     */
    atChar(sentenceIdx, keyword = '') {
      const s = this.getSentence(sentenceIdx);
      if (!s) return 0;
      if (!keyword) return s.start;
      const text = String(s.text || '');
      const pos = text.indexOf(keyword);
      if (pos >= 0 && Array.isArray(s.chars) && s.chars[pos]) {
        return Number(s.chars[pos].start ?? s.start);
      }
      if (Array.isArray(s.words)) {
        const w = s.words.find((x) => String(x.text || '').includes(keyword));
        if (w) return Number(w.start ?? s.start);
      }
      if (pos >= 0 && text.length > 0) {
        return s.start + (s.end - s.start) * (pos / text.length);
      }
      return s.start;
    }

    frameOf(sentenceIdx, keyword = '') {
      return Math.round(this.atChar(sentenceIdx, keyword) * this.fps);
    }

    /** 未到詞錨前嚴格回傳 false（opacity 0，禁止提前灰顯預告） */
    isRevealed(frame, sentenceIdx, keyword = '', leadFrames = 0) {
      return frame >= this.frameOf(sentenceIdx, keyword) - leadFrames;
    }

    /** 檢查詞錨距鏡頭結尾是否保有 >= minGuardSec（預設 0.5s）保護帶 */
    tailGuardOk(shotEndSec, sentenceIdx, keyword = '', minGuardSec = 0.5) {
      return (shotEndSec - this.atChar(sentenceIdx, keyword)) >= minGuardSec;
    }
  }

  return { TimingIndex, create: (json, fps) => new TimingIndex(json, fps) };
});
