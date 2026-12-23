# OpenCode Dictation

[![npm](https://img.shields.io/npm/v/opencode-dictation)](https://www.npmjs.com/package/opencode-dictation)

Talk to [OpenCode](https://opencode.ai) instead of typing. A microphone sits in the prompt bar of the OpenCode CLI: click it and speak. Your words show up in the prompt as you talk, in grey, and become real text each time you pause. Click it again to stop, or press Enter to stop and send.

Speech is turned into text on your own computer with [Whisper](https://github.com/openai/whisper), through [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx). It runs on the CPU, works offline, and no audio leaves your machine. There's nothing to compile and no Python: the audio and speech packages ship prebuilt for Windows, macOS and Linux. So far it has been tested on Windows 11; reports from macOS and Linux are welcome.

```
┃  Hello there. Please refactor the login function. Then add unit tests
┃  for the error cases.
┃
┃  Build · Claude Sonnet 5.5 Anthropic
╹▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀
…/my-project  ● listening ▅▇▆  shift+tab agents  ctrl+p commands
```

## Install

Needs OpenCode 2. **Works in the OpenCode CLI (the terminal) only.** The OpenCode desktop app doesn't load terminal plugins, so it won't start there.

```bash
opencode plugin add opencode-dictation
```

That installs it [from npm](https://www.npmjs.com/package/opencode-dictation). To get the latest code from GitHub instead: `opencode plugin add github:Smartulf123/opencode-dictation`.

Restart OpenCode. The first time you dictate, the speech model (about 155 MB) is downloaded once into `~/.cache/opencode-dictation`.

## Use

| To | Do |
|---|---|
| Start dictating | Click **🎙** in the prompt bar, press **alt+v**, or type **`/dictate`** |
| Stop (keep the text to edit) | Click the red **●**, or press **alt+v** again |
| Stop and send | Press **Enter** (the last words are written first) |
| Throw the recording away | Press **Esc** |
| Pick a microphone | `/dictate-mic` |
| Pick a speech model | `/dictate-model` |
| Turn hands-free on or off | `/handsfree` |
| Pick the voice for replies (Kokoro or the system voice) | `/dictate-voice` |
| Pop-ups when OpenCode is done, on or off | `/dictate-popups` |

While you dictate, the prompt bar shows a red dot and "listening", with level bars while you speak. The words you're saying appear in the prompt as a grey draft that updates as you go; when you pause for about half a second the draft is replaced by the final text (a "…" shows for the moment that takes). Everything goes in at the cursor, so you can mix typing and speaking. A phrase that starts a new sentence gets a capital letter, and Whisper's noise tags such as `[BLANK_AUDIO]` are dropped. The "enter send, esc cancel" hint shows during your first three dictations, then the bar stays short.

## Hands-free

The first time you open OpenCode after installing, it asks once whether to turn hands-free on. Your answer is remembered: once on, it is on in every session until you type `/handsfree` to turn it off (and `/handsfree` turns it back on). The prompt bar then shows `🎙 say “Hey OpenCode”`.

1. Say **"Hey OpenCode"**. Dictation starts, with no click.
2. Say your prompt. It appears as you talk, like normal dictation.
3. Stop talking for 3 seconds, or end with **"send it"**, and the prompt is sent. Say **"cancel that"** to throw it away.
4. When OpenCode finishes, it reads the reply out. It also tells you when it stops with an error or needs your permission. Press **Esc** to stop it talking.
5. **Then it's your turn:** a short chime plays and it listens for about 8 seconds, so you can answer without saying "Hey OpenCode" again. Say nothing and it goes back to waiting for the wake phrase; say **"that's all"** or **"stop"** to end the conversation.

While OpenCode is working it only listens for the wake phrase, so talking to someone else or a video playing doesn't end up in your prompt. It ignores what it hears while it is talking itself. With several OpenCode windows open, only the first listens; type `/handsfree` in another one to move it there. The wake phrase is spotted on your computer by a small keyword model (about 18 MB, downloaded the first time). Only sessions open in this terminal are read out.

Replies are read out whole, in **Kokoro**, a natural voice that runs on your computer through sherpa-onnx (Apache-2.0 model, about 365 MB, downloaded the first time). On a laptop CPU it makes speech faster than it is spoken, so it starts about three seconds after OpenCode finishes and reads on without pauses. Code blocks, tables and links are left out, and very long replies stop after about a minute with "the rest is in OpenCode". Kokoro's word list doesn't know every word (coding words, "-ed" and "-ing" forms, abbreviations like API), so the plugin adds those once, the first time the voice loads, and spells or splits anything still unknown instead of skipping it.

If Kokoro can't load, or you choose it with `/dictate-voice`, your computer's own voice reads instead: Windows voices, `say` on macOS, `spd-say` or `espeak-ng` on Linux.

## Languages

**Dictation is English by default.** Whisper is far more accurate in English than in other languages, and letting it guess the language turns short phrases in other languages (and background noise) into nonsense in a third language. Dictating in another language works, but expect more mistakes; see [Dictating in another language](#dictating-in-another-language).

| | English | Other languages |
|---|---|---|
| Dictation (your speech into text) | the default, best accuracy | set `language`; experimental, use the `small` model |
| Replies (what the model writes) | | whatever language you write in; up to the model |
| Reading replies aloud | Kokoro | a natural voice of its own for Norwegian, Swedish, Danish, German, Spanish, French, Italian, Portuguese, Dutch, Finnish and Polish; otherwise your computer's voice for it, or only the pop-up |
| "Hey OpenCode" and voice commands ("send it", "cancel that") | yes | English words only |

### Dictating in another language

Three steps. They're written so you can also paste them to your AI coding agent and ask it to do them.

1. **Set the language** in `~/.config/opencode/cli.json` (on Windows `%USERPROFILE%\.config\opencode\cli.json`; create the file if it isn't there). Plugin options go in this file, **not** in `opencode.json`. Add an entry with options to its `plugins` list, with `"*"` first so your other plugins keep loading:

   ```json
   {
     "plugins": ["*", { "package": "opencode-dictation", "options": { "language": "no" } }]
   }
   ```

   If `cli.json` already has a `plugins` list, add the entry to it and keep what is there. Leave `opencode.json` as it is: the plugin still loads only once.

   Use the language's two-letter code: `no` Norwegian, `sv` Swedish, `da` Danish, `de` German, `es` Spanish, `fr` French, `it` Italian, `pt` Portuguese, `nl` Dutch, `fi` Finnish, `pl` Polish, `ja` Japanese, and so on (any language [Whisper supports](https://github.com/openai/whisper#available-models-and-languages)). `"auto"` lets Whisper guess the language for each phrase, which is unreliable for short ones.

2. **Switch to the small model:** restart OpenCode, type `/dictate-model` and pick `small` (about 360 MB, downloaded once). It is much better than `base` outside English; in our tests `base` got short Norwegian phrases badly wrong and `small` got them nearly word for word. Each phrase takes about 1.5 s instead of under one.

3. **Restart OpenCode** and dictate. If a word keeps coming out wrong, type it instead; Whisper won't learn it.

Reading replies aloud needs no setup: each reply is read in its own language. Voices for the languages above are downloaded the first time a reply in that language comes (about 20 MB each, plus a 9 MB helper once). For any other language your computer's own voice for it is used if one is installed (Windows: Settings > Time & language > Speech); otherwise the reply is only shown in the pop-up, never read out wrongly. The reply's language is found from the reply itself, with your prompt as a hint for short replies. To keep the downloads away, set `"languageVoices": false`.

## Pop-ups

When OpenCode finishes, stops with an error, or needs your permission, a system pop-up says so, with the first sentence of the reply. You see it in the browser, in a game, wherever you are. It works whether hands-free is on or not; `/dictate-popups` turns it off and on. Windows shows a normal notification, macOS uses Notification Center, Linux uses `notify-send`. (OpenCode's own `attention.notifications` setting doesn't show pop-ups on Windows.) Only sessions open in this terminal are read out.

### Speech models

| Model | Download | Notes |
|---|---|---|
| `tiny` | about 100 MB | fastest, least accurate |
| `base` | about 155 MB | the default: a good balance on a laptop CPU |
| `small` | about 360 MB | most accurate, slower on a CPU |

All three understand about 100 languages, but are far more accurate in English; for other languages use `small` (see [Dictating in another language](#dictating-in-another-language)). On a laptop CPU a phrase with `base` takes about a quarter of a second.

## Options

Plugin options go in `~/.config/opencode/cli.json` (on Windows `%USERPROFILE%\.config\opencode\cli.json`; create it if it isn't there), **not** in `opencode.json`. Add an entry for the plugin with its options, after `"*"` so your other plugins keep loading:

```json
{
  "plugins": [
    "*",
    {
      "package": "opencode-dictation",
      "options": { "key": "ctrl+r", "language": "no", "sendOnEnter": false }
    }
  ]
}
```

Restart OpenCode after changing it. Settings you choose inside OpenCode (`/dictate-model`, `/dictate-voice`, `/dictate-mic`, `/handsfree`, `/dictate-popups`) are remembered on their own and need no options.

| Option | Default | What it does |
|---|---|---|
| `key` | `alt+v` | The shortcut that starts and stops dictation |
| `language` | `en` | The dictation language: a Whisper code (`no`, `de`, `es`, ...) or `auto` to guess each phrase. See [Dictating in another language](#dictating-in-another-language) |
| `model` | `base` | The first model to use; `/dictate-model` changes it later |
| `sendOnEnter` | `true` | With `false`, Enter only stops dictating and the prompt waits for a second Enter |
| `handsfree` | ask | `true` or `false` to skip the first-run question; otherwise your last `/handsfree` choice is remembered |
| `followUp` | `8` | Seconds it listens for an answer after reading a reply, without the wake phrase (0 turns it off) |
| `wakePhrase` | `Hey OpenCode` | The phrase that starts dictation (plain English words) |
| `pause` | `3` | Seconds of quiet that send a hands-free prompt |
| `threshold` | `0.25` | Wake word sensitivity, 0 to 1: lower hears it more easily, higher triggers by mistake less often |
| `speak` | `true` | With `false`, hands-free mode does not read replies out |
| `voice` | `kokoro` | `kokoro` or `system`; `/dictate-voice` changes it later |
| `rate` | `1` | Speed of the system voice, -10 to 10 |
| `popups` | `true` | With `false`, no pop-up when OpenCode is done |
| `languageVoices` | `true` | With `false`, replies in other languages use your computer's voice (or only the pop-up) instead of downloading a natural voice for them |

## Good to know

- **Microphone permission.** On macOS, allow your terminal app to use the microphone (System Settings, Privacy & Security, Microphone). On Windows, allow desktop apps to use the microphone (Settings, Privacy & security, Microphone).
- **Hold-to-talk** (hold a key while speaking, like Claude Code's hold-Space) isn't possible yet: terminals tell programs when a key is pressed but not when it's released, so OpenCode plugins only get key presses. Dictation is press to start, press to stop, which also means your hands are free while you talk.
- **The CLI only.** This plugin is for the OpenCode terminal app. The desktop app isn't supported yet.

## Models and licenses

The plugin itself is MIT. It downloads these models the first time they are needed, into `~/.cache/opencode-dictation` (none are bundled in the package):

| Model | Used for | Size | License |
|---|---|---|---|
| [Whisper](https://github.com/openai/whisper) tiny, base or small (int8, from [csukuangfj on Hugging Face](https://huggingface.co/csukuangfj)) | speech to text | 100–360 MB | MIT |
| [Silero VAD](https://github.com/snakers4/silero-vad) | finding the pauses | 1 MB | MIT |
| sherpa-onnx keyword spotter (zipformer, GigaSpeech, 3.3M) | the "Hey OpenCode" wake phrase | 18 MB | Apache-2.0 (model card) |
| [Kokoro](https://github.com/hexgrad/kokoro) v1.1 | reading replies aloud | 365 MB | Apache-2.0 |
| [Piper](https://github.com/rhasspy/piper) voices (int8, from the sherpa-onnx releases): no_NO talesyntese, sv_SE nst, da_DK talesyntese, de_DE thorsten, es_ES davefx, fr_FR siwis, it_IT paola, pt_BR faber, nl_NL ronnie, fi_FI harri, pl_PL darkman | reading replies in those languages, each only when needed | about 20 MB each | voice data CC0, except French: SIWIS French speech synthesis database, CC-BY 4.0 |
| [eSpeak NG](https://github.com/espeak-ng/espeak-ng) (the `espeak-ng` 1.0.2 package, compiled to WebAssembly) | turning text in those languages into speech sounds | 9 MB | **GPL-3.0-or-later**, used only by the separate voice pack helper |

All of them run through [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache-2.0), with prebuilt packages for Windows, macOS and Linux. Every download is checked against a pinned SHA-256 before it is used. The reply's language is found with [franc](https://github.com/wooorm/franc) (MIT).

**The voice pack helper** ([`voice-pack/`](voice-pack/)) is a small separate program under GPL-3.0-or-later, because eSpeak NG is GPL. The plugin never loads it or eSpeak NG: it starts the helper as its own process, with the same program OpenCode runs on, and talks to it over stdin and stdout. It is only used for replies in the languages above.

## How it works

`src/tui.tsx` puts the microphone into OpenCode's `prompt.footer.status` slot and registers the commands. Under `src/core/`:
- `audio.ts` reads the microphone through [PvRecorder](https://github.com/Picovoice/pvrecorder) in 512-sample frames at 16 kHz.
- `engine.ts` cuts the sound into phrases at each pause with Silero VAD and transcribes them with Whisper. Both run in sherpa-onnx's prebuilt native packages.
- `session.ts` keeps phrases in the order you said them, and re-transcribes the phrase you're still speaking every 0.6 seconds for the draft.
- `inline.ts` writes that draft into the prompt, greys it with an extmark, and swaps it for the final text. If you edit the draft by hand it becomes your text and is left alone.
- `models.ts` downloads models from Hugging Face, and the wake word model from the sherpa-onnx releases.
- `wake.ts` spots the wake phrase with sherpa-onnx keyword spotting; the phrase is turned into the model's word pieces in code, so any English phrase works without training.
- `handsfree.ts` shares one open microphone between the wake word and dictation, decides when a hands-free prompt is done, and queues what to say. `voices.ts` lists the voices and downloads them; `neural-speaker.ts` makes the reply piece by piece in a worker (`tts-worker.ts`) and plays each piece while the next is made; `spoken.ts` turns numbers and file names into words; `lexicon.ts` adds the words the voices don't know; `popup.ts` shows the system pop-ups; `speaker.ts` has the system voice and the WAV player; `summary.ts` turns the reply into a sentence or two.

## Develop

```bash
bun install
bun run typecheck
bun test                 # unit tests, plus a real transcription once the base model is downloaded
bun run e2e              # starts a real OpenCode in a pseudo-terminal and dictates a recorded clip
bun run e2e:handsfree    # the same for hands-free mode, in a separate OpenCode setup with a free model
bun run mic-check        # listens on your microphone for 8 seconds and prints what it heard
```

To run your copy in OpenCode, add the folder to `~/.config/opencode/cli.json`: `{ "plugins": ["*", "/path/to/opencode-dictation"] }`.

The end-to-end test (`scripts/e2e.ts`) drives OpenCode through a pseudo-terminal. It clicks the microphone with real mouse events, presses alt+v, Esc and Enter, and reads the prompt box off the screen. The `OPENCODE_DICTATION_WAV` environment variable makes the plugin "hear" a WAV file instead of the microphone. `bun run e2e -- --send` also tests Enter-to-send, which sends one short message to your configured model.

## License

MIT
