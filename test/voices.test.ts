import { describe, expect, test } from 'bun:test'
import { playCommands, wavBytes } from '../src/core/speaker'
import { forVoice, numberToWords, sentences } from '../src/core/spoken'
import { VOICES, isVoiceName, voiceModel } from '../src/core/voices'

describe('words a voice can say', () => {
  test('numbers become words', () => {
    expect(numberToWords(0)).toBe('zero')
    expect(numberToWords(12)).toBe('twelve')
    expect(numberToWords(42)).toBe('forty-two')
    expect(numberToWords(105)).toBe('one hundred five')
    expect(numberToWords(1500)).toBe('one thousand five hundred')
    expect(numberToWords(2_000_003)).toBe('two million three')
  })
  test('file names, percents, versions and camelCase', () => {
    expect(forVoice('Fixed login.ts and all 12 tests pass.')).toBe('Fixed login dot T S and all twelve tests pass.')
    expect(forVoice('Coverage is 85%.')).toBe('Coverage is eighty-five percent.')
    expect(forVoice('Bumped to 2.5')).toBe('Bumped to two point five')
    expect(forVoice('Renamed getUserName')).toBe('Renamed get User Name')
  })
  test('text splits into sentences', () => {
    expect(sentences('Done. All tests pass! Want a PR?')).toEqual(['Done.', 'All tests pass!', 'Want a PR?'])
    expect(sentences('no full stop')).toEqual(['no full stop'])
  })
})

describe('playing sound', () => {
  test('writes a valid 16-bit mono WAV', () => {
    const wav = wavBytes(new Float32Array([0, 1, -1, 0.5]), 24000)
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF')
    expect(wav.readUInt32LE(24)).toBe(24000)
    expect(wav.readUInt16LE(34)).toBe(16)
    expect(wav.readInt16LE(46)).toBe(32767)
    expect(wav.readInt16LE(48)).toBe(-32767)
  })
  test('macOS and Linux players get the file as an argument, no shell', () => {
    expect(playCommands('darwin', 'x.wav')).toEqual([['afplay', ['x.wav']]])
    expect(playCommands('linux', 'x.wav').map(c => c[0])).toEqual(['paplay', 'aplay'])
  })
})

describe('voices', () => {
  test('Kokoro voice 1, with the system voice as the other choice', () => {
    expect(VOICES.map(v => v.name)).toEqual(['kokoro', 'system'])
    expect(voiceModel('kokoro', '/c').speaker).toBe(0)
    expect(voiceModel('kokoro', '/c').model.replace(/\\/g, '/')).toBe('/c/models/kokoro-multi-lang-v1_1/model.onnx')
    expect(isVoiceName('kitten')).toBe(false)
    expect(isVoiceName('robot')).toBe(false)
  })
})

import { popupCommands, popupInput } from '../src/core/popup'

describe('pop-ups', () => {
  test('the reply text never goes on a command line', () => {
    const evil = 'done"; rm -rf ~; echo "'
    for (const platform of ['win32', 'darwin', 'linux']) {
      for (const [, args] of popupCommands(platform)) {
        expect(args.join(' ')).not.toContain('rm -rf')
      }
      expect(popupInput(platform, 'OpenCode is done', evil)).toContain('rm -rf')
    }
  })
  test('Windows and macOS get JSON; Linux gets two NUL-separated lines', () => {
    expect(JSON.parse(popupInput('win32', 'T', 'M'))).toEqual({ title: 'T', message: 'M' })
    expect(popupInput('linux', 'T', 'M')).toBe('T\0M')
  })
})

import { speechPieces } from '../src/core/spoken'

describe('speech pieces', () => {
  test('a short first sentence joins the next, so speaking starts soon and smoothly', () => {
    const pieces = speechPieces('Done! I updated the config and fixed the login bug. All tests pass.')
    expect(pieces[0]).toBe('Done! I updated the config and fixed the login bug.')
  })
  test('no piece is much longer than the one before it', () => {
    const text = 'One. ' + 'This sentence is about as long as a normal sentence in a reply. '.repeat(8)
    const pieces = speechPieces(text)
    for (let i = 1; i < pieces.length; i++) {
      expect(pieces[i]!.length).toBeLessThanOrEqual(Math.max(pieces[i - 1]!.length * 1.25, 120))
    }
    expect(pieces.join(' ').replace(/\s+/g, ' ')).toBe(text.trim().replace(/\s+/g, ' '))
  })
  test('a very long sentence is split at commas', () => {
    const long = 'First part of a long sentence, ' + 'then another clause that keeps going, '.repeat(5) + 'and the end.'
    expect(speechPieces(long).length).toBeGreaterThan(1)
  })
})

import { powershell } from '../src/core/speaker'

describe('starting programs safely', () => {
  test('PowerShell is run by its full path, not looked up on PATH', () => {
    expect(powershell({ SystemRoot: 'C:\\Windows' }).replace(/\\/g, '/')).toBe('C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe')
    expect(popupCommands('win32')[0]![0]).toContain('WindowsPowerShell')
  })
})
