// Keep lines without final punctuation (common in voice transcripts), trailing
// quotes and decimals such as 2.5 together. Don't make a second TTS call for them.
export function koreanSentences(text) {
  return String(text)
    .replace(/(?:(?<!\d)\.|\.(?!\d)|[!?。！？])+(?:["'”’」』)）]*)/gu, '$&\n')
    .split(/[\r\n]+/u).map(line => line.trim()).filter(Boolean);
}
export function isKoreanSentence(text) { return /[가-힣]/u.test(text); }
