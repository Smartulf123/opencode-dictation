// The voices hands-free mode can speak with: Kokoro, a natural voice that runs
// on this computer through sherpa-onnx (Apache-2.0 model, downloaded once),
// and the system voice, which needs nothing and is the fallback.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { cacheDir, fetchArchive } from './models'

export type VoiceName = 'kokoro' | 'system'

export type VoiceInfo = {
  name: VoiceName
  title: string
  description: string
  /** Download size in MB, 0 when nothing is downloaded. */
  sizeMb: number
}

export const VOICES: readonly VoiceInfo[] = [
  { name: 'kokoro', title: 'Kokoro', description: 'natural voice, reads the whole reply', sizeMb: 365 },
  { name: 'system', title: 'System voice', description: 'your computer’s own voice; instant, no download', sizeMb: 0 },
]

export function isVoiceName(value: unknown): value is VoiceName {
  return VOICES.some(v => v.name === value)
}

/** What the speech engine needs: which model kind, its files and the speaker number. */
export type VoiceModel = {
  kind: 'kokoro'
  model: string
  voices: string
  tokens: string
  lexicon: string
  speaker: number
}

const RELEASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models'
// The full-precision model: on a laptop CPU it makes speech faster than it is
// spoken, so a whole reply plays without gaps (the smaller int8 model is
// about twice as slow as speaking).
const KOKORO = 'kokoro-multi-lang-v1_1'

export function voiceModel(_name: 'kokoro' = 'kokoro', root = cacheDir()): VoiceModel {
  const dir = join(root, 'models', KOKORO)
  return {
    kind: 'kokoro',
    model: join(dir, 'model.onnx'),
    voices: join(dir, 'voices.bin'),
    tokens: join(dir, 'tokens.txt'),
    lexicon: join(dir, 'lexicon-us-en.txt'),
    // Voice 1, picked by ear.
    speaker: 0,
  }
}

export function isVoiceReady(name: VoiceName, root = cacheDir()): boolean {
  if (name === 'system') {
    return true
  }
  const m = voiceModel('kokoro', root)
  return [m.model, m.voices, m.tokens, m.lexicon].every(f => existsSync(f))
}

export async function ensureVoice(_name: 'kokoro' = 'kokoro', root = cacheDir()): Promise<VoiceModel> {
  if (!isVoiceReady('kokoro', root)) {
    await fetchArchive(`${RELEASE}/${KOKORO}.tar.bz2`, KOKORO, root)
  }
  if (!isVoiceReady('kokoro', root)) {
    throw new Error('The Kokoro voice is missing files after downloading')
  }
  return voiceModel('kokoro', root)
}
