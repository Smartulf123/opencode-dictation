import { describe, expect, test } from 'bun:test'
import { extraEntries, inflectedSpellings, knownWords, parseLexicon, pastSound, pluralSound } from '../src/core/lexicon'

const kokoro = parseLexicon(['stop s t ˈ ɑ p', 'retry ɹ i t ɹ ˈ I', 'play p l ˈ A', 'want w ˈ ɑ n t', 'box b ˈ ɑ k s', 'con k ˈ ɑ n', 'fig f ˈ ɪ ɡ', 'eight ˈ A t', 'test t ˈ ɛ s t', 'p p ˈ i', 'i ˈ I'].join('\n'))
const kitten = parseLexicon('# header\nstop || s tˈ ɑː p\ntry || t ɹˈ a ɪ')

describe('word lists', () => {
  test('both file formats are read', () => {
    expect(kokoro.format).toBe('plain')
    expect(kokoro.lexicon.get('stop')).toEqual(['s', 't', 'ˈ', 'ɑ', 'p'])
    expect(kitten.format).toBe('bars')
    expect(kitten.lexicon.get('try')).toEqual(['t', 'ɹˈ', 'a', 'ɪ'])
  })

  test('-s and -ed sound the way English says them', () => {
    expect(pluralSound(['k', 'æ', 't'])).toEqual(['s'])
    expect(pluralSound(['d', 'ɔ', 'g'])).toEqual(['z'])
    expect(pluralSound(['b', 'ɑ', 'k', 's'])).toEqual(['ɪ', 'z'])
    expect(pastSound(['w', 'ɑ', 'n', 't'])).toEqual(['ɪ', 'd'])
    expect(pastSound(['s', 't', 'ɑː', 'p'])).toEqual(['t'])
    expect(pastSound(['p', 'l', 'A'])).toEqual(['d'])
  })

  test('the spellings of -s, -ed and -ing', () => {
    expect(inflectedSpellings('retry')).toEqual({ plural: ['retries'], past: ['retried'], ing: ['retrying'] })
    expect(inflectedSpellings('stop').past).toContain('stopped')
    expect(inflectedSpellings('use')).toEqual({ plural: ['uses'], past: ['used'], ing: ['using'] })
    expect(inflectedSpellings('box').plural).toEqual(['boxes'])
  })

  test('the missing words are added, in the voice file format', () => {
    const plain = extraEntries(kokoro.lexicon, 'plain')
    expect(plain).toContain('retries ɹ i t ɹ ˈ I z')
    expect(plain).toContain('stopped s t ˈ ɑ p t')
    expect(plain).toContain('wanted w ˈ ɑ n t ɪ d')
    expect(plain).toContain('config k ˈ ɑ n f ˈ ɪ ɡ')
    expect(plain).toContain('ay ˈ A')
    expect(extraEntries(kitten.lexicon, 'bars')).toContain('stopped || s tˈ ɑː p t')
  })

  test('words still unknown are split or spelled instead of skipped', () => {
    const has = (w: string) => ['vi', 'test', 'the', 'p', 'i', 'ay', 'call'].includes(w)
    expect(knownWords('the Vitest', has)).toBe('the vi test')
    expect(knownWords('the API call', has)).toBe('the ay p i call')
  })

  test('brackets, slashes and symbols never reach the voice', () => {
    const words = ['opencode', 'dictation', 'v', 'mit', 'is', 'a', 'plugin', 'm', 'i', 't', 'the', 'test', 'and', 'it', "it's", 'done']
    const has = (w: string) => words.includes(w)
    expect(knownWords('opencode-dictation (v, MIT) is a plugin.', has)).toBe('opencode dictation v, m i t is a plugin.')
    expect(knownWords('the /test/ and "it\u2019s" done!', has)).toBe("the test and it's done!")
    expect(knownWords('(*) --> *', has)).toBe('')
  })
})
