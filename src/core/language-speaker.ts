// Reads replies in languages other than English with that language's own
// natural voice: the helper turns each piece into speech sounds, the worker
// turns those into audio, and pieces play in order while the next are made.
import { appendFileSync } from 'node:fs'
import { ensureLanguageVoice, type LanguageVoiceModel } from './language-voices'
import { Phonemizer } from './phonemizer'
import { WavPlayer } from './speaker'
import { speechPieces } from './spoken'

type Out =
  | { type: 'ready'; key: string }
  | { type: 'audio'; id: number; samples: Float32Array; sampleRate: number }
  | { type: 'error'; id?: number; message: string }

export class LanguageSpeaker {
  private worker?: Worker
  private loaded = new Map<string, Promise<void>>()
  private readyWaiters = new Map<string, () => void>()
  private loadFail?: (e: Error) => void
  private next = 0
  private waiting = new Map<number, { resolve: (a: { samples: Float32Array; sampleRate: number }) => void; reject: (e: Error) => void }>()
  private player = new WavPlayer()
  private generation = 0
  private espeak = ''
  private phonemizer = new Phonemizer(() => this.espeak)

  /**
   * @param ensure downloads (once) and returns a language's voice; by default
   *   the real download. `onDownload` is told before a first download starts.
   */
  constructor(
    private readonly ensure: (language: string) => Promise<{ model: LanguageVoiceModel; espeak: string }> = l =>
      ensureLanguageVoice(l),
  ) {}

  private startWorker(): Worker {
    if (this.worker) return this.worker
    const worker = new Worker(new URL('./tts-worker.ts', import.meta.url).href)
    worker.onmessage = (event: MessageEvent<Out>) => {
      const msg = event.data
      if (msg.type === 'ready') {
        this.readyWaiters.get(msg.key)?.()
        this.readyWaiters.delete(msg.key)
        return
      }
      if (msg.type === 'error' && msg.id === undefined) {
        this.loadFail?.(new Error(msg.message))
        return
      }
      const job = msg.id !== undefined ? this.waiting.get(msg.id) : undefined
      if (!job) return
      this.waiting.delete(msg.id!)
      if (msg.type === 'audio') job.resolve(msg)
      else job.reject(new Error(msg.message))
    }
    worker.onerror = event => this.loadFail?.(new Error(event.message || 'The voice worker failed'))
    this.worker = worker
    return worker
  }

  /** Downloads if needed and loads the voice for `language`. */
  load(language: string): Promise<void> {
    let ready = this.loaded.get(language)
    if (!ready) {
      ready = (async () => {
        const { model, espeak } = await this.ensure(language)
        this.espeak = espeak
        const worker = this.startWorker()
        await new Promise<void>((resolve, reject) => {
          this.readyWaiters.set(model.key, resolve)
          this.loadFail = reject
          worker.postMessage({ type: 'loadPiper', voice: model })
        })
        this.voices.set(language, model)
      })()
      ready.catch(() => this.loaded.delete(language))
      this.loaded.set(language, ready)
    }
    return ready
  }

  private voices = new Map<string, LanguageVoiceModel>()

  private async make(language: string, text: string) {
    const voice = this.voices.get(language)!
    const phones = await this.phonemizer.phonemize(voice.espeakVoice, text)
    const id = ++this.next
    return new Promise<{ samples: Float32Array; sampleRate: number }>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject })
      this.worker!.postMessage({ type: 'sayPhones', id, key: voice.key, phones })
    })
  }

  async speak(text: string, language: string): Promise<void> {
    this.stop()
    const generation = ++this.generation
    if (process.env.OPENCODE_DICTATION_SPEAK_LOG) {
      appendFileSync(process.env.OPENCODE_DICTATION_SPEAK_LOG, `[voice:${language}] ${text}\n`)
    }
    await this.load(language)
    if (generation !== this.generation) return
    // eSpeak reads numbers in the language itself, so no English number words here.
    const made = speechPieces(text).map(piece => this.make(language, piece))
    made.forEach(p => p.catch(() => {}))
    for (const next of made) {
      const audio = await next
      if (generation !== this.generation) return
      if (audio.samples.length) await this.player.play(audio.samples, audio.sampleRate)
      if (generation !== this.generation) return
    }
  }

  stop(): void {
    this.generation++
    this.player.stop()
  }

  dispose(): void {
    this.stop()
    this.player.dispose()
    this.phonemizer.dispose()
    this.worker?.terminate()
    this.worker = undefined
    this.loaded.clear()
    this.voices.clear()
  }
}
