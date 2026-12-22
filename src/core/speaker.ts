// Speaking with the voice the computer already has: offline, nothing to
// download, and it reads numbers and file names properly.
// Windows: System.Speech. macOS: say. Linux: spd-say or espeak-ng.
import { spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface Speaker {
  /** Resolves when the text has been spoken (or stopped). */
  speak(text: string): Promise<void>
  stop(): void
}

type Command = [string, string[]]

/** The programs to try, in order. The text always goes in on stdin, never on the command line. */
export function speechCommands(platform: string, rate = 0): Command[] {
  if (platform === 'win32') {
    const script =
      '[Console]::InputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Speech; ' +
      `$s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.Rate=${Math.round(Math.max(-10, Math.min(10, rate)))}; ` +
      '$s.Speak([Console]::In.ReadToEnd())'
    return [['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]]]
  }
  if (platform === 'darwin') {
    return [['say', ['-f', '-']]]
  }
  return [
    ['spd-say', ['-w', '-e']],
    ['espeak-ng', ['--stdin']],
    ['espeak', ['--stdin']],
  ]
}

export class SystemSpeaker implements Speaker {
  private child?: ChildProcess
  private stopped = false

  constructor(
    private readonly rate = 0,
    private readonly platform: string = process.platform,
  ) {}

  async speak(text: string): Promise<void> {
    // For tests: write what would be said to a file instead.
    const log = process.env.OPENCODE_DICTATION_SPEAK_LOG
    if (log) {
      appendFileSync(log, `${text}\n`)
      return
    }
    this.stop()
    this.stopped = false
    for (const [command, args] of speechCommands(this.platform, this.rate)) {
      const ran = await this.run(command, args, text)
      if (ran || this.stopped) {
        return
      }
    }
    throw new Error('No speech program found (on Linux install speech-dispatcher or espeak-ng)')
  }

  /** False when the program is not installed. */
  private run(command: string, args: string[], text: string): Promise<boolean> {
    return new Promise(resolve => {
      const child = spawn(command, args, { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true })
      this.child = child
      child.on('error', () => resolve(false))
      child.on('close', () => resolve(true))
      child.stdin?.on('error', () => {})
      child.stdin?.end(text)
    })
  }

  stop(): void {
    this.stopped = true
    this.child?.kill()
    this.child = undefined
  }
}

/** A 16-bit mono WAV file of float samples. */
export function wavBytes(samples: Float32Array, sampleRate: number): Buffer {
  const out = Buffer.alloc(44 + samples.length * 2)
  out.write('RIFF', 0)
  out.writeUInt32LE(36 + samples.length * 2, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(sampleRate, 24)
  out.writeUInt32LE(sampleRate * 2, 28)
  out.writeUInt16LE(2, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(samples.length * 2, 40)
  for (let i = 0; i < samples.length; i++) {
    out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32767), 44 + i * 2)
  }
  return out
}

/** The programs that play a WAV file, in order of preference (macOS and Linux). */
export function playCommands(platform: string, file: string): Command[] {
  if (platform === 'darwin') {
    return [['afplay', [file]]]
  }
  return [
    ['paplay', [file]],
    ['aplay', ['-q', file]],
  ]
}

/**
 * On Windows one PowerShell stays open and plays each file it is sent,
 * so sentences follow each other without a program starting in between.
 */
const WINDOWS_PLAYER =
  '$p = New-Object Media.SoundPlayer; while ($null -ne ($f = [Console]::In.ReadLine())) { if ($f) { $p.SoundLocation = $f; $p.PlaySync() }; [Console]::Out.WriteLine("played") }'

let fileNumber = 0

/** Plays sound through the system's own player, one piece at a time. */
export class WavPlayer {
  private child?: ChildProcess
  private windows?: { child: ChildProcess; waiting: (() => void)[] }

  constructor(private readonly platform: string = process.platform) {}

  async play(samples: Float32Array, sampleRate: number): Promise<void> {
    if (process.env.OPENCODE_DICTATION_SPEAK_LOG) {
      appendFileSync(process.env.OPENCODE_DICTATION_SPEAK_LOG, `[audio ${(samples.length / sampleRate).toFixed(1)}s]\n`)
      return
    }
    const file = join(tmpdir(), `opencode-dictation-${process.pid}-${++fileNumber}.wav`)
    writeFileSync(file, wavBytes(samples, sampleRate))
    try {
      if (this.platform === 'win32') {
        await this.playOnWindows(file)
        return
      }
      for (const [command, args] of playCommands(this.platform, file)) {
        const ran = await new Promise<boolean>(resolve => {
          const child = spawn(command, args, { stdio: 'ignore', windowsHide: true })
          this.child = child
          child.on('error', () => resolve(false))
          child.on('close', () => resolve(true))
        })
        if (ran) {
          return
        }
      }
      throw new Error('No sound player found (on Linux install pulseaudio-utils or alsa-utils)')
    } finally {
      this.child = undefined
      rmSync(file, { force: true })
    }
  }

  private playOnWindows(file: string): Promise<void> {
    if (!this.windows) {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_PLAYER], {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      })
      const player = { child, waiting: [] as (() => void)[] }
      let buffer = ''
      child.stdout?.on('data', chunk => {
        buffer += chunk.toString()
        let line: number
        while ((line = buffer.indexOf('\n')) >= 0) {
          buffer = buffer.slice(line + 1)
          player.waiting.shift()?.()
        }
      })
      const done = () => {
        for (const resolve of player.waiting.splice(0)) resolve()
        if (this.windows === player) this.windows = undefined
      }
      child.on('close', done)
      child.on('error', done)
      child.stdin?.on('error', () => {})
      this.windows = player
    }
    const player = this.windows
    return new Promise(resolve => {
      player.waiting.push(resolve)
      player.child.stdin?.write(`${file}\n`)
    })
  }

  stop(): void {
    this.child?.kill()
    this.child = undefined
    // Killing the player is the only way to cut a sentence off; a new one starts next time.
    this.windows?.child.kill()
  }

  dispose(): void {
    this.stop()
  }
}

/** A short, soft two-note chime that says "your turn". */
export function chimeSamples(sampleRate: number): Float32Array {
  const note = 0.11
  const out = new Float32Array(Math.round(sampleRate * note * 2))
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate
    const inNote = t % note
    const freq = t < note ? 660 : 880
    const fade = Math.min(1, inNote / 0.01, (note - inNote) / 0.04)
    out[i] = 0.25 * fade * Math.sin(2 * Math.PI * freq * t)
  }
  return out
}
