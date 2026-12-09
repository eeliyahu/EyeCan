const FINALS = { כ: 'ך', מ: 'ם', נ: 'ן', פ: 'ף', צ: 'ץ' };

// A regular letter typed at the end of a word is turned into its final form.
export function finalizeHebrew(text) {
  return text.replace(/(?<=[א-ת])[כמנפצ](?=$|[\s.?!,])/g, (letter) => FINALS[letter]);
}
