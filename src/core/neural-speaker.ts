// A natural voice (Kokoro through sherpa-onnx): each sentence of the reply is
// made in a worker and played while the next ones are made.
import { appendFileSync } from 'node:fs'
import { WavPlayer, type Speaker } from './speaker'
import { forVoice, speechPieces } from './spoken'
import type { VoiceModel } from './voices'

type Out =
  | { type: 'ready' }
  | { type: 'audio'; id: number; samples: Float32Array; sampleRate: number }
  | { type: 'error'; id?: number; message: string }

export class NeuralSpeaker implements Speaker {
  private worker?: Worker
  private ready?: Promise<void>
  private next = 0
  private waiting = new Map<number, { resolve: (a: { samples: Float32Array; sampleRate: number }) => void; reject: (e: Error) => void }>()
  private player = new WavPlayer()
  private generation = 0

  constructor(private readonly voice: () => Promise<VoiceModel>) {}

  /** Loads the model now, so the first reply doesn't wait for it. */
  load(): Promise<void> {
    this.ready ??= (async () => {
      const voice = await this.voice()
      const worker = new Worker(new URL('./tts-worker.ts', import.meta.url).href)
      this.worker = worker
      await new Promise<void>((resolve, reject) => {
        worker.onmessage = (event: MessageEvent<Out>) => {
          const msg = event.data
          if (msg.type === 'ready') return resolve()
          if (msg.type === 'error' && msg.id === undefined) return reject(new Error(msg.message))
          const job = msg.id !== undefined ? this.waiting.get(msg.id) : undefined
          if (!job || msg.id === undefined) return
          this.waiting.delete(msg.id)
          if (msg.type === 'audio') job.resolve(msg)
          else job.reject(new Error(msg.message))
        }
        worker.onerror = event => reject(new Error(event.message || 'The voice worker failed'))
        worker.postMessage({ type: 'load', voice })
      })
    })()
    this.ready.catch(() => {
      this.ready = undefined
      this.worker?.terminate()
      this.worker = undefined
    })
    return this.ready
  }

  private make(text: string) {
    const id = ++this.next
    return new Promise<{ samples: Float32Array; sampleRate: number }>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject })
      this.worker!.postMessage({ type: 'say', id, text })
    })
  }

  async speak(text: string): Promise<void> {
    this.stop()
    const generation = ++this.generation
    if (process.env.OPENCODE_DICTATION_SPEAK_LOG) {
      appendFileSync(process.env.OPENCODE_DICTATION_SPEAK_LOG, `${text}\n`)
    }
    await this.load()
    // Every sentence is asked for at once: the worker makes them in order,
    // faster than they are spoken, so each is ready before the last ends.
    const made = speechPieces(forVoice(text)).map(piece => this.make(piece))
    for (const next of made) {
      const audio = await next
      if (generation !== this.generation) return
      await this.player.play(audio.samples, audio.sampleRate)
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
    this.worker?.terminate()
    this.worker = undefined
    this.ready = undefined
  }
}
