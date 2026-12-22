// Speech models: which ones exist, where they live on disk, and how to fetch
// them. Models are downloaded once, on first use, into a cache folder that is
// shared by every OpenCode project on the machine.
import { spawnSync } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export type ModelName = 'tiny' | 'base' | 'small'

export type ModelFiles = { encoder: string; decoder: string; tokens: string; vad: string }

const HF = 'https://huggingface.co/csukuangfj'
const VAD_URL = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx'

/** Rough download size in MB, shown before the first download. */
export const MODEL_SIZE_MB: Record<ModelName, number> = { tiny: 100, base: 155, small: 360 }

export const MODEL_NAMES: readonly ModelName[] = ['tiny', 'base', 'small']

export function isModelName(value: unknown): value is ModelName {
  return typeof value === 'string' && (MODEL_NAMES as readonly string[]).includes(value)
}

/** The cache folder: $OPENCODE_DICTATION_HOME, else ~/.cache/opencode-dictation. */
export function cacheDir(env: Record<string, string | undefined> = process.env): string {
  return env.OPENCODE_DICTATION_HOME || join(homedir(), '.cache', 'opencode-dictation')
}

export function modelFiles(model: ModelName, root = cacheDir()): ModelFiles {
  const dir = join(root, 'models', `whisper-${model}`)
  return {
    encoder: join(dir, `${model}-encoder.int8.onnx`),
    decoder: join(dir, `${model}-decoder.int8.onnx`),
    tokens: join(dir, `${model}-tokens.txt`),
    vad: join(root, 'models', 'silero_vad.onnx'),
  }
}

/** Where each file comes from. */
export function downloadsFor(model: ModelName, root = cacheDir()): { url: string; path: string }[] {
  const files = modelFiles(model, root)
  const repo = `${HF}/sherpa-onnx-whisper-${model}/resolve/main`
  return [
    { url: `${repo}/${model}-encoder.int8.onnx`, path: files.encoder },
    { url: `${repo}/${model}-decoder.int8.onnx`, path: files.decoder },
    { url: `${repo}/${model}-tokens.txt`, path: files.tokens },
    { url: VAD_URL, path: files.vad },
  ]
}

function isPresent(path: string): boolean {
  return existsSync(path) && statSync(path).size > 0
}

export function isModelReady(model: ModelName, root = cacheDir()): boolean {
  return Object.values(modelFiles(model, root)).every(isPresent)
}

export type Progress = (done: number, total: number) => void

/**
 * Downloads whatever is missing for a model. Each file is written to a
 * `.part` file first and renamed when complete, so a cancelled download never
 * leaves a broken model behind.
 */
export async function ensureModel(
  model: ModelName,
  onProgress: Progress = () => {},
  root = cacheDir(),
  fetchImpl: typeof fetch = fetch,
): Promise<ModelFiles> {
  const missing = downloadsFor(model, root).filter(d => !isPresent(d.path))
  if (missing.length === 0) {
    return modelFiles(model, root)
  }
  const total = MODEL_SIZE_MB[model] * 1024 * 1024
  let done = 0
  for (const { url, path } of missing) {
    mkdirSync(join(path, '..'), { recursive: true })
    const res = await fetchImpl(url)
    if (!res.ok || !res.body) {
      throw new Error(`Could not download ${url} (HTTP ${res.status})`)
    }
    const part = `${path}.part`
    const counter = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctrl) {
        done += chunk.byteLength
        onProgress(Math.min(done, total), total)
        ctrl.enqueue(chunk)
      },
    })
    try {
      await pipeline(Readable.fromWeb(res.body.pipeThrough(counter) as never), createWriteStream(part))
      renameSync(part, path)
    } catch (error) {
      rmSync(part, { force: true })
      throw error
    }
  }
  onProgress(total, total)
  return modelFiles(model, root)
}

const WAKE_NAME = 'sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01'
const WAKE_URL = `https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/${WAKE_NAME}.tar.bz2`
export const WAKE_SIZE_MB = 18

export function wakeFiles(root = cacheDir()) {
  const dir = join(root, 'models', WAKE_NAME)
  const part = (kind: string) => join(dir, `${kind}-epoch-12-avg-2-chunk-16-left-64.int8.onnx`)
  return {
    encoder: part('encoder'),
    decoder: part('decoder'),
    joiner: part('joiner'),
    tokens: join(dir, 'tokens.txt'),
    bpe: join(dir, 'bpe.model'),
  }
}

export function isWakeReady(root = cacheDir()): boolean {
  return Object.values(wakeFiles(root)).every(isPresent)
}

/**
 * Downloads a .tar.bz2 from the sherpa-onnx releases and unpacks its one
 * folder into the models folder. The archive goes to a scratch folder first,
 * so a failed download never leaves half a model behind.
 */
export async function fetchArchive(url: string, name: string, root = cacheDir(), fetchImpl: typeof fetch = fetch) {
  const models = join(root, 'models')
  const work = join(models, `${name}.download`)
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })
  try {
    const res = await fetchImpl(url)
    if (!res.ok || !res.body) {
      throw new Error(`Could not download ${url} (HTTP ${res.status})`)
    }
    await pipeline(Readable.fromWeb(res.body as never), createWriteStream(join(work, 'archive.tar.bz2')))
    // Windows ships bsdtar; an older GNU tar earlier on PATH may not read bz2.
    const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
    const done = spawnSync(tar, ['-xjf', 'archive.tar.bz2'], { cwd: work, windowsHide: true })
    if (done.status !== 0) {
      throw new Error(`Could not unpack ${name}: ${done.stderr?.toString().trim() || done.error?.message}`)
    }
    rmSync(join(models, name), { recursive: true, force: true })
    renameSync(join(work, name), join(models, name))
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** Downloads one plain file into the models folder, unless it is there. */
export async function fetchFile(url: string, file: string, root = cacheDir(), fetchImpl: typeof fetch = fetch) {
  const path = join(root, 'models', file)
  if (isPresent(path)) {
    return path
  }
  mkdirSync(join(root, 'models'), { recursive: true })
  const res = await fetchImpl(url)
  if (!res.ok || !res.body) {
    throw new Error(`Could not download ${url} (HTTP ${res.status})`)
  }
  const part = `${path}.part`
  try {
    await pipeline(Readable.fromWeb(res.body as never), createWriteStream(part))
    renameSync(part, path)
  } catch (error) {
    rmSync(part, { force: true })
    throw error
  }
  return path
}

/** Downloads and unpacks the wake word model, once. */
export async function ensureWakeModel(root = cacheDir(), fetchImpl: typeof fetch = fetch) {
  if (!isWakeReady(root)) {
    await fetchArchive(WAKE_URL, WAKE_NAME, root, fetchImpl)
  }
  if (!isWakeReady(root)) {
    throw new Error('The downloaded wake word model is missing files')
  }
  return wakeFiles(root)
}
