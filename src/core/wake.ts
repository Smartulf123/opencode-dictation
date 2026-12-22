// The wake word: a tiny keyword spotter (sherpa-onnx) that listens for one
// phrase, "hey open code" by default, without turning anything else into text.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SAMPLE_RATE } from './audio'

export interface WakeWord {
  /** Feeds a frame; true when the phrase has just been said. */
  accept(frame: Float32Array): boolean
  reset(): void
}

export const DEFAULT_PHRASE = 'hey open code'

/** How the phrase is shown: "hey open code" reads as the product name, Hey OpenCode. */
export function displayPhrase(phrase: string): string {
  const shown = phrase.trim().replace(/\s+/g, ' ').replace(/\bopen ?code\b/gi, 'OpenCode')
  return shown.charAt(0).toUpperCase() + shown.slice(1)
}

/** The sub-word pieces and their scores from a sentencepiece bpe.model (protobuf). */
export function readPieces(buf: Buffer): Map<string, number> {
  const pieces = new Map<string, number>()
  let i = 0
  const varint = () => {
    let factor = 1
    let value = 0
    for (;;) {
      const byte = buf[i++]!
      value += (byte & 0x7f) * factor
      if (byte < 0x80) return value
      factor *= 128
    }
  }
  const skip = (wire: number) => {
    if (wire === 0) varint()
    else if (wire === 1) i += 8
    else if (wire === 5) i += 4
    else if (wire === 2) {
      const length = varint() // read first: it moves i
      i += length
    } else throw new Error('Unreadable bpe.model')
  }
  while (i < buf.length) {
    const tag = varint()
    if (tag >> 3 !== 1 || (tag & 7) !== 2) {
      skip(tag & 7)
      continue
    }
    const length = varint()
    const end = i + length
    let piece = ''
    let score = 0
    while (i < end) {
      const t = varint()
      if (t >> 3 === 1) {
        const n = varint()
        piece = buf.toString('utf8', i, i + n)
        i += n
      } else if (t >> 3 === 2) {
        score = buf.readFloatLE(i)
        i += 4
      } else {
        skip(t & 7)
      }
    }
    pieces.set(piece, score)
  }
  return pieces
}

/** Splits a phrase into the model's pieces: the best-scoring split. */
export function tokenize(phrase: string, pieces: Map<string, number>): string {
  const text = '\u2581' + phrase.trim().toUpperCase().replace(/\s+/g, '\u2581')
  const best: { score: number; parts: string[] }[] = [{ score: 0, parts: [] }]
  for (let end = 1; end <= text.length; end++) {
    best[end] = { score: -Infinity, parts: [] }
    for (let start = 0; start < end; start++) {
      const piece = text.slice(start, end)
      const score = pieces.get(piece)
      if (score === undefined) continue
      const total = best[start]!.score + score
      if (total > best[end]!.score) best[end] = { score: total, parts: [...best[start]!.parts, piece] }
    }
  }
  const parts = best[text.length]!.parts
  if (parts.length === 0) {
    throw new Error(`The wake phrase "${phrase}" must be plain English words`)
  }
  return parts.join(' ')
}

export type WakeFiles = { encoder: string; decoder: string; joiner: string; tokens: string; bpe: string }

export type WakeOptions = {
  phrase?: string
  /** 0..1: lower triggers more easily. */
  threshold?: number
}

export async function createWakeWord(files: WakeFiles, options: WakeOptions = {}): Promise<WakeWord> {
  const mod = (await import('sherpa-onnx-node')) as any
  const sherpa = mod.default ?? mod
  const phrase = options.phrase ?? DEFAULT_PHRASE
  const keywords = join(files.tokens, '..', 'opencode-dictation-keywords.txt')
  writeFileSync(keywords, `${tokenize(phrase, readPieces(readFileSync(files.bpe)))} @wake\n`)
  const spotter = new sherpa.KeywordSpotter({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: files.encoder, decoder: files.decoder, joiner: files.joiner },
      tokens: files.tokens,
      numThreads: 1,
      provider: 'cpu',
      debug: 0,
    },
    keywordsFile: keywords,
    keywordsThreshold: options.threshold ?? 0.25,
    keywordsScore: 1.5,
  })
  let stream = spotter.createStream()
  return {
    accept(frame) {
      stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples: frame })
      let heard = false
      while (spotter.isReady(stream)) {
        spotter.decode(stream)
        if (spotter.getResult(stream).keyword) {
          heard = true
          spotter.reset(stream)
        }
      }
      return heard
    },
    reset() {
      stream = spotter.createStream()
    },
  }
}
