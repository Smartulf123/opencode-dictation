// The voices for other languages, for real: the voice pack helper runs as
// its own process and the Norwegian voice makes audio. Skipped until that
// voice has been downloaded (the plugin does it on the first Norwegian reply).
import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LanguageSpeaker } from '../src/core/language-speaker'
import { espeakDir, isLanguageVoiceReady } from '../src/core/language-voices'
import { Phonemizer } from '../src/core/phonemizer'

test.skipIf(!isLanguageVoiceReady('no'))('the helper turns Norwegian text into speech sounds', async () => {
  const helper = new Phonemizer(() => espeakDir())
  try {
    const [phones] = await helper.phonemize('nb', 'Jeg har rettet feilen.')
    expect(phones).toContain('ɛ')
    // A voice name that could reach a command line is refused.
    const refused = await helper.phonemize('nb; rm -rf', 'hei').then(() => 'answered', (e: Error) => e.message)
    expect(refused).toContain('not a voice name')
    // Text that looks like eSpeak options is only read, never obeyed.
    const [tricky] = await helper.phonemize('nb', '--stdin -w hack.wav Hei.')
    expect(tricky).toContain('stdˈiːn')
    // ...and the helper keeps working after it.
    expect((await helper.phonemize('de', 'Hallo.'))[0]).toContain('h')
  } finally {
    helper.dispose()
  }
}, 30_000)

test.skipIf(!isLanguageVoiceReady('no'))('a Norwegian reply is read by the Norwegian voice', async () => {
  const log = join(mkdtempSync(join(tmpdir(), 'dictation-voice-')), 'spoken.txt')
  process.env.OPENCODE_DICTATION_SPEAK_LOG = log
  const speaker = new LanguageSpeaker()
  try {
    await speaker.speak('Hovedstaden i Norge er Oslo. Alle de tolv testene passerer.', 'no')
  } finally {
    speaker.dispose()
    delete process.env.OPENCODE_DICTATION_SPEAK_LOG
  }
  const said = readFileSync(log, 'utf8')
  expect(said).toContain('[voice:no] Hovedstaden i Norge er Oslo.')
  const seconds = [...said.matchAll(/\[audio (\d+\.\d)s\]/g)].reduce((sum, m) => sum + Number(m[1]), 0)
  expect(seconds).toBeGreaterThan(2)
}, 60_000)
