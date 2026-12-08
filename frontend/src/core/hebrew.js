const FINALS = { כ: 'ך', מ: 'ם', נ: 'ן', פ: 'ף', צ: 'ץ' };

// The grouped keyboard has no final letters; they are applied when a word ends.
export function finalizeHebrew(text) {
  return text.replace(/(?<=[א-ת])[כמנפצ](?=$|[\s.?!,])/g, (letter) => FINALS[letter]);
}
