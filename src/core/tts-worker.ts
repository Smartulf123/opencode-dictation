// Runs the speech model off the main thread, so OpenCode never freezes while
// a reply is being made. Messages: load, then say.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { extraEntries, knownWords, parseLexicon } from './lexicon'
import type { VoiceModel } from './voices'

type In = { type: 'load'; voice: VoiceModel } | { type: 'say'; id: number; text: string }

/** Bump when extraEntries changes, so old extra lists are rebuilt. */
const EXTRA_VERSION = 1

let tts: any
let speaker = 0
let known: (word: string) => boolean = () => true

/** Builds (once) and returns the path of the extra word list for this voice. */
function extraLexicon(main: string): { path: string; words: Set<string> } {
  const { lexicon, format } = parseLexicon(readFileSync(main, 'utf8'))
  const path = `${main}.extra-v${EXTRA_VERSION}.txt`
  if (!existsSync(path)) {
    const part = `${path}.part`
    writeFileSync(part, extraEntries(lexicon, format).join('\n') + '\n')
    renameSync(part, path)
  }
  const words = new Set(lexicon.keys())
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const word = line.split(/ \|\| | /)[0]
    if (word) words.add(word)
  }
  return { path, words }
}

self.onmessage = async (event: MessageEvent<In>) => {
  const msg = event.data
  try {
    if (msg.type === 'load') {
      const mod = (await import('sherpa-onnx-node')) as any
      const sherpa = mod.default ?? mod
      const v = msg.voice
      const extra = extraLexicon(v.lexicon)
      known = word => extra.words.has(word)
      tts = new sherpa.OfflineTts({
        model: {
          [v.kind]: { model: v.model, voices: v.voices, tokens: v.tokens, lexicon: `${v.lexicon},${extra.path}` },
          // Four threads is fastest on a laptop CPU (measured: two and six are slower).
          numThreads: 4,
          provider: 'cpu',
          debug: 0,
        },
        maxNumSentences: 1,
      })
      speaker = v.speaker
      // The first sentence is always slow; get it out of the way now.
      tts.generate({ text: 'Ready.', sid: speaker, speed: 1 })
      postMessage({ type: 'ready' })
      return
    }
    const audio = tts.generate({ text: knownWords(msg.text, known), sid: speaker, speed: 1 })
    const samples = Float32Array.from(audio.samples as Float32Array)
    postMessage({ type: 'audio', id: msg.id, samples, sampleRate: audio.sampleRate }, [samples.buffer])
  } catch (error) {
    postMessage({ type: 'error', id: (msg as { id?: number }).id, message: error instanceof Error ? error.message : String(error) })
  }
}
