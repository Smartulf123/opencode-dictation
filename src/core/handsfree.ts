// Hands-free mode: one open microphone that waits for the wake word, hands
// itself to dictation when it hears it, sends after a quiet moment, and stays
// deaf while the computer is talking.
import type { AudioSource } from './audio'
import type { Speaker } from './speaker'
import type { WakeWord } from './wake'

export type HandsFreeState = 'off' | 'waiting' | 'dictating' | 'speaking'

/** Why a dictation starts: the wake word, or the moment after a reply for a follow-up. */
export type WakeReason = 'wake' | 'followup'

export type HandsFreeEvents = {
  /** Start dictating from this source: the wake word was heard, or a reply was just read out. */
  onWake(source: AudioSource, reason: WakeReason): void
  onState?(state: HandsFreeState): void
  onError?(error: unknown): void
}

/** How long the microphone stays ignored after speaking, so the tail isn't heard. */
const DEAF_AFTER_MS = 400

export class HandsFree {
  state: HandsFreeState = 'off'
  private mic?: AudioSource
  private wake?: WakeWord
  /** Where frames go while dictating. */
  private sink?: (frame: Float32Array) => void
  private paused = false
  private deafUntil = 0
  private queue: { text: string; language?: string }[] = []
  private talking = false
  /**
   * After what is being said now, listen for a follow-up without the wake
   * word, if this still says yes then (the user may have moved on meanwhile).
   */
  private followUpAfter: (() => boolean) | false = false

  constructor(
    private readonly events: HandsFreeEvents,
    private readonly speaker: Speaker,
    private readonly now: () => number = Date.now,
  ) {}

  private setState(state: HandsFreeState) {
    if (this.state !== state) {
      this.state = state
      this.events.onState?.(state)
    }
  }

  get isOn(): boolean {
    return this.state !== 'off'
  }

  async start(mic: AudioSource, wake: WakeWord): Promise<void> {
    if (this.isOn) {
      return
    }
    this.mic = mic
    this.wake = wake
    wake.reset()
    this.setState('waiting')
    try {
      await mic.start(frame => this.onFrame(frame))
    } catch (error) {
      this.setState('off')
      throw error
    }
    if ((this.state as HandsFreeState) === 'off') {
      await mic.stop()
    }
  }

  async stop(): Promise<void> {
    this.queue = []
    this.speaker.stop()
    this.sink = undefined
    this.setState('off')
    const mic = this.mic
    this.mic = undefined
    await mic?.stop()
  }

  private onFrame(frame: Float32Array) {
    if (this.sink) {
      this.sink(frame)
      return
    }
    if (this.state !== 'waiting' || this.paused || this.now() < this.deafUntil) {
      return
    }
    if (this.wake?.accept(frame)) {
      this.followUpAfter = false
      this.setState('dictating')
      this.events.onWake(this.tap(), 'wake')
    }
  }

  /** A view of the open microphone for one dictation; stopping it returns to waiting. */
  private tap(): AudioSource {
    return {
      start: async onFrame => {
        this.sink = onFrame
      },
      stop: async () => {
        this.sink = undefined
        this.dictationDone()
      },
    }
  }

  /** Call when a dictation ends, however it ended. */
  dictationDone(): void {
    if (this.state !== 'dictating') {
      return
    }
    this.sink = undefined
    this.wake?.reset()
    this.setState('waiting')
    void this.speakNext()
  }

  /** Stops listening for the wake word while something else uses the microphone. */
  pause(paused: boolean): void {
    this.paused = paused
    if (!paused) {
      this.wake?.reset()
    }
  }

  /**
   * Says something, after any dictation in progress. With `followUp`, it then
   * listens for an answer straight away, without the wake word.
   */
  async say(text: string, followUp: (() => boolean) | false = false, language?: string): Promise<void> {
    if (!this.isOn || !text) {
      return
    }
    this.queue.push({ text, language })
    if (followUp) this.followUpAfter = followUp
    await this.speakNext()
  }

  /** Starts a dictation without the wake word, as if it had been heard. */
  listen(): void {
    if (this.state !== 'waiting') {
      return
    }
    this.followUpAfter = false
    this.setState('dictating')
    this.events.onWake(this.tap(), 'followup')
  }

  /** Cuts off what is being said. */
  hush(): void {
    this.queue = []
    this.followUpAfter = false
    this.speaker.stop()
  }

  private async speakNext(): Promise<void> {
    if (this.talking || this.state !== 'waiting') {
      return
    }
    this.talking = true
    try {
      while (this.queue.length && (this.state as HandsFreeState) !== 'off') {
        this.setState('speaking')
        const next = this.queue.shift()!
        await this.speaker.speak(next.text, next.language)
      }
    } catch (error) {
      this.queue = []
      this.events.onError?.(error)
    } finally {
      this.talking = false
      if ((this.state as HandsFreeState) === 'speaking') {
        this.deafUntil = this.now() + DEAF_AFTER_MS
        this.wake?.reset()
        this.setState('waiting')
        const stillWanted = this.followUpAfter
        if (stillWanted && !this.queue.length && stillWanted()) {
          this.listen()
        }
        this.followUpAfter = false
      }
    }
  }
}

export type Ending = 'send' | 'cancel' | undefined

/** Whole phrases that throw the dictation away, or end a conversation. */
const CANCEL = new Set([
  'cancel that',
  'never mind',
  'nevermind',
  "that's all",
  'that is all',
  'thats all',
  'stop',
  'stop listening',
  'no thanks',
  'no thank you',
  "that's it",
  'thats it',
  'goodbye',
  'bye',
])

/** "…and add tests, send it." -> types the rest and sends. */
export function voiceCommand(phrase: string): { text: string; ending: Ending } {
  const bare = phrase.toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (CANCEL.has(bare)) {
    return { text: '', ending: 'cancel' }
  }
  const send = /[\s,.!?]*\b(?:and )?send it[\s.!?]*$/i
  if (send.test(phrase)) {
    return { text: phrase.replace(send, '').replace(/[\s,;:-]+$/, '').trim(), ending: 'send' }
  }
  return { text: phrase, ending: undefined }
}

/** Decides when a hands-free dictation is over because the speaker went quiet. */
export class Quiet {
  private readonly started: number
  private lastSound: number
  private said = false

  constructor(
    private readonly sendAfterMs: number,
    private readonly giveUpMs: number,
    private readonly now: () => number = Date.now,
  ) {
    this.started = now()
    this.lastSound = this.started
  }

  /** Someone is speaking, or a phrase is still being written out. */
  sound(): void {
    this.lastSound = this.now()
  }

  phrase(): void {
    this.said = true
    this.sound()
  }

  check(): Ending {
    const quietFor = this.now() - this.lastSound
    if (this.said) {
      return quietFor >= this.sendAfterMs ? 'send' : undefined
    }
    return this.now() - this.started >= this.giveUpMs && quietFor >= 1000 ? 'cancel' : undefined
  }
}

