import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { FRAME, readWav, type AudioSource } from '../src/core/audio'
import { HandsFree, Quiet, voiceCommand } from '../src/core/handsfree'
import { isWakeReady, wakeFiles } from '../src/core/models'
import { speechCommands, type Speaker } from '../src/core/speaker'
import { summarize, toSpeech } from '../src/core/summary'
import { createWakeWord, readPieces, tokenize, type WakeWord } from '../src/core/wake'

const fixture = (name: string) => join(import.meta.dir, 'fixtures', name)

describe('summary', () => {
  test('reads like speech: no markdown, code or long paths', () => {
    const reply = [
      '## Done',
      'I refactored `src/auth/login.ts` and added **4 tests**.',
      '```ts',
      'const x = 1',
      '```',
      '- All tests pass',
      'See https://example.com/docs for more.',
    ].join('\n')
    const spoken = toSpeech(reply)
    expect(spoken).not.toContain('```')
    expect(spoken).not.toContain('**')
    expect(spoken).not.toContain('src/auth')
    expect(spoken).toContain('login.ts')
    expect(spoken).toContain('a link')
  })

  test('keeps the first sentence or two, short enough to hear', () => {
    const said = summarize('I fixed the login bug. All 12 tests pass now. Here is a long explanation of every change I made, file by file.')
    expect(said).toBe('I fixed the login bug. All 12 tests pass now.')
    expect(summarize('word '.repeat(200)).length).toBeLessThanOrEqual(161)
    expect(summarize('I refactored the login function to use the new client. Then I added tests.')).toBe(
      'I refactored the login function to use the new client.',
    )
  })
})

describe('voice commands', () => {
  test('"send it" at the end sends the rest', () => {
    expect(voiceCommand('Add tests for the parser, send it.')).toEqual({ text: 'Add tests for the parser', ending: 'send' })
    expect(voiceCommand('Send it.')).toEqual({ text: '', ending: 'send' })
    expect(voiceCommand('and send it')).toEqual({ text: '', ending: 'send' })
  })
  test('"cancel that" throws the dictation away', () => {
    expect(voiceCommand('Cancel that.').ending).toBe('cancel')
    expect(voiceCommand('Never mind.').ending).toBe('cancel')
  })
  test('the words in the middle of a sentence are just words', () => {
    expect(voiceCommand('Did the server send it to the queue?').ending).toBeUndefined()
    expect(voiceCommand('Cancel that request in the API.').ending).toBeUndefined()
  })
})

describe('quiet', () => {
  test('sends after a pause once something was said', () => {
    let now = 0
    const q = new Quiet(3000, 8000, () => now)
    now = 2000
    q.phrase()
    now = 4000
    expect(q.check()).toBeUndefined()
    now = 5100
    expect(q.check()).toBe('send')
  })
  test('gives up when nothing is said', () => {
    let now = 0
    const q = new Quiet(3000, 8000, () => now)
    now = 7000
    expect(q.check()).toBeUndefined()
    now = 8500
    expect(q.check()).toBe('cancel')
  })
  test('speaking keeps it open', () => {
    let now = 0
    const q = new Quiet(3000, 8000, () => now)
    q.phrase()
    for (now = 1000; now < 20000; now += 1000) {
      q.sound()
      expect(q.check()).toBeUndefined()
    }
  })
})

describe('speech programs', () => {
  test('the text never goes on the command line', () => {
    for (const platform of ['win32', 'darwin', 'linux']) {
      for (const [, args] of speechCommands(platform)) {
        expect(args.join(' ')).not.toContain('hello')
      }
    }
    expect(speechCommands('win32')[0]![1].join(' ')).toContain('ReadToEnd')
    expect(speechCommands('linux').map(c => c[0])).toContain('espeak-ng')
  })
})

class FakeMic implements AudioSource {
  push?: (frame: Float32Array) => void
  stopped = false
  async start(onFrame: (frame: Float32Array) => void) {
    this.push = onFrame
  }
  async stop() {
    this.stopped = true
  }
  frame(value: number) {
    this.push!(new Float32Array(FRAME).fill(value))
  }
}

/** Hears the wake word in any frame whose first sample is 1. */
const fakeWake = (): WakeWord => ({ accept: f => f[0] === 1, reset: () => {} })

class FakeSpeaker implements Speaker {
  said: string[] = []
  release?: () => void
  async speak(text: string) {
    this.said.push(text)
    await new Promise<void>(r => (this.release = r))
  }
  stop() {
    this.release?.()
  }
}

describe('hands-free', () => {
  test('the wake word hands the microphone to a dictation, and back', async () => {
    const mic = new FakeMic()
    const woke: AudioSource[] = []
    const hf = new HandsFree({ onWake: s => woke.push(s) }, new FakeSpeaker())
    await hf.start(mic, fakeWake())
    mic.frame(0)
    expect(woke).toHaveLength(0)
    mic.frame(1)
    expect(woke).toHaveLength(1)
    expect(hf.state).toBe('dictating')
    const got: number[] = []
    await woke[0]!.start(f => got.push(f[0]!))
    mic.frame(0.5)
    mic.frame(1) // while dictating, frames go to the dictation, not the wake word
    expect(got).toEqual([0.5, 1])
    expect(woke).toHaveLength(1)
    await woke[0]!.stop()
    expect(hf.state).toBe('waiting')
    await hf.stop()
    expect(mic.stopped).toBe(true)
    expect(hf.state).toBe('off')
  })

  test('replies wait for the dictation to end, and the wake word is ignored while speaking', async () => {
    const mic = new FakeMic()
    const speaker = new FakeSpeaker()
    let now = 0
    const woke: AudioSource[] = []
    const hf = new HandsFree({ onWake: s => woke.push(s) }, speaker, () => now)
    await hf.start(mic, fakeWake())
    mic.frame(1)
    void hf.say('Done. I fixed it.')
    expect(speaker.said).toEqual([])
    hf.dictationDone()
    await Bun.sleep(0)
    expect(speaker.said).toEqual(['Done. I fixed it.'])
    expect(hf.state).toBe('speaking')
    mic.frame(1) // its own voice saying the phrase must not wake it
    expect(woke).toHaveLength(1)
    speaker.release!()
    await Bun.sleep(0)
    expect(hf.state).toBe('waiting')
    mic.frame(1) // still deaf for a moment after speaking
    expect(woke).toHaveLength(1)
    now = 1000
    mic.frame(1)
    expect(woke).toHaveLength(2)
    await hf.stop()
  })

  test('pause stops wake word listening while a dictation by hand runs', async () => {
    const mic = new FakeMic()
    let woke = 0
    const hf = new HandsFree({ onWake: () => woke++ }, new FakeSpeaker())
    await hf.start(mic, fakeWake())
    hf.pause(true)
    mic.frame(1)
    expect(woke).toBe(0)
    hf.pause(false)
    mic.frame(1)
    expect(woke).toBe(1)
    await hf.stop()
  })

  test('nothing is said when hands-free is off', async () => {
    const speaker = new FakeSpeaker()
    const hf = new HandsFree({ onWake: () => {} }, speaker)
    await hf.say('hello')
    expect(speaker.said).toEqual([])
  })
})

describe('wake word', () => {
  const ready = isWakeReady()

  test.skipIf(!ready)('splits the phrase into the model pieces', () => {
    const pieces = readPieces(readFileSync(wakeFiles().bpe))
    expect(pieces.size).toBeGreaterThan(400)
    expect(tokenize('hey open code', pieces)).toBe('▁HE Y ▁O P EN ▁CO DE')
  })

  test.skipIf(!ready)('hears "hey open code" and not similar words', async () => {
    const count = async (name: string) => {
      const wake = await createWakeWord(wakeFiles())
      const wave = readWav(fixture(name))
      const padded = new Float32Array(wave.length + 16000)
      padded.set(wave, 8000)
      let hits = 0
      for (let i = 0; i < padded.length; i += FRAME) {
        if (wake.accept(padded.slice(i, i + FRAME))) hits++
      }
      return hits
    }
    expect(await count('hey-open-code.wav')).toBe(1)
    expect(await count('not-the-wake-word.wav')).toBe(0)
  }, 30_000)

  test('fixtures exist', () => {
    for (const name of ['hey-open-code.wav', 'not-the-wake-word.wav', 'wake-then-prompt.wav']) {
      expect(existsSync(fixture(name))).toBe(true)
    }
  })
})

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { holdLock, lockHolder, releaseLock } from '../src/core/lock'
import { chimeSamples } from '../src/core/speaker'

describe('conversation', () => {
  test('after a reply is read out, it listens for a follow-up without the wake word', async () => {
    const mic = new FakeMic()
    const speaker = new FakeSpeaker()
    const reasons: string[] = []
    const hf = new HandsFree({ onWake: (_s, reason) => reasons.push(reason) }, speaker)
    await hf.start(mic, fakeWake())
    void hf.say('Done. I fixed it.', () => true)
    await Bun.sleep(0)
    expect(hf.state).toBe('speaking')
    speaker.release!()
    await Bun.sleep(0)
    expect(reasons).toEqual(['followup'])
    expect(hf.state).toBe('dictating')
    await hf.stop()
  })

  test('no follow-up after an error message, or when the reply is cut off', async () => {
    const mic = new FakeMic()
    const speaker = new FakeSpeaker()
    const reasons: string[] = []
    const hf = new HandsFree({ onWake: (_s, reason) => reasons.push(reason) }, speaker)
    await hf.start(mic, fakeWake())
    void hf.say('OpenCode stopped with an error.')
    await Bun.sleep(0)
    speaker.release!()
    await Bun.sleep(0)
    void hf.say('A long reply.', () => true)
    await Bun.sleep(0)
    hf.hush()
    await Bun.sleep(0)
    expect(reasons).toEqual([])
    expect(hf.state).toBe('waiting')
    await hf.stop()
  })

  test('no follow-up when the user moved to another session while it was talking', async () => {
    const mic = new FakeMic()
    const speaker = new FakeSpeaker()
    const reasons: string[] = []
    const hf = new HandsFree({ onWake: (_s, reason) => reasons.push(reason) }, speaker)
    await hf.start(mic, fakeWake())
    let onSameSession = true
    void hf.say('Done.', () => onSameSession)
    await Bun.sleep(0)
    onSameSession = false
    speaker.release!()
    await Bun.sleep(0)
    expect(reasons).toEqual([])
    expect(hf.state).toBe('waiting')
    await hf.stop()
  })

  test('"that\'s all" ends the conversation', () => {
    for (const phrase of ["That's all.", 'Stop.', 'Stop listening.', 'No thanks.']) {
      expect(voiceCommand(phrase).ending).toBe('cancel')
    }
    expect(voiceCommand('Stop the server and restart it.').ending).toBeUndefined()
  })

  test('the chime is short and quiet', () => {
    const chime = chimeSamples(24000)
    expect(chime.length / 24000).toBeLessThan(0.3)
    expect(Math.max(...chime.map(Math.abs))).toBeLessThanOrEqual(0.25)
  })
})

describe('one window listens', () => {
  test('the first window takes the lock; a second only takes it by hand', () => {
    const root = mkdtempSync(join(tmpdir(), 'dictation-lock-'))
    expect(holdLock({ onlyIfFree: true }, root, process.pid)).toBe(true)
    expect(lockHolder(root)).toBe(process.pid)
    // Another running process (the test runner's parent) asks politely and is refused.
    expect(holdLock({ onlyIfFree: true }, root, process.ppid)).toBe(false)
    expect(holdLock({}, root, process.ppid)).toBe(true)
    expect(lockHolder(root)).toBe(process.ppid)
    releaseLock(root, process.ppid)
    expect(lockHolder(root)).toBeUndefined()
  })

  test('two windows starting at once cannot both win', () => {
    const root = mkdtempSync(join(tmpdir(), 'dictation-lock-'))
    const first = holdLock({ onlyIfFree: true }, root, process.pid)
    const second = holdLock({ onlyIfFree: true }, root, process.ppid)
    expect([first, second]).toEqual([true, false])
  })

  test('a lock left by a closed window is ignored', () => {
    const root = mkdtempSync(join(tmpdir(), 'dictation-lock-'))
    holdLock({}, root, 999999)
    expect(lockHolder(root)).toBeUndefined()
    expect(holdLock({ onlyIfFree: true }, root, process.pid)).toBe(true)
  })
})
