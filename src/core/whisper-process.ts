// Talks to whisper-server.ts, which runs Whisper in its own process so the
// native engine's warnings can never be printed over OpenCode's screen. It is
// started with the program OpenCode itself runs on (Bun runs scripts with
// BUN_BE_BUN), so nothing extra is needed.
import { spawn, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { SPAWN_CWD } from './speaker'

const SERVER = fileURLToPath(new URL('./whisper-server.ts', import.meta.url))
/** Loading a model takes a few seconds; decoding a phrase well under one. */
const LOAD_TIMEOUT_MS = 60_000
const PHRASE_TIMEOUT_MS = 30_000

export type WhisperConfig = { encoder: string; decoder: string; tokens: string; language: string; threads: number; options: Record<string, string> }

export class WhisperProcess {
  private child?: ChildProcess
  private ready?: Promise<void>
  private next = 0
  private waiting = new Map<number, { resolve: (text: string) => void; reject: (e: Error) => void }>()

  constructor(private readonly config: WhisperConfig) {}

  /** Starts the process and loads the model; rejects if it can't. */
  start(): Promise<void> {
    if (this.ready) return this.ready
    this.ready = new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, [SERVER, JSON.stringify(this.config)], {
        stdio: ['pipe', 'pipe', process.env.OPENCODE_DICTATION_DEBUG ? 'inherit' : 'ignore'],
        windowsHide: true,
        cwd: SPAWN_CWD,
        env: { ...process.env, BUN_BE_BUN: '1' },
      })
      this.child = child
      const timer = setTimeout(() => {
        reject(new Error('Whisper took too long to load'))
        child.kill()
      }, LOAD_TIMEOUT_MS)
      createInterface({ input: child.stdout! }).on('line', line => {
        let msg: { ready?: boolean; id?: number; text?: string; error?: string }
        try {
          msg = JSON.parse(line)
        } catch {
          return
        }
        if (msg.ready) {
          clearTimeout(timer)
          resolve()
          return
        }
        const job = msg.id !== undefined ? this.waiting.get(msg.id) : undefined
        if (!job) return
        this.waiting.delete(msg.id!)
        if (typeof msg.text === 'string') job.resolve(msg.text)
        else job.reject(new Error(msg.error ?? 'Whisper failed'))
      })
      const fail = (why: string) => {
        clearTimeout(timer)
        reject(new Error(why))
        for (const job of this.waiting.values()) job.reject(new Error(why))
        this.waiting.clear()
        if (this.child === child) {
          this.child = undefined
          this.ready = undefined
        }
      }
      child.on('error', error => fail(`Could not start Whisper: ${error.message}`))
      child.on('exit', () => fail('Whisper stopped'))
      child.stdin?.on('error', () => {})
    })
    return this.ready
  }

  async transcribe(samples: Float32Array): Promise<string> {
    await this.start()
    const child = this.child!
    const id = ++this.next
    const audio = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength).toString('base64')
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        reject(new Error('Whisper did not answer'))
        this.dispose()
      }, PHRASE_TIMEOUT_MS)
      this.waiting.set(id, {
        resolve: text => (clearTimeout(timer), resolve(text)),
        reject: error => (clearTimeout(timer), reject(error)),
      })
      child.stdin!.write(JSON.stringify({ id, audio }) + '\n')
    })
  }

  dispose(): void {
    this.child?.kill()
    this.child = undefined
    this.ready = undefined
  }
}
