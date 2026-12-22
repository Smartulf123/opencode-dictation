// Which language a reply is in, well enough to pick a voice for it. Kokoro
// speaks English; eleven more languages have a natural voice of their own,
// and anything else goes to a system voice for it or is left to the pop-up.
import { francAll } from 'franc'

/** The languages we can read aloud, by franc's code. */
const CODES: Record<string, string> = {
  eng: 'en', nob: 'no', dan: 'da', swe: 'sv', deu: 'de', spa: 'es',
  fra: 'fr', ita: 'it', por: 'pt', nld: 'nl', fin: 'fi', pol: 'pl',
}
const ONLY = Object.keys(CODES)

/** A code for a language we can't name: never English, never a voice of its own. */
export const UNKNOWN = 'xx'

/** Letters that rule languages out: Danish and Norwegian never use ä or ö, nor Swedish æ or ø. */
function allowed(code: string, lower: string): boolean {
  if (/[æø]/.test(lower) && !['nob', 'dan'].includes(code)) return false
  if (/[äö]/.test(lower) && ['nob', 'dan'].includes(code)) return false
  if (/[łśźżęąćń]/.test(lower) && code !== 'pol') return false
  if (/[ñ¿¡]/.test(lower) && code !== 'spa') return false
  if (/ß/.test(lower) && code !== 'deu') return false
  return true
}

/** Written Norwegian and Danish differ in a few common words; franc can't tell short ones apart. */
const NORWEGIAN = new Set(['hva', 'noen', 'mye', 'nå', 'ble', 'av', 'bare', 'fikk', 'sånn', 'hvorfor', 'nei', 'gjøre', 'gjort', 'kjøre', 'norsk', 'norge'])
const DANISH = new Set(['hvad', 'nogle', 'meget', 'nu', 'blev', 'af', 'kun', 'fik', 'sådan', 'hvorfor', 'nej', 'gøre', 'gjort', 'køre', 'dansk', 'danmark'])

function norwegianOrDanish(text: string): 'nob' | 'dan' | undefined {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? []
  const no = words.filter(w => NORWEGIAN.has(w) && !DANISH.has(w)).length
  const da = words.filter(w => DANISH.has(w) && !NORWEGIAN.has(w)).length
  return no > da ? 'nob' : da > no ? 'dan' : undefined
}

function rank(text: string): [string, number][] {
  const lower = text.toLowerCase()
  return francAll(text, { only: ONLY, minLength: 3 }).filter(([code]) => code === 'und' || allowed(code, lower))
}

export type LanguageHints = {
  /** Whether a lowercase word is in the English voice's dictionary. */
  isEnglishWord?: (word: string) => boolean
  /** More text in the same conversation (the user's prompt), for close calls. */
  context?: string
}

/**
 * A two-letter language code for `text` ("en", "no", ...). Short replies,
 * and replies whose words are nearly all English, are English.
 */
export function guessLanguage(text: string, hints: LanguageHints = {}): string {
  // Code names count as their words: "useEffect" is "use Effect".
  text = text.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
  const lower = text.toLowerCase()
  const words = lower.match(/\p{L}+/gu) ?? []
  if (words.length < 3) return 'en'
  // Mostly another script (Cyrillic, Greek, Chinese, ...): none of our voices.
  const latin = words.filter(w => /^[a-z\u00C0-\u024F']+$/.test(w)).length
  if (latin / words.length < 0.5) return UNKNOWN
  if (hints.isEnglishWord) {
    const known = words.filter(w => /^[a-z']+$/.test(w) && hints.isEnglishWord!(w)).length
    if (known / words.length >= 0.85) return 'en'
  }
  let ranked = rank(text)
  const close = ranked.length > 1 && ranked[0]![1] - ranked[1]![1] < 0.08
  if (close && hints.context?.trim()) ranked = rank(`${hints.context}\n${text}`)
  let code = ranked[0]?.[0]
  if (code === 'nob' || code === 'dan') code = norwegianOrDanish(`${hints.context ?? ''}\n${text}`) ?? code
  return code && code !== 'und' ? CODES[code]! : 'en'
}

/**
 * The Whisper language for dictation, from the plugin's `language` option:
 * English when not set, a code such as "no" or "es" as given, and "auto" to
 * let Whisper guess (unreliable for short phrases outside English).
 */
export function dictationLanguage(option: unknown): string {
  if (typeof option !== 'string' || !option.trim()) return 'en'
  const value = option.trim().toLowerCase()
  return value === 'auto' ? '' : value
}
