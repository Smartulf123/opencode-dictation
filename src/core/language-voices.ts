// Natural voices for replies in languages other than English: Piper voices
// through sherpa-onnx, about 20 MB each, downloaded the first time a reply
// in that language is read. Their text is turned into speech sounds by the
// voice pack helper (voice-pack/phonemize.mjs, GPL, its own process).
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { cacheDir, fetchArchive } from './models'

const RELEASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models'

export type LanguageVoiceInfo = { language: string; title: string; voice: string; credit?: string }

/** One voice per language, picked for a clear voice and a free licence (CC0 unless noted). */
export const LANGUAGE_VOICES: Record<string, LanguageVoiceInfo> = {
  no: { language: 'no', title: 'Norwegian', voice: 'no_NO-talesyntese' },
  sv: { language: 'sv', title: 'Swedish', voice: 'sv_SE-nst' },
  da: { language: 'da', title: 'Danish', voice: 'da_DK-talesyntese' },
  de: { language: 'de', title: 'German', voice: 'de_DE-thorsten' },
  es: { language: 'es', title: 'Spanish', voice: 'es_ES-davefx' },
  fr: { language: 'fr', title: 'French', voice: 'fr_FR-siwis', credit: 'SIWIS French speech synthesis database, CC-BY 4.0' },
  it: { language: 'it', title: 'Italian', voice: 'it_IT-paola' },
  pt: { language: 'pt', title: 'Portuguese', voice: 'pt_BR-faber' },
  nl: { language: 'nl', title: 'Dutch', voice: 'nl_NL-ronnie' },
  fi: { language: 'fi', title: 'Finnish', voice: 'fi_FI-harri' },
  pl: { language: 'pl', title: 'Polish', voice: 'pl_PL-darkman' },
}

export const LANGUAGE_VOICE_MB = 20
export const ESPEAK_MB = 9
const ESPEAK = 'espeak-ng-1.0.2'

export function hasLanguageVoice(language: string): boolean {
  return Object.hasOwn(LANGUAGE_VOICES, language)
}

const folderName = (language: string) => `vits-piper-${LANGUAGE_VOICES[language]!.voice}-medium-int8`

/** What the speech engine needs for one of these voices. */
export type LanguageVoiceModel = { key: string; model: string; tokens: string; espeakVoice: string }

export function languageVoiceModel(language: string, root = cacheDir()): LanguageVoiceModel | undefined {
  if (!hasLanguageVoice(language)) return undefined
  const dir = join(root, 'models', folderName(language))
  if (!existsSync(dir)) return undefined
  const files = readdirSync(dir)
  const model = files.find(f => f.endsWith('.onnx'))
  const config = files.find(f => f.endsWith('.onnx.json'))
  if (!model || !config || !files.includes('tokens.txt')) return undefined
  const espeakVoice = JSON.parse(readFileSync(join(dir, config), 'utf8'))?.espeak?.voice
  if (typeof espeakVoice !== 'string') return undefined
  return { key: language, model: join(dir, model), tokens: join(dir, 'tokens.txt'), espeakVoice }
}

export const espeakDir = (root = cacheDir()) => join(root, 'models', ESPEAK)
export const isEspeakReady = (root = cacheDir()) => existsSync(join(espeakDir(root), 'dist', 'espeak-ng.wasm'))

export function isLanguageVoiceReady(language: string, root = cacheDir()): boolean {
  return isEspeakReady(root) && languageVoiceModel(language, root) !== undefined
}

/** Downloads (once) the voice for `language` and the helper's eSpeak NG. */
export async function ensureLanguageVoice(language: string, root = cacheDir(), fetchImpl: typeof fetch = fetch) {
  if (!hasLanguageVoice(language)) throw new Error(`No voice for "${language}"`)
  if (!isEspeakReady(root)) {
    await fetchArchive(`https://registry.npmjs.org/espeak-ng/-/${ESPEAK}.tgz`, ESPEAK, root, fetchImpl, undefined, 'package')
  }
  if (!languageVoiceModel(language, root)) {
    const name = folderName(language)
    await fetchArchive(`${RELEASE}/${name}.tar.bz2`, name, root, fetchImpl)
  }
  const model = languageVoiceModel(language, root)
  if (!model || !isEspeakReady(root)) throw new Error(`The ${LANGUAGE_VOICES[language]!.title} voice is missing files after downloading`)
  return { model, espeak: espeakDir(root) }
}
