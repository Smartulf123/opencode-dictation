// Talks to the voice pack helper (voice-pack/phonemize.mjs): text in, speech
// sounds out. It runs as its own process, started with the same program
// OpenCode runs on (Bun can run scripts: BUN_BE_BUN), so nothing extra needs
// to be installed and the GPL helper stays a separate program.
import { spawn, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { SPAWN_CWD } from './speaker'

/** How long one piece of text may take; a few hundred milliseconds is normal. */
const TIMEOUT_MS = 15_000

export const HELPER = fileURLToPath(new URL('../../voice-pack/phonemize.mjs', import.meta.url))

export class Phonemizer {
  private child?: ChildProcess
  private next = 0
  private waiting = new Map<number, { resolve: (phones: string[]) => void; reject: (e: Error) => void }>()

  constructor(private readonly espeakDir: () => string) {}

  private start(): ChildProcess {
    if (this.child && this.child.exitCode === null && !this.child.killed) return this.child
    const child = spawn(process.execPath, [HELPER, this.espeakDir()], {
      stdio: ['pipe', 'pipe', process.env.OPENCODE_DICTATION_DEBUG ? 'inherit' : 'ignore'],
      windowsHide: true,
      cwd: SPAWN_CWD,
      env: { ...process.env, BUN_BE_BUN: '1' },
    })
    this.child = child
    createInterface({ input: child.stdout! }).on('line', line => {
      let msg: { id?: number; phones?: string[]; error?: string }
      try {
        msg = JSON.parse(line)
      } catch {
        return
      }
      const job = msg.id !== undefined ? this.waiting.get(msg.id) : undefined
      if (!job) return
      this.waiting.delete(msg.id!)
      if (msg.phones) job.resolve(msg.phones)
      else job.reject(new Error(msg.error ?? 'The voice pack helper failed'))
    })
    const fail = (why: string) => {
      for (const job of this.waiting.values()) job.reject(new Error(why))
      this.waiting.clear()
      if (this.child === child) this.child = undefined
    }
    child.on('error', error => fail(`Could not start the voice pack helper: ${error.message}`))
    child.on('exit', () => fail('The voice pack helper stopped'))
    child.stdin?.on('error', () => {})
    return child
  }

  /** The speech sounds of `text` in an eSpeak voice ("nb", "de", ...), one string per clause. */
  phonemize(voice: string, text: string): Promise<string[]> {
    const child = this.start()
    const id = ++this.next
    return new Promise((resolve, reject) => {
      // A helper that doesn't answer is restarted rather than waited on forever.
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        reject(new Error('The voice pack helper did not answer'))
        if (this.child === child) this.dispose()
      }, TIMEOUT_MS)
      this.waiting.set(id, {
        resolve: phones => (clearTimeout(timer), resolve(phones)),
        reject: error => (clearTimeout(timer), reject(error)),
      })
      child.stdin!.write(JSON.stringify({ id, voice, text }) + '\n')
    })
  }

  dispose(): void {
    this.child?.kill()
    this.child = undefined
  }
}
