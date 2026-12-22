// The natural voices read words from a word list (a lexicon) and silently
// skip any word that isn't in it: "refactored", "retries", "config", "API".
// This builds an extra list once per voice: the -s, -ed and -ing forms of the
// words it knows, common coding words made from words it knows, and the
// letter "ay", so nothing a reply says is lost.

/** Word -> its sounds, as written in a lexicon file. */
export type Lexicon = Map<string, string[]>

/** Kokoro writes `word p h o n e s`; Kitten writes `word || p h o n e s`. */
export type LexiconFormat = 'plain' | 'bars'

export function parseLexicon(text: string): { lexicon: Lexicon; format: LexiconFormat } {
  const lexicon: Lexicon = new Map()
  let format: LexiconFormat = 'plain'
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue
    let word: string
    let sounds: string
    const bars = line.indexOf(' || ')
    if (bars > 0) {
      format = 'bars'
      word = line.slice(0, bars)
      sounds = line.slice(bars + 4)
    } else {
      const space = line.indexOf(' ')
      if (space <= 0) continue
      word = line.slice(0, space)
      sounds = line.slice(space + 1)
    }
    word = word.toLowerCase()
    if (!lexicon.has(word)) lexicon.set(word, sounds.trim().split(/\s+/))
  }
  return { lexicon, format }
}

export function formatEntry(word: string, sounds: string[], format: LexiconFormat): string {
  return format === 'bars' ? `${word} || ${sounds.join(' ')}` : `${word} ${sounds.join(' ')}`
}

const bare = (sound: string) => sound.replace(/[ˈˌː]/g, '')
const SIBILANT = new Set(['s', 'z', 'ʃ', 'ʒ', 'ʧ', 'ʤ', 'tʃ', 'dʒ'])
const VOICELESS = new Set(['p', 't', 'k', 'f', 'θ', 's', 'ʃ', 'ʧ', 'tʃ'])

/** The sound of -s after these sounds: "cats" (s), "dogs" (z), "boxes" (ɪz). */
export function pluralSound(sounds: string[]): string[] {
  const last = bare(sounds.at(-1) ?? '')
  if (SIBILANT.has(last)) return ['ɪ', 'z']
  return VOICELESS.has(last) ? ['s'] : ['z']
}

/** The sound of -ed: "wanted" (ɪd), "stopped" (t), "played" (d). */
export function pastSound(sounds: string[]): string[] {
  const last = bare(sounds.at(-1) ?? '')
  if (last === 't' || last === 'd') return ['ɪ', 'd']
  return VOICELESS.has(last) ? ['t'] : ['d']
}

const VOWEL = /[aeiou]/

/** The written forms of a word with -s, -ed and -ing. */
export function inflectedSpellings(word: string): { plural: string[]; past: string[]; ing: string[] } {
  const w = word
  const last = w.at(-1)!
  const beforeLast = w.at(-2) ?? ''
  const plural =
    /(s|x|z|ch|sh)$/.test(w) ? [`${w}es`] : last === 'y' && !VOWEL.test(beforeLast) ? [`${w.slice(0, -1)}ies`] : [`${w}s`]
  const past =
    last === 'e' ? [`${w}d`] : last === 'y' && !VOWEL.test(beforeLast) ? [`${w.slice(0, -1)}ied`] : [`${w}ed`]
  const ing = last === 'e' && beforeLast !== 'e' ? [`${w.slice(0, -1)}ing`] : [`${w}ing`]
  // stop -> stopped, run -> running: a short word ending consonant-vowel-consonant doubles.
  if (w.length <= 5 && /[^aeiou][aeiou][bdgklmnprt]$/.test(w)) {
    past.push(`${w}${last}ed`)
    ing.push(`${w}${last}ing`)
  }
  return { plural, past, ing }
}

/** Coding words, each made from the sounds of words the voice already knows. */
export const MADE_WORDS: Record<string, string[][]> = {
  config: [['con', 'fig']],
  configs: [['con', 'figs']],
  json: [['jay', 'son'], ['j', 'son']],
  async: [['ay', 'sink']],
  vitest: [['vee', 'test'], ['v', 'test']],
  typescript: [['type', 'script']],
  javascript: [['java', 'script']],
  github: [['git', 'hub']],
  gitlab: [['git', 'lab']],
  opencode: [['open', 'code']],
  deepseek: [['deep', 'seek']],
  localhost: [['local', 'host']],
  frontend: [['front', 'end']],
  backend: [['back', 'end']],
  codebase: [['code', 'base']],
  monorepo: [['mono', 'repo']],
  repo: [['re', 'po'], ['ree', 'po']],
  repos: [['re', 'pos'], ['ree', 'pos']],
  dev: [['dev'], ['deaf']],
  env: [['en', 'v']],
  regex: [['reg', 'ex'], ['rej', 'ex']],
  todo: [['to', 'do']],
  todos: [['to', 'dos']],
  linter: [['lint', 'er']],
  dedupe: [['de', 'dupe']],
  sudo: [['sue', 'doe']],
  readme: [['read', 'me']],
  changelog: [['change', 'log']],
  middleware: [['middle', 'ware']],
  username: [['user', 'name']],
  filename: [['file', 'name']],
  dropdown: [['drop', 'down']],
  checkbox: [['check', 'box']],
  // The letter A: "eight" without the t.
  ay: [['eight', '-t']],
}

function madeWord(parts: string[][], lexicon: Lexicon): string[] | undefined {
  for (const option of parts) {
    const sounds: string[] = []
    let ok = true
    for (const part of option) {
      if (part === '-t') {
        if (bare(sounds.at(-1) ?? '') === 't') sounds.pop()
        continue
      }
      const s = lexicon.get(part)
      if (!s) {
        ok = false
        break
      }
      sounds.push(...s)
    }
    if (ok && sounds.length) return sounds
  }
  return undefined
}

/** Every entry the voice is missing that this can work out, as lexicon lines. */
export function extraEntries(lexicon: Lexicon, format: LexiconFormat): string[] {
  const out: string[] = []
  const added = new Set<string>()
  const add = (word: string, sounds: string[]) => {
    if (lexicon.has(word) || added.has(word)) return
    added.add(word)
    out.push(formatEntry(word, sounds, format))
  }
  for (const [word, parts] of Object.entries(MADE_WORDS)) {
    const sounds = madeWord(parts, lexicon)
    if (sounds) add(word, sounds)
  }
  for (const [word, sounds] of lexicon) {
    if (!/^[a-z]{3,14}$/.test(word)) continue
    const forms = inflectedSpellings(word)
    for (const f of forms.plural) add(f, [...sounds, ...pluralSound(sounds)])
    for (const f of forms.past) add(f, [...sounds, ...pastSound(sounds)])
    for (const f of forms.ing) add(f, [...sounds, 'ɪ', 'ŋ'])
  }
  return out
}

/**
 * Rewrites text so the voice knows every word in it: brackets, slashes and
 * other symbols are dropped, words it doesn't know are split into words it
 * does ("vitest" -> "vi test") or spelled out, and only . , ! ? ; : are kept.
 * The voice prints a warning for every word it doesn't know, and that warning
 * would land on top of OpenCode's screen, so nothing unknown may get through.
 * `has` tells whether the voice knows a (lowercase) word.
 */
export function knownWords(text: string, has: (word: string) => boolean): string {
  const out: string[] = []
  for (const raw of text.replace(/[\u2018\u2019]/g, "'").split(/\s+/)) {
    if (!raw) continue
    const stop = /[.,!?;:]+$/.exec(raw)?.[0]?.slice(-1) ?? ''
    const words = raw
      .replace(/[.,!?;:]+$/, '')
      .split(/[^A-Za-z']+/)
      .map(part => part.replace(/^'+|'+$/g, ''))
      .filter(Boolean)
      .flatMap(word => fixWord(word, has))
    if (!words.length) {
      if (stop && out.length && !/[.,!?;:]$/.test(out.at(-1)!)) out[out.length - 1] += stop
      continue
    }
    words[words.length - 1] += stop
    out.push(...words)
  }
  return out.join(' ')
}

/** All-capital words that are said, not spelled. */
const SAY_AS_WORD = new Set(['OK', 'NOT', 'AND', 'OR', 'THE', 'NEW', 'ALL', 'YES', 'NO', 'NOTE', 'TODO', 'FIX', 'WIP', 'NASA'])

function fixWord(word: string, has: (word: string) => boolean): string[] {
  const lower = word.toLowerCase()
  // Abbreviations like API, CLI or MIT are read letter by letter, even when
  // the letters also spell a word ("MIT" is not "mitt").
  if (/^[A-Z]{2,5}s?$/.test(word) && !SAY_AS_WORD.has(word.replace(/s$/, ''))) {
    return spell(word.replace(/s$/, ''), has)
  }
  if (has(lower)) return [word]
  if (lower.includes("'")) {
    // don't, it's, user's: known as written, or the word without the ending.
    const base = lower.replace(/'.*$/, '')
    if (has(base)) return [base]
  }
  const letters = lower.replace(/'/g, '')
  return split(letters, has) ?? spell(letters, has)
}

function spell(word: string, has: (word: string) => boolean): string[] {
  return word
    .toLowerCase()
    .split('')
    .filter(c => /[a-z]/.test(c))
    .map(c => (c === 'a' && has('ay') ? 'ay' : c))
    .filter(c => has(c))
}

/** The split into the fewest known words of 2+ letters, at most three. */
function split(word: string, has: (word: string) => boolean): string[] | undefined {
  const best: (string[] | undefined)[] = [[]]
  for (let end = 1; end <= word.length; end++) {
    for (let start = Math.max(0, end - 14); start <= end - 2; start++) {
      const before = best[start]
      const piece = word.slice(start, end)
      if (!before || !has(piece)) continue
      const next = [...before, piece]
      if (!best[end] || next.length < best[end]!.length) best[end] = next
    }
  }
  const parts = best[word.length]
  return parts && parts.length <= 3 ? parts : undefined
}
