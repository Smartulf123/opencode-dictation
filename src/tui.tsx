/** @jsxImportSource @opentui/solid */
// OpenCode Dictation: a microphone in the prompt bar. Click it (or press the
// shortcut, or type /dictate) and speak; each phrase is typed into the prompt
// as you pause. Click again to stop, Enter to stop and send, Esc to cancel.
// Speech is turned into text on this computer with Whisper; nothing is sent
// anywhere.
import { readFileSync } from 'node:fs'
import { Show } from 'solid-js'
import { Plugin } from '@opencode/plugin/tui'
import { MicrophoneSource, WavFileSource, listMicrophones, type AudioSource } from './core/audio'
import { createEngine, type Engine } from './core/engine'
import { HandsFree, Quiet, voiceCommand, type Ending, type HandsFreeState } from './core/handsfree'
import { holdLock, lockHolder, releaseLock } from './core/lock'
import { NeuralSpeaker } from './core/neural-speaker'
import { SystemSpeaker, WavPlayer, chimeSamples, type Speaker } from './core/speaker'
import { VOICES, ensureVoice, isVoiceName, isVoiceReady, type VoiceName , voiceModel } from './core/voices'
import { showPopup } from './core/popup'
import { toSpeech, speechText, summarize } from './core/summary'
import { dictationLanguage, guessLanguage } from './core/language'
import { LanguageSpeaker } from './core/language-speaker'
import { LANGUAGE_VOICES, LANGUAGE_VOICE_MB, hasLanguageVoice, isLanguageVoiceReady } from './core/language-voices'
import { DEFAULT_PHRASE, createWakeWord, displayPhrase, type WakeWord } from './core/wake'
import {
  MODEL_NAMES,
  MODEL_SIZE_MB,
  WAKE_SIZE_MB,
  ensureModel,
  ensureWakeModel,
  isModelName,
  isModelReady,
  isWakeReady,
  type ModelName,
} from './core/models'
import { DictationSession, type SessionState } from './core/session'
import { InlineDraft, type Editor } from './core/inline'
import { levelBar } from './core/text'

const RED = '#E5484D'

type Live = {
  state: SessionState
  peak: number
  speaking: boolean
  /** Shown beside the icon while starting, e.g. the download progress. */
  note: string
  /** The words of the phrase being spoken, before the pause makes them final. */
  draft: string
  /** Finished phrases are still being turned into text. */
  busy: boolean
  handsFree: HandsFreeState
  /** Keeps the mic's width for a moment after a click, so nothing slides under the mouse. */
  holdWidth: number
}

type Settings = {
  model: string
  device: string
  uses: number
  voice: string
  popups: boolean
  /** Hands-free, remembered across sessions: '' until the user has been asked. */
  handsFree: '' | 'on' | 'off'
  /** Set once the tip about the small model for other languages has been shown. */
  smallTip?: boolean
}

/** The stop-and-send hint shows during the first few dictations, then the footer stays short. */
const HINT_USES = 3



function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export default Plugin.define({
  id: 'opencode-dictation',
  setup(context) {
    const options = context.options ?? {}
    const key: string = typeof options.key === 'string' ? options.key : 'alt+v'
    // Dictation is English unless set: guessing the language turns short
    // phrases in other languages (and noise) into nonsense in a third one.
    // "auto" asks Whisper to detect it anyway.
    const language: string = dictationLanguage(options.language)
    const sendOnEnter = options.sendOnEnter !== false
    // A WAV file to "speak" instead of the microphone: for tests and demos.
    const testWav: string = options.testWav || process.env.OPENCODE_DICTATION_WAV || ''

    const [settings, setSettings] = context.storage.store<Settings>('settings', {
      initial: { model: isModelName(options.model) ? options.model : 'base', device: '', uses: 0, voice: isVoiceName(options.voice) ? options.voice : '', popups: options.popups !== false, handsFree: '' },
    })
    const [live, setLive] = context.storage.memory<Live>('live', {
      initial: { state: 'idle', peak: 0, speaking: false, note: '', draft: '', busy: false, handsFree: 'off', holdWidth: 0 },
    })
    setLive(d => {
      d.state = 'idle'
      d.note = ''
      d.draft = ''
      d.busy = false
      d.handsFree = 'off'
    })

    // Hands-free settings: the wake phrase, how long a silence sends the
    // prompt, and whether replies are read out.
    const wakePhrase: string = typeof options.wakePhrase === 'string' ? options.wakePhrase : DEFAULT_PHRASE
    const wakeLabel = displayPhrase(wakePhrase)
    const sendAfterMs = (typeof options.pause === 'number' ? options.pause : 3) * 1000
    const speakReplies = options.speak !== false
    // After a reply is read out, how long to listen for a follow-up without
    // the wake word (0 turns it off).
    const followUpMs = (typeof options.followUp === 'number' ? options.followUp : 8) * 1000
    const chimePlayer = new WavPlayer()

    const toast = (message: string, variant: 'info' | 'success' | 'warning' | 'error' = 'info') =>
      context.ui.toast.show({ title: 'Dictation', message, variant })

    const model = (): ModelName => (isModelName(settings.model) ? settings.model : 'base')

    // One engine per model, loaded on first use and kept for the next time.
    const engines = new Map<string, Promise<Engine>>()
    const engineFor = (name: ModelName): Promise<Engine> => {
      const id = `${name}:${language}`
      let engine = engines.get(id)
      if (!engine) {
        engine = (async () => {
          if (!isModelReady(name)) {
            toast(`Downloading the ${name} speech model (about ${MODEL_SIZE_MB[name]} MB), once.`)
          }
          const files = await ensureModel(name, (done, total) => {
            const pct = Math.floor((done / total) * 100)
            setLive(d => {
              d.note = `downloading model ${pct}%`
            })
          })
          setLive(d => {
            d.note = 'loading model'
          })
          // Other languages are much less accurate with the smaller models: say so, once.
          if (language !== 'en' && name !== 'small' && !settings.smallTip) {
            toast(
              `Dictation in languages other than English works much better with the small model. Type /dictate-model and pick small (about ${MODEL_SIZE_MB.small} MB).`,
              'info',
            )
            void setSettings(d => {
              d.smallTip = true
            })
          }
          return createEngine(files, { language })
        })()
        engines.set(id, engine)
        engine.catch(() => engines.delete(id))
      }
      return engine
    }

    // The prompt that was focused when dictation started. Phrases go there,
    // at its cursor, so typing and speaking mix.
    let target: Editor | undefined
    let inline: InlineDraft | undefined
    let held = ''
    // The prompt last seen focused: a click on the mic must not take the
    // keyboard away from it.
    let lastEditor: (Editor & { focus?: () => void }) | undefined
    const focusedEditor = () => {
      const editor = context.renderer.currentFocusedEditor as unknown as Editor | null
      if (editor) lastEditor = editor
      return editor
    }

    // While a dictation was started by the wake word.
    let quiet: Quiet | undefined
    let ticker: ReturnType<typeof setInterval> | undefined
    let startedEmpty = false

    /** Which screen the prompt belongs to: home or one session. */
    const routeKey = () => {
      const route = context.ui.router.current()
      return route.type === 'session' ? `session:${route.sessionID}` : route.type
    }
    let dictationRoute = ''
    /** The screen a follow-up belongs to: the session whose reply was just read. */
    let followUpRoute = ''

    const endHandsFree = async (ending: Ending) => {
      clearInterval(ticker)
      quiet = undefined
      if (ending === 'send') {
        // Saying "send it" or going quiet sends, whatever Enter does, but only
        // into the same prompt on the same screen where the dictation began.
        const leftOver = await stop()
        const samePrompt = target && !target.isDestroyed && focusedEditor() === target && routeKey() === dictationRoute
        if (samePrompt && !leftOver) {
          context.keymap.dispatch('prompt.submit')
        } else {
          toast('Not sent: you moved away from the prompt while talking. Press Enter to send it.', 'warning')
        }
      } else if (ending === 'cancel') {
        await session.cancel()
        if (startedEmpty && target && !target.isDestroyed && focusedEditor() === target && target.plainText) {
          context.keymap.dispatch('prompt.clear')
        }
      }
    }

    const write = (phrase: string) => {
      if (quiet) {
        const command = voiceCommand(phrase)
        quiet.phrase()
        if (command.ending) {
          // Not from inside the transcription chain, which stopping waits for.
          setTimeout(() => void endHandsFree(command.ending), 0)
        }
        phrase = command.text
        if (!phrase) {
          inline?.clear()
          return
        }
      }
      const editor = target && !target.isDestroyed ? target : null
      if (editor && focusedEditor() === editor) {
        if (held) {
          phrase = `${held} ${phrase}`
          held = ''
        }
        inline ??= new InlineDraft(editor, context.theme.text.muted)
        inline.commit(phrase)
        return
      }
      if (!editor && focusedEditor() === null) {
        // No edit buffer to talk to: paste it the way a terminal would.
        context.renderer.keyInput.processPaste(new TextEncoder().encode(`${phrase} `))
        return
      }
      // The prompt lost focus (a dialog is open); keep the words until it is back.
      held = held ? `${held} ${phrase}` : phrase
    }

    const session = new DictationSession({
      onPhrase: write,
      onState: state =>
        setLive(d => {
          if (state === 'idle') {
            setTimeout(refocus, 0)
            clearInterval(ticker)
            quiet = undefined
            handsFree.pause(false)
            handsFree.dictationDone()
          }
          d.state = state
          if (state !== 'starting') {
            d.note = ''
          }
          if (state === 'idle') {
            d.peak = 0
            d.speaking = false
            d.draft = ''
            d.busy = false
          }
        }),
      onDraft: draft => {
        // The draft goes into the prompt itself, greyed, at the cursor.
        const editor = target && !target.isDestroyed ? target : null
        if (!editor || focusedEditor() !== editor) {
          return
        }
        inline ??= new InlineDraft(editor, context.theme.text.muted)
        if (draft) {
          inline.show(draft)
        } else {
          inline.clear()
        }
        setLive(d => {
          d.draft = draft
        })
      },
      onBusy: busy =>
        setLive(d => {
          d.busy = busy
        }),
      onLevel: (peak, speaking) =>
        setLive(d => {
          if (speaking) {
            quiet?.sound()
          }
          // Smooth the meter so it reads as a level, not flicker.
          d.peak = Math.max(peak * 3, d.peak * 0.8)
          d.speaking = speaking
        }),
      onError: error => toast(`Could not transcribe: ${errorText(error)}`, 'error'),
    })

    const source = (): AudioSource =>
      testWav ? WavFileSource.fromFile(testWav) : new MicrophoneSource(settings.device)

    const start = async (from?: AudioSource) => {
      if (session.state !== 'idle') {
        return
      }
      if (!from) {
        // A dictation by hand has its own microphone: don't listen twice.
        handsFree.pause(true)
      }
      target = focusedEditor() ?? (lastEditor && !lastEditor.isDestroyed ? lastEditor : undefined)
      dictationRoute = routeKey()
      inline = undefined
      held = ''
      showHint = settings.uses < HINT_USES
      try {
        await session.start(from ?? source(), engineFor(model()))
        if ((session.state as SessionState) === 'listening') {
          void setSettings(d => {
            d.uses = (d.uses ?? 0) + 1
          })
        }
      } catch (error) {
        handsFree.pause(false)
        handsFree.dictationDone()
        toast(`Could not start dictation: ${errorText(error)}`, 'error')
      }
    }

    /** Stops dictating; true when words were left unwritten (the prompt had lost focus). */
    const stop = async (): Promise<boolean> => {
      await session.stop()
      if (held) {
        toast(`The prompt was not focused, so this was not typed: "${held}"`, 'warning')
        held = ''
        return true
      }
      return false
    }

    let showHint = true

    let micBox: { width: number } | undefined
    let releaseHold: ReturnType<typeof setTimeout> | undefined

    /** The mic in the prompt bar: toggle, and keep typing going to the prompt. */
    const clickMic = (event?: { preventDefault?: () => void; stopPropagation?: () => void }) => {
      event?.preventDefault?.()
      event?.stopPropagation?.()
      // Starting or stopping changes the mic's text and width at once. Without
      // this, the release of the same click lands on the footer item next to
      // it (agents, commands) and opens that menu.
      const width = micBox?.width ?? 0
      setLive(d => {
        d.holdWidth = width
      })
      clearTimeout(releaseHold)
      releaseHold = setTimeout(
        () =>
          setLive(d => {
            d.holdWidth = 0
          }),
        600,
      )
      const editor = (focusedEditor() ?? lastEditor) as (Editor & { focus?: () => void }) | undefined
      toggle()
      // The release of the click can blur the prompt; give it back after.
      setTimeout(refocus, 150)
    }

    /** Puts the keyboard back in the prompt if nothing else has it (no dialog open). */
    const refocus = () => {
      const editor = lastEditor as (Editor & { focus?: () => void }) | undefined
      if (!context.renderer.currentFocusedEditor && editor && !editor.isDestroyed && context.keymap.mode.current() === 'base') {
        editor.focus?.()
      }
    }

    const toggle = () => {
      if (session.state === 'idle') {
        void start()
      } else if (session.state === 'listening' || session.state === 'starting') {
        void stop()
      }
    }

    const finishAndSend = async () => {
      await stop()
      if (sendOnEnter) {
        context.keymap.dispatch('prompt.submit')
      }
    }

    const isActive = () => live.state !== 'idle'

    // The voice replies are read with: chosen in /dictate-voice (or the first
    // time hands-free is turned on). The system voice is the fallback.
    const systemVoice = new SystemSpeaker(typeof options.rate === 'number' ? options.rate : 1)
    let neural: { name: VoiceName; speaker: NeuralSpeaker } | undefined
    const voice = (): VoiceName => (settings.voice === 'system' ? 'system' : 'kokoro')
    const neuralFor = (name: VoiceName) => {
      if (name === 'system') return undefined
      if (neural?.name !== name) {
        neural?.speaker.dispose()
        neural = { name, speaker: new NeuralSpeaker(() => ensureVoice()) }
      }
      return neural.speaker
    }
    /** Loads (and if needed downloads) the chosen voice ahead of the first reply. */
    const prepareVoice = async () => {
      const name = voice()
      const speaker = neuralFor(name)
      if (!speaker) return
      const info = VOICES.find(v => v.name === name)!
      if (!isVoiceReady(name)) {
        toast(`Downloading the ${info.title} voice (about ${info.sizeMb} MB), once.`)
      }
      try {
        await speaker.load()
      } catch (error) {
        toast(`Could not load the ${info.title} voice, using the system voice: ${errorText(error)}`, 'warning')
      }
    }
    // The English voice's dictionary, read once, tells English replies from others.
    let english: Set<string> | null | undefined
    const englishWords = (): ((word: string) => boolean) | undefined => {
      if (english === undefined) {
        try {
          english = new Set(readFileSync(voiceModel().lexicon, 'utf8').split('\n').map(line => line.slice(0, line.indexOf(' '))))
        } catch {
          english = null
        }
      }
      return english ? word => english!.has(word) : undefined
    }
    // Replies in other languages: that language's natural voice (downloaded
    // the first time), else a system voice for it, else only the pop-up.
    const languageVoices = options.languageVoices !== false
    const languageSpeaker = new LanguageSpeaker()
    const replyVoice: Speaker = {
      async speak(text, language = 'en') {
        if (language !== 'en') {
          if (languageVoices && hasLanguageVoice(language)) {
            const info = LANGUAGE_VOICES[language]!
            if (!isLanguageVoiceReady(language)) {
              toast(`Downloading the ${info.title} voice (about ${LANGUAGE_VOICE_MB} MB), once.`)
            }
            try {
              return await languageSpeaker.speak(text, language)
            } catch (error) {
              toast(`Could not use the ${info.title} voice: ${errorText(error)}`, 'warning')
            }
          }
          await systemVoice.speakIn(text, language).catch(() => false)
          return
        }
        const speaker = neuralFor(voice())
        if (speaker) {
          try {
            return await speaker.speak(text)
          } catch {
            // Fall through to the voice that always works.
          }
        }
        return systemVoice.speak(text)
      },
      stop() {
        neural?.speaker.stop()
        languageSpeaker.stop()
        systemVoice.stop()
      },
    }
    const chooseVoice = async (): Promise<boolean> => {
      const picked = await context.ui.dialog.select<VoiceName>({
        title: 'Voice for reading replies',
        current: isVoiceName(settings.voice) ? settings.voice : undefined,
        options: VOICES.map(v => ({
          title: v.title,
          value: v.name,
          description: v.description,
          footer: v.sizeMb === 0 || isVoiceReady(v.name) ? 'ready' : `${v.sizeMb} MB download`,
        })),
      })
      if (!picked) return false
      await setSettings(d => {
        d.voice = picked
      })
      toast(`Voice: ${VOICES.find(v => v.name === picked)!.title}`, 'success')
      if (handsFree.isOn) void prepareVoice()
      return true
    }

    const handsFree = new HandsFree(
      {
        onWake: async (from, reason) => {
          const editor = focusedEditor()
          startedEmpty = !editor?.plainText
          if (reason === 'followup') {
            // A short sound says "your turn"; listening starts once it has played.
            await chimePlayer.play(chimeSamples(24000), 24000).catch(() => {})
            // Moved to another session while it chimed: don't answer into that one.
            if (routeKey() !== followUpRoute) {
              handsFree.dictationDone()
              return
            }
          }
          quiet = new Quiet(sendAfterMs, reason === 'followup' ? followUpMs : 8000)
          ticker = setInterval(() => {
            if (live.busy || live.draft) {
              quiet?.sound()
            }
            const ending = quiet?.check()
            if (ending) {
              void endHandsFree(ending)
            }
          }, 250)
          void start(from)
        },
        onState: state =>
          setLive(d => {
            d.handsFree = state
          }),
        onError: error => toast(`Could not speak: ${errorText(error)}`, 'error'),
      },
      replyVoice,
    )

    let wakeWord: Promise<WakeWord> | undefined
    let lockWatch: ReturnType<typeof setInterval> | undefined
    let turningOn = false
    /** Turns hands-free on or off; the choice is remembered for every session after. */
    const toggleHandsFree = async (turnOn = !handsFree.isOn, remember = true) => {
      if (remember) {
        await setSettings(d => {
          d.handsFree = turnOn ? 'on' : 'off'
        })
      }
      if (!turnOn) {
        if (handsFree.isOn) {
          clearInterval(lockWatch)
          await handsFree.stop()
          releaseLock()
          toast('Hands-free is off')
        }
        return
      }
      if (handsFree.isOn) {
        return
      }
      if (turningOn) {
        return
      }
      turningOn = true
      try {
        if (!isWakeReady()) {
          toast(`Downloading the wake word model (about ${WAKE_SIZE_MB} MB), once.`)
        }
        wakeWord ??= ensureWakeModel().then(files =>
          createWakeWord(files, {
            phrase: wakePhrase,
            threshold: typeof options.threshold === 'number' ? options.threshold : undefined,
          }),
        )
        // Load the speech model now, so the first "hey" is answered at once.
        void engineFor(model()).catch(() => {})
        if (speakReplies) void prepareVoice()
        await handsFree.start(source(), await wakeWord)
        holdLock()
        // If hands-free is turned on in another window, that one listens and this one stops.
        clearInterval(lockWatch)
        lockWatch = setInterval(() => {
          const holder = lockHolder()
          if (holder === undefined) {
            holdLock({ onlyIfFree: true })
          } else if (holder !== process.pid && handsFree.isOn) {
            clearInterval(lockWatch)
            void handsFree.stop()
            toast('Hands-free moved to another OpenCode window.')
          }
        }, 3000)
        // When it comes back on by itself, the prompt bar says so; no toast.
        if (remember) toast(`Hands-free is on. Say "${wakeLabel}".`, 'success')
      } catch (error) {
        wakeWord = undefined
        toast(`Could not start hands-free: ${errorText(error)}`, 'error')
      } finally {
        turningOn = false
      }
    }

    // Reading out what happened, for the sessions open in this terminal.
    const isMine = (sessionID: string) => {
      if (context.data.session.root(sessionID) !== sessionID) {
        return false
      }
      const route = context.ui.router.current()
      return (
        (route.type === 'session' && route.sessionID === sessionID) ||
        context.ui.tabs.list().some(tab => tab.sessionID === sessionID)
      )
    }
    const announce = (sessionID: string, title: string, text: () => Promise<string> | string, followUp = false) => {
      const speak = handsFree.isOn && speakReplies
      // A follow-up only for the session on screen, checked again when the
      // reply has been read and after the chime, so an answer lands in the right prompt.
      const replyRoute = `session:${sessionID}`
      const followUpCheck = followUp && followUpMs > 0 ? () => routeKey() === replyRoute && ((followUpRoute = replyRoute), true) : false
      const popup = settings.popups !== false
      if ((!speak && !popup) || !isMine(sessionID)) {
        return
      }
      void Promise.resolve(text()).then(reply => {
        if (popup) {
          // The pop-up gets the first sentence; the voice reads the whole reply.
          const short = summarize(reply) || reply
          const session = context.data.session.get(sessionID)?.title
          void showPopup(title, session && !/^new session/i.test(session) ? `${session}: ${short}` : short)
        }
        if (speak) {
          // After a finished reply, listen for an answer without the wake word.
          const language = guessLanguage(toSpeech(reply), { isEnglishWord: englishWords(), context: lastPrompt(sessionID) })
          void handsFree.say(speechText(reply, 1500, language) || 'Done.', followUpCheck, language)
        }
      })
    }
    /** What the user last wrote in a session (already synced by lastReply). */
    const lastPrompt = (sessionID: string): string => {
      const messages = context.data.session.message.list(sessionID)
      for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i]!
        if (message.type === 'user') return message.text
      }
      return ''
    }
    const lastReply = async (sessionID: string) => {
      await context.data.session.message.sync(sessionID)
      const messages = context.data.session.message.list(sessionID)
      for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i]!
        if (message.type !== 'assistant') {
          continue
        }
        const reply = message.content.flatMap(part => (part.type === 'text' ? [part.text] : [])).join('\n')
        if (reply.trim()) {
          return reply
        }
      }
      return 'Done.'
    }
    const unsubscribe = [
      context.data.on('session.execution.succeeded', event =>
        announce(event.data.sessionID, 'OpenCode is done', () => lastReply(event.data.sessionID), true),
      ),
      context.data.on('session.execution.failed', event =>
        announce(event.data.sessionID, 'OpenCode stopped', () => 'OpenCode stopped with an error.'),
      ),
      context.data.on('permission.asked', event =>
        announce(event.data.sessionID, 'OpenCode needs you', () => 'OpenCode needs your permission.'),
      ),
    ]
    // Hands-free comes back on by itself in every session once turned on. A
    // new user is asked once rather than having the microphone switched on
    // unasked. With several OpenCode windows open, only the first listens.
    const autoStart = async () => {
      if (process.env.OPENCODE_DICTATION_NO_AUTOSTART) return
      let wanted = options.handsfree === true || settings.handsFree === 'on'
      if (!wanted && settings.handsFree === '' && options.handsfree !== false) {
        const yes = await context.ui.dialog.confirm({
          title: 'Talk to OpenCode',
          message:
            `Say "${wakeLabel}", then what you want. It is sent when you stop talking, the reply is read out, ` +
            'and you can answer straight away. The microphone listens while OpenCode is open; ' +
            'your voice is turned into text on this computer. Turn on hands-free? (/handsfree turns it off.)',
          label: { confirm: 'Turn on', cancel: 'Not now' },
        })
        await setSettings(d => {
          d.handsFree = yes ? 'on' : 'off'
        })
        wanted = yes === true
      }
      if (!wanted) return
      if (!holdLock({ onlyIfFree: true })) {
        toast('Hands-free is already on in another OpenCode window. Type /handsfree here to move it.')
        return
      }
      await toggleHandsFree(true, false)
    }
    setTimeout(() => void autoStart(), 800)

    context.keymap.layer(() => ({
      mode: 'global',
      commands: [
        {
          id: 'dictation.toggle',
          title: 'Dictation: start or stop',
          description: 'Speak into the prompt; each phrase is typed when you pause',
          group: 'Dictation',
          palette: true,
          slash: { name: 'dictate' },
          bind: key,
          run: toggle,
        },
        {
          id: 'dictation.handsfree',
          title: 'Dictation: hands-free on or off',
          description: `Say "${wakeLabel}" to dictate; replies are read out`,
          group: 'Dictation',
          palette: true,
          slash: { name: 'handsfree' },
          run: () => {
            void toggleHandsFree(!handsFree.isOn)
          },
        },
        {
          id: 'dictation.voice',
          title: 'Dictation: choose the voice for replies',
          group: 'Dictation',
          palette: true,
          slash: { name: 'dictate-voice' },
          run: () => {
            void chooseVoice()
          },
        },
        {
          id: 'dictation.popups',
          title: 'Dictation: pop-ups when OpenCode is done, on or off',
          group: 'Dictation',
          palette: true,
          slash: { name: 'dictate-popups' },
          run: async () => {
            const on = settings.popups === false
            await setSettings(d => {
              d.popups = on
            })
            toast(on ? 'Pop-ups are on: you get one when OpenCode is done.' : 'Pop-ups are off.', 'success')
            if (on) void showPopup('OpenCode', 'Pop-ups are on. This is what they look like.')
          },
        },
        {
          id: 'dictation.model',
          title: 'Dictation: choose the speech model',
          group: 'Dictation',
          palette: true,
          slash: { name: 'dictate-model' },
          run: async () => {
            const picked = await context.ui.dialog.select<ModelName>({
              title: 'Speech model',
              current: model(),
              options: MODEL_NAMES.map(name => ({
                title: name,
                value: name,
                description: {
                  tiny: 'fastest, least accurate',
                  base: 'a good balance (default)',
                  small: 'most accurate, slower on a CPU',
                }[name],
                footer: isModelReady(name) ? 'downloaded' : `${MODEL_SIZE_MB[name]} MB download`,
              })),
            })
            if (picked) {
              await setSettings(d => {
                d.model = picked
              })
              toast(`Speech model: ${picked}`, 'success')
            }
          },
        },
        {
          id: 'dictation.microphone',
          title: 'Dictation: choose the microphone',
          group: 'Dictation',
          palette: true,
          slash: { name: 'dictate-mic' },
          run: async () => {
            let mics: string[]
            try {
              mics = await listMicrophones()
            } catch (error) {
              toast(`Could not list microphones: ${errorText(error)}`, 'error')
              return
            }
            const picked = await context.ui.dialog.select<string>({
              title: 'Microphone',
              current: settings.device,
              options: [
                { title: 'System default', value: '' },
                ...mics.map(name => ({ title: name, value: name })),
              ],
            })
            if (picked !== undefined) {
              await setSettings(d => {
                d.device = picked
              })
              toast(`Microphone: ${picked || 'system default'}`, 'success')
            }
          },
        },
      ],
    }))

    // While dictating, Enter finishes the last words before sending, and Esc
    // throws the recording away. Everything else types as usual.
    context.keymap.layer(() => ({
      mode: 'global',
      priority: 100,
      enabled: isActive,
      commands: [
        {
          title: 'Dictation: stop and send',
          group: 'Dictation',
          bind: 'return',
          run: () => {
            void finishAndSend()
          },
        },
        {
          title: 'Dictation: cancel',
          group: 'Dictation',
          bind: 'escape',
          run: () => {
            void session.cancel()
          },
        },
      ],
    }))

    const status = () => {
      if (live.state === 'starting') {
        return live.note || 'starting'
      }
      return live.state === 'finishing' ? 'finishing' : 'listening'
    }

    // Esc cuts off a reply being read out.
    context.keymap.layer(() => ({
      mode: 'global',
      priority: 100,
      enabled: () => live.handsFree === 'speaking',
      commands: [{ title: 'Dictation: stop reading', group: 'Dictation', bind: 'escape', run: () => handsFree.hush() }],
    }))

    context.ui.slot({
      append: 'prompt.footer.status',
      render: () => (
        <box
          ref={(el: { width: number }) => (micBox = el)}
          flexDirection="row"
          flexShrink={0}
          minWidth={live.holdWidth || undefined}
          onMouseDown={clickMic}
        >
          <Show
            when={isActive()}
            fallback={
              <text fg={context.theme.text.muted}>
                🎙{' '}
                <span style={{ fg: context.theme.text.faint }}>
                  {live.handsFree === 'waiting'
                    ? `say “${wakeLabel}”`
                    : live.handsFree === 'speaking'
                      ? 'speaking, esc to stop'
                      : key}
                </span>
              </text>
            }
          >
            <text fg={RED}>
              {live.state === 'starting' ? '◌ ' : '● '}
              <span style={{ fg: context.theme.text.base }}>{status()}</span>
              {/* Bars only while you speak, so a quiet room shows nothing. */}
              {live.state === 'listening' && live.speaking ? ` ${levelBar(live.peak, 3)}` : ''}
              <span style={{ fg: context.theme.text.faint }}>{live.busy ? ' …' : ''}</span>
              <span style={{ fg: context.theme.text.faint }}>
                {live.state === 'listening' && showHint
                  ? sendOnEnter
                    ? '  enter send, esc cancel'
                    : '  esc cancel'
                  : ''}
              </span>
            </text>
          </Show>
        </box>
      ),
    })

    return async () => {
      unsubscribe.forEach(stop => stop())
      clearInterval(ticker)
      clearInterval(lockWatch)
      await handsFree.stop()
      releaseLock()
      chimePlayer.dispose()
      languageSpeaker.dispose()
      for (const engine of engines.values()) void engine.then(e => e.recognizer.dispose?.()).catch(() => {})
      neural?.speaker.dispose()
      await session.cancel()
    }
  },
})
