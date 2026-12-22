// Speaking with the voice the computer already has: offline, nothing to
// download, and it reads numbers and file names properly.
// Windows: System.Speech. macOS: say. Linux: spd-say or espeak-ng.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Windows PowerShell by its full path, so a powershell.exe in the project
 * folder or early on PATH is never run instead.
 */
export function powershell(env: Record<string, string | undefined> = process.env): string {
  return join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

/** Every program is started from the home folder, never the project folder. */
export const SPAWN_CWD = homedir()

export interface Speaker {
  /** Resolves when the text has been spoken (or stopped). */
  speak(text: string, language?: string): Promise<void>
  stop(): void
}

type Command = [string, string[]]

/** Exit code of the Windows speaker when no installed voice speaks the language. */
export const NO_VOICE = 3

/** A two-letter language code, or nothing: it ends up in a command line. */
function safeLanguage(language?: string): string | undefined {
  return language && /^[a-z]{2}$/.test(language) ? language : undefined
}

/** The installed macOS voice for a language, from `say -v ?`. */
function macVoice(language: string): string | undefined {
  const list = spawnSync('say', ['-v', '?'], { encoding: 'utf8', cwd: SPAWN_CWD }).stdout ?? ''
  const line = list.split('\n').find(l => new RegExp(`\\s${language}[_-][A-Z]{2}\\s`).test(l))
  return line?.match(/^(.+?)\s{2,}/)?.[1]?.trim()
}

/**
 * The programs to try, in order. The text always goes in on stdin, never on
 * the command line. With a language, a voice for it is picked, and when the
 * computer has none nothing is said (rather than reading it wrongly).
 */
export function speechCommands(platform: string, rate = 0, language?: string): Command[] {
  const lang = safeLanguage(language)
  if (platform === 'win32') {
    const pick = lang
      ? `$v=$s.GetInstalledVoices()|?{$_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq '${lang}'}|select -First 1; ` +
        `if(-not $v){exit ${NO_VOICE}}; $s.SelectVoice($v.VoiceInfo.Name); `
      : ''
    const script =
      '[Console]::InputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Speech; ' +
      `$s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.Rate=${Math.round(Math.max(-10, Math.min(10, rate)))}; ` +
      pick +
      '$s.Speak([Console]::In.ReadToEnd())'
    return [[powershell(), ['-NoProfile', '-NonInteractive', '-Command', script]]]
  }
  if (platform === 'darwin') {
    if (lang) {
      const voice = macVoice(lang)
      return voice ? [['say', ['-v', voice, '-f', '-']]] : []
    }
    return [['say', ['-f', '-']]]
  }
  return lang
    ? [
        ['spd-say', ['-w', '-e', '-l', lang]],
        ['espeak-ng', ['-v', lang, '--stdin']],
      ]
    : [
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

  /**
   * Says `text`, in `language` when given. Resolves false when the computer
   * has no voice for that language, so nothing was said.
   */
  async speak(text: string, language?: string): Promise<void> {
    await this.speakIn(text, language)
  }

  async speakIn(text: string, language?: string): Promise<boolean> {
    // For tests: write what would be said to a file instead.
    const log = process.env.OPENCODE_DICTATION_SPEAK_LOG
    if (log) {
      appendFileSync(log, `${language && language !== 'en' ? `[${language}] ` : ''}${text}\n`)
      return true
    }
    this.stop()
    this.stopped = false
    const commands = speechCommands(this.platform, this.rate, language)
    for (const [command, args] of commands) {
      const ran = await this.run(command, args, text)
      if (ran === 'no-voice') return false
      if (ran === 'ok' || this.stopped) return true
    }
    if (language && language !== 'en') return false
    throw new Error('No speech program found (on Linux install speech-dispatcher or espeak-ng)')
  }

  /** 'missing' when the program is not installed. */
  private run(command: string, args: string[], text: string): Promise<'ok' | 'missing' | 'no-voice'> {
    return new Promise(resolve => {
      const child = spawn(command, args, { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, cwd: SPAWN_CWD })
      this.child = child
      child.on('error', () => resolve('missing'))
      child.on('close', code => resolve(code === NO_VOICE ? 'no-voice' : 'ok'))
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
  /** A folder only this user can read, made on first use and removed on dispose. */
  private dir?: string

  constructor(private readonly platform: string = process.platform) {}

  async play(samples: Float32Array, sampleRate: number): Promise<void> {
    if (process.env.OPENCODE_DICTATION_SPEAK_LOG) {
      appendFileSync(process.env.OPENCODE_DICTATION_SPEAK_LOG, `[audio ${(samples.length / sampleRate).toFixed(1)}s]\n`)
      return
    }
    this.dir ??= mkdtempSync(join(tmpdir(), 'opencode-dictation-'))
    const file = join(this.dir, `${++fileNumber}.wav`)
    writeFileSync(file, wavBytes(samples, sampleRate), { flag: 'wx', mode: 0o600 })
    try {
      if (this.platform === 'win32') {
        await this.playOnWindows(file)
        return
      }
      for (const [command, args] of playCommands(this.platform, file)) {
        const ran = await new Promise<boolean>(resolve => {
          const child = spawn(command, args, { stdio: 'ignore', windowsHide: true, cwd: SPAWN_CWD })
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
      const child = spawn(powershell(), ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_PLAYER], {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
        cwd: SPAWN_CWD,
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
    if (this.dir) rmSync(this.dir, { recursive: true, force: true })
    this.dir = undefined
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
