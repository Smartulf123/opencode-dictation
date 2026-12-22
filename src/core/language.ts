// Which language a reply is in, well enough to pick a voice for it. The
// natural voice only speaks English; other languages go to a system voice
// for that language, or are left to the pop-up when there is none.

/** Short, common words that give a language away. */
const COMMON: Record<string, readonly string[]> = {
  en: ['the', 'and', 'is', 'are', 'to', 'of', 'that', 'it', 'you', 'for', 'this', 'with', 'was', 'have', 'not', 'i', 'in', 'on', 'can', 'will'],
  es: ['el', 'la', 'los', 'las', 'que', 'y', 'es', 'en', 'un', 'una', 'por', 'para', 'con', 'no', 'se', 'del', 'lo', 'como', 'pero', 'está'],
  fr: ['le', 'la', 'les', 'des', 'est', 'et', 'un', 'une', 'pour', 'que', 'dans', 'pas', 'vous', 'avec', 'sur', 'ce', 'du', 'qui', 'sont', 'il'],
  de: ['der', 'die', 'das', 'und', 'ist', 'nicht', 'ich', 'sie', 'es', 'mit', 'auf', 'für', 'ein', 'eine', 'zu', 'den', 'dem', 'wird', 'auch', 'sind'],
  pt: ['o', 'os', 'as', 'que', 'e', 'é', 'não', 'um', 'uma', 'para', 'com', 'do', 'da', 'em', 'no', 'na', 'você', 'mas', 'como', 'está'],
  it: ['il', 'lo', 'gli', 'che', 'e', 'è', 'non', 'un', 'una', 'per', 'con', 'del', 'della', 'di', 'sono', 'questo', 'ma', 'come', 'anche', 'più'],
  nl: ['de', 'het', 'een', 'en', 'is', 'van', 'niet', 'dat', 'je', 'met', 'op', 'voor', 'zijn', 'ik', 'te', 'er', 'maar', 'ook', 'wordt', 'dit'],
}

/**
 * A two-letter language code for `text` ("en", "es", ...). English unless
 * another language clearly wins, so short or mixed replies stay English.
 */
export function guessLanguage(text: string): string {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? []
  if (words.length < 3) return 'en'
  const score: Record<string, number> = {}
  for (const [lang, list] of Object.entries(COMMON)) {
    const set = new Set(list)
    score[lang] = words.filter(w => set.has(w)).length
  }
  const [best, top] = Object.entries(score).sort((a, b) => b[1] - a[1])[0]!
  if (best === 'en' || top < 2) return 'en'
  return top > (score.en ?? 0) * 1.5 ? best : 'en'
}
