// End-to-end test of hands-free mode in a real OpenCode: `bun scripts/e2e-handsfree.ts`.
// A recorded clip stands in for the microphone: a pause, "Hey open code", a
// pause, then a one-sentence prompt. The prompt is sent to your configured
// model (one short message), and what would be read aloud is written to a log.
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { cacheDir } from '../src/core/models'
import { join } from 'node:path'
import { launch, type Driver } from './drive'

const root = join(import.meta.dir, '..')
const work = join(root, 'playground', 'e2e-handsfree')
const spoken = join(work, '..', 'e2e-spoken.txt')
const popups = join(work, '..', 'e2e-popups.txt')
rmSync(work, { recursive: true, force: true })
rmSync(spoken, { force: true })
rmSync(popups, { force: true })
mkdirSync(work, { recursive: true })
// A fresh, separate OpenCode setup for this test: it uses OpenCode's free
// default model, so no API key of yours is needed, and none of your own
// settings, sessions or models are touched.
const home = join(root, 'playground', 'e2e-home')
rmSync(home, { recursive: true, force: true })
const config = join(home, 'config', 'opencode')
mkdirSync(config, { recursive: true })
writeFileSync(join(config, 'cli.json'), JSON.stringify({ plugins: ['*', root.replace(/\\/g, '/')] }, null, 2))
writeFileSync(join(config, 'service.json'), JSON.stringify({ port: 28977 }, null, 2))
// A free OpenCode model (change with E2E_MODEL); free models have a daily limit.
const testModel = process.env.E2E_MODEL ?? 'opencode/deepseek-v4.1-flash-free'
writeFileSync(join(config, 'opencode.json'), JSON.stringify({ $schema: 'https://opencode.ai/config.json', model: testModel }, null, 2))
// The plugin's own folder is separate too (its hands-free lock and settings),
// so an OpenCode you have open doesn't get in the way; the downloaded models
// are shared through a link, so nothing is downloaded again.
const dictationHome = join(home, 'dictation')
mkdirSync(dictationHome, { recursive: true })
mkdirSync(join(cacheDir(), 'models'), { recursive: true })
symlinkSync(join(cacheDir(), 'models'), join(dictationHome, 'models'), 'junction')
const isolated = {
  OPENCODE_DICTATION_HOME: dictationHome,
  XDG_CONFIG_HOME: join(home, 'config'),
  XDG_DATA_HOME: join(home, 'data'),
  XDG_CACHE_HOME: join(home, 'cache'),
  XDG_STATE_HOME: join(home, 'state'),
}
let failures = 0

function check(ok: boolean, what: string) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failures++
}

function promptText(d: Driver): string {
  const lines = d.screen()
  const model = lines.findIndex(l => /Build · /.test(l) && !/ms\s*$/.test(l))
  let start = model
  while (start > 0 && /^\s*┃/.test(lines[start - 1]!)) start--
  return lines
    .slice(start, model)
    .map(l => l.replace(/^\s*┃\s?/, '').trim())
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

async function until(what: string, ok: () => boolean, timeoutMs = 30000) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (ok()) return
    await Bun.sleep(100)
  }
  throw new Error(`Timed out waiting for ${what}`)
}

const quiet = join(root, 'test', 'fixtures', 'not-the-wake-word.wav')
let d = await launch(work, {
  ...isolated,
  OPENCODE_DICTATION_WAV: join(root, 'test', 'fixtures', 'wake-then-prompt.wav'),
  OPENCODE_DICTATION_SPEAK_LOG: spoken,
  OPENCODE_DICTATION_POPUP_LOG: popups,
})
try {
  // The first time, it asks once whether to turn hands-free on.
  await d.waitFor(/Talk to OpenCode|What's new/, 30000)
  if (d.text().includes("What's new")) {
    d.write('\x1b')
    await d.waitFor('Talk to OpenCode', 15000)
  }
  check(true, 'a new user is asked once whether to turn hands-free on')
  await Bun.sleep(500)
  const dialog = d.text()
  check(/Turn on/i.test(dialog) && /Not now/i.test(dialog), 'the question shows both buttons')
  d.write('\r')
  await d.waitFor('say “Hey OpenCode”', 30000)
  check(true, 'saying yes turns it on, with no /handsfree: the bar says "Hey OpenCode"')

  await d.waitFor('●', 20000)
  check(true, 'hearing "hey open code" starts dictating with no click')

  let seen = ''
  await until('the dictated prompt', () => {
    const now = promptText(d)
    if (/one short sentence/i.test(now)) seen = now
    return /hello/i.test(now) || (seen !== '' && !/one short sentence/i.test(now))
  })
  if (/hello/i.test(promptText(d))) seen = promptText(d)
  console.log(`      prompt: "${seen}"`)
  check(/reply with one short sentence that says\W+hello/i.test(seen), 'the spoken prompt is typed into the prompt box')
  check(!/hey open code/i.test(seen), 'the wake word itself is not typed')

  await until('the prompt to be sent', () => /Reply with one short sentence/i.test(d.text()) && !/one short sentence/i.test(promptText(d)), 20000)
  check(true, 'a few seconds of quiet sends the prompt by itself')

  await until('the reply to be read out', () => {
    try {
      return readFileSync(spoken, 'utf8').trim().length > 0
    } catch {
      return false
    }
  }, 120000)
  await Bun.sleep(300)
  const said = readFileSync(spoken, 'utf8').trim()
  console.log(`      read aloud: "${said.split('\n')[0]}"`)
  check(/hello/i.test(said.split('\n')[0] ?? ''), 'the reply is read out')
  await until('the voice to make the audio', () => /\[audio \d/.test(readFileSync(spoken, 'utf8')), 60000).catch(() => {})
  check(/\[audio \d/.test(readFileSync(spoken, 'utf8')), 'the Kokoro voice made the audio inside OpenCode')
  let popup = ''
  try {
    popup = readFileSync(popups, 'utf8').trim()
  } catch {}
  console.log(`      pop-up: "${popup}"`)
  check(/^OpenCode is done \| .*hello/i.test(popup), 'a pop-up says OpenCode is done, with the reply')

  // Right after the reply, it listens for an answer without the wake word...
  await d.waitFor('●', 15000)
  check(true, 'after the reply it listens for a follow-up, no wake word needed')
  // ...and with nobody talking, it goes back to waiting for the wake word.
  await d.waitFor('say “Hey OpenCode”', 25000)
  check(true, 'with no follow-up, it goes back to waiting for "Hey OpenCode"')
  check(!/OOV|sherpa-onnx|TokenizeFrom/.test(d.text()), 'no voice warnings are printed over OpenCode')

  // A new OpenCode remembers it: on again, no question, no /handsfree.
  await d.close()
  const spokenNo = join(work, '..', 'e2e-spoken-no.txt')
  rmSync(spokenNo, { force: true })
  d = await launch(work, { ...isolated, OPENCODE_DICTATION_WAV: quiet, OPENCODE_DICTATION_SPEAK_LOG: spokenNo })
  await d.waitFor(/Ask anything|What's new/, 30000)
  await Bun.sleep(1500)
  if (d.text().includes("What's new")) {
    d.write('\x1b')
    await d.waitForGone("What's new")
  }
  await d.waitFor('say “Hey OpenCode”', 30000)
  check(!d.text().includes('Talk to OpenCode'), 'the next session has it on by itself, without asking again')

  // A reply in Norwegian is read by the Norwegian voice (downloaded the first
  // time), through the voice pack helper running next to OpenCode.
  d.write('Svar på norsk med én kort setning: hva er hovedstaden i Norge?')
  await Bun.sleep(400)
  d.write('\r')
  const readNo = () => {
    try {
      return readFileSync(spokenNo, 'utf8')
    } catch {
      return ''
    }
  }
  await until('the Norwegian reply to be read', () => /\[audio \d/.test(readNo()), 180000).catch(() => {})
  console.log(`      read aloud: "${readNo().trim().split('\n').join(' / ')}"`)
  check(/^\[voice:no\] .*Oslo/im.test(readNo()), 'a Norwegian reply goes to the Norwegian voice')
  check(/\[audio \d/.test(readNo()), 'the Norwegian voice made the audio inside OpenCode')
  check(!/Could not use the Norwegian voice/.test(d.text()), 'no error about the Norwegian voice')
  await d.waitFor('say “Hey OpenCode”', 30000)
  // A second reply later in the conversation uses the same helper, still running.
  const before = (readNo().match(/\[audio \d/g) ?? []).length
  d.write('Og hva er hovedstaden i Sverige? Svar kort på norsk.')
  await Bun.sleep(400)
  d.write('\r')
  await until('the second Norwegian reply', () => (readNo().match(/\[voice:no\]/g) ?? []).length >= 2 && (readNo().match(/\[audio \d/g) ?? []).length > before + 1, 180000).catch(() => {})
  check(/Stockholm/.test(readNo()) && (readNo().match(/\[voice:no\]/g) ?? []).length >= 2, 'a second Norwegian reply is read too')
  await d.waitFor('say “Hey OpenCode”', 30000)

  d.write('/handsfree')
  await Bun.sleep(600)
  d.write('\r')
  await d.waitForGone('say “Hey OpenCode”', 10000)
  check(true, '/handsfree turns it off')

  // ...and off is remembered too.
  await d.close()
  d = await launch(work, { ...isolated, OPENCODE_DICTATION_WAV: quiet })
  await d.waitFor(/Ask anything|What's new/, 30000)
  await Bun.sleep(4000)
  check(!d.text().includes('say “Hey OpenCode”') && !d.text().includes('Talk to OpenCode'), 'off is remembered: the next session stays off, without asking')
} catch (error) {
  failures++
  console.log(`FAIL  ${error instanceof Error ? error.message : error}`)
  console.log(d.screen().filter(l => l.trim()).slice(-14).join('\n'))
} finally {
  await d.close()
  // Stop the test's own OpenCode service.
  Bun.spawnSync([process.env.OPENCODE_BIN ?? `${process.env.APPDATA}/npm/node_modules/@opencode/cli/bin/opencode.exe`, 'service', 'stop'], {
    env: { ...process.env, ...isolated },
  })
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
