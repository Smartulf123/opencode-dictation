// The speech engine's native warnings must never be drawn over OpenCode:
// `bun scripts/e2e-warnings.ts`. A tiny token limit (test only) makes Whisper
// print its "token limit" warning on every phrase. With Whisper in its own
// process (the plugin's normal setup) the screen stays clean; the same run with
// Whisper inside OpenCode shows the warning, proving the check can see it.
import { join } from 'node:path'
import { launch } from './drive'

const root = join(import.meta.dir, '..')
const clip = join(root, 'test', 'fixtures', 'two-phrases.wav')
let failures = 0

async function run(inProcess: boolean): Promise<{ typed: boolean; warned: boolean }> {
  const d = await launch(join(root, 'playground'), {
    OPENCODE_DICTATION_WAV: clip,
    OPENCODE_DICTATION_NO_AUTOSTART: '1',
    OPENCODE_DICTATION_TEST_TOKENS: '1',
    ...(inProcess ? { OPENCODE_DICTATION_IN_PROCESS: '1' } : {}),
  })
  try {
    await d.waitFor(/Ask anything|What's new/, 30000)
    await Bun.sleep(1500)
    if (d.text().includes("What's new")) {
      d.write('\x1b')
      await d.waitForGone("What's new")
    }
    await d.click('🎙')
    await d.waitFor('●', 30000)
    // Two phrases, each cut short at the token limit: "Please", "then add".
    const end = Date.now() + 30000
    let warned = false
    while (Date.now() < end && !/then/i.test(d.text())) {
      warned ||= /token limit|sherpa-onnx|decoder\.cc/.test(d.text())
      await Bun.sleep(100)
    }
    await Bun.sleep(1500)
    warned ||= /token limit|sherpa-onnx|decoder\.cc/.test(d.text())
    return { typed: /please/i.test(d.text()), warned }
  } finally {
    await d.close()
  }
}

const control = await run(true)
console.log(`${control.warned ? 'PASS' : 'FAIL'}  control: with Whisper inside OpenCode the warning shows on screen`)
if (!control.warned) failures++
const real = await run(false)
console.log(`${real.typed ? 'PASS' : 'FAIL'}  dictation still types the words`)
console.log(`${!real.warned ? 'PASS' : 'FAIL'}  with Whisper in its own process, no warning reaches the screen`)
if (!real.typed || real.warned) failures++
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
