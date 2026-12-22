import { describe, expect, test } from 'bun:test'
import { dictationLanguage, guessLanguage } from '../src/core/language'
import { speechCommands } from '../src/core/speaker'
import { speechText } from '../src/core/summary'

describe('which language a reply is in', () => {
  test('English replies, including ones full of code words, stay English', () => {
    expect(guessLanguage('I fixed the login bug and added two tests for the error cases.')).toBe('en')
    expect(guessLanguage('Done. Updated config.json and package.json.')).toBe('en')
    expect(guessLanguage('OK')).toBe('en')
  })

  test('short replies are told apart, with the prompt as a hint for Norwegian or Danish', () => {
    expect(guessLanguage('Hovedstaden i Norge er Oslo.', { context: 'Svar på norsk: hva er hovedstaden i Norge?' })).toBe('no')
    expect(guessLanguage('Ja, det stemmer.')).toBe('no')
    expect(guessLanguage('Jeg har rettet fejlen i login, og alle tests består nu. Hvad vil du have mere?')).toBe('da')
    expect(guessLanguage('Huvudstaden i Sverige är Stockholm.')).toBe('sv')
    expect(guessLanguage('Korjasin kirjautumisen virheen, ja kaikki testit menevät nyt läpi.')).toBe('fi')
    expect(guessLanguage('Naprawiłem błąd logowania i teraz wszystkie testy przechodzą.')).toBe('pl')
  })

  test('English full of code names stays English', () => {
    const english = new Set(['the', 'use', 'effect', 'hook', 're', 'renders', 'because', 'deps', 'changes', 'memoize', 'handle', 'click', 'with', 'callback', 'sure', 'i', 'renamed', 'get', 'user', 'to', 'fetch', 'everywhere', 'all', 'tests', 'pass', 'now'])
    const isEnglishWord = (w: string) => english.has(w)
    expect(guessLanguage('The useEffect hook re-renders because deps changes; memoize handleClick with useCallback.', { isEnglishWord })).toBe('en')
    expect(guessLanguage('Sure, I renamed getUser to fetchUser everywhere.', { isEnglishWord })).toBe('en')
    expect(guessLanguage('All tests pass now.', { isEnglishWord })).toBe('en')
  })

  test('another script is no language we have a voice for', () => {
    expect(guessLanguage('Столица России — Москва, это самый большой город.')).toBe('xx')
  })

  test('Spanish, French and German replies are recognised', () => {
    expect(guessLanguage('He corregido el error en la función de inicio de sesión y he añadido dos pruebas para los casos de error.')).toBe('es')
    expect(guessLanguage("J'ai corrigé le bug dans la fonction de connexion et ajouté des tests pour les cas d'erreur.")).toBe('fr')
    expect(guessLanguage('Ich habe den Fehler in der Anmeldefunktion behoben und die Tests für die Fehlerfälle ergänzt.')).toBe('de')
  })

  test('the English "rest is in OpenCode" note is only added to English replies', () => {
    const long = 'Esta es una frase larga para la prueba. '.repeat(60)
    expect(speechText(long, 300, 'es')).not.toContain('OpenCode')
    expect(speechText(long, 300, 'en')).toContain('The rest is in OpenCode.')
  })
})

describe('system voice for a language', () => {
  test('Windows picks an installed voice for the language and stops if there is none', () => {
    const [[, args]] = speechCommands('win32', 0, 'es') as [[string, string[]]]
    expect(args.at(-1)).toContain("TwoLetterISOLanguageName -eq 'es'")
    expect(args.at(-1)).toContain('exit 3')
  })

  test('Linux asks for the language', () => {
    expect(speechCommands('linux', 0, 'es')[0]).toEqual(['spd-say', ['-w', '-e', '-l', 'es']])
  })

  test('anything but a two-letter code is ignored, never put in a command', () => {
    const [[, args]] = speechCommands('win32', 0, "es'; calc; '") as [[string, string[]]]
    expect(args.at(-1)).not.toContain('calc')
  })
})

describe('dictation language', () => {
  test('English unless the language option says otherwise', () => {
    expect(dictationLanguage(undefined)).toBe('en')
    expect(dictationLanguage('')).toBe('en')
    expect(dictationLanguage('no')).toBe('no')
    expect(dictationLanguage(' ES ')).toBe('es')
    expect(dictationLanguage('auto')).toBe('')
  })
})
