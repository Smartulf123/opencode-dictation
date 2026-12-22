// SPDX-License-Identifier: GPL-3.0-or-later
//
// opencode-dictation voice pack helper: turns text into speech sounds (IPA)
// with eSpeak NG, so the voices for languages other than English can read it.
//
// This file is a separate program, licensed GPL-3.0-or-later because it uses
// eSpeak NG (GPL-3.0-or-later). The opencode-dictation plugin (MIT) never
// loads it: it starts this program and talks to it over stdin and stdout.
// Copyright (C) 2026 the opencode-dictation authors. This program is free
// software: you can redistribute it and/or modify it under the terms of the
// GNU General Public License as published by the Free Software Foundation,
// either version 3 of the License, or (at your option) any later version. It
// is distributed WITHOUT ANY WARRANTY. See <https://www.gnu.org/licenses/>.
//
// Usage: phonemize.mjs <espeak-ng folder>
// Each input line is JSON {"id", "voice", "text"}; each output line is JSON
// {"id", "phones": [one string per clause]} or {"id", "error"}.
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const folder = process.argv[2]
if (!folder) {
  process.stderr.write('usage: phonemize.mjs <espeak-ng folder>\n')
  process.exit(2)
}
const { default: ESpeakNg } = await import(pathToFileURL(join(folder, 'dist', 'espeak-ng.js')).href)
const VOICE = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i

const reply = obj => process.stdout.write(JSON.stringify(obj) + '\n')

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue
  let id
  try {
    const job = JSON.parse(line)
    id = job.id
    if (!VOICE.test(job.voice)) throw new Error(`not a voice name: ${job.voice}`)
    const text = String(job.text).replace(/\s+/g, ' ').trim()
    if (!text) {
      reply({ id, phones: [] })
      continue
    }
    // eSpeak runs as a little command line program; its output goes to a file in its own memory.
    // Never print to stdout from here: it carries the answers.
    // The text goes in through a file in eSpeak's own memory, never on its
    // command line, so a reply starting with "-" can't be read as an option;
    // and eSpeak gets no stdin, so it can never read the request pipe.
    const es = await ESpeakNg({
      arguments: ['--phonout', 'out', '-q', '--ipa', '-v', job.voice, '-f', 'in.txt'],
      preRun: [mod => mod.FS.writeFile('in.txt', text)],
      stdin: () => null,
      print: () => {},
      printErr: () => {},
    })
    const phones = es.FS.readFile('out', { encoding: 'utf8' }).split('\n').map(l => l.trim()).filter(Boolean)
    reply({ id, phones })
  } catch (error) {
    reply({ id, error: error instanceof Error ? error.message : String(error) })
  }
}
