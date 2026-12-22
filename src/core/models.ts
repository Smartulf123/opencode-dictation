// Speech models: which ones exist, where they live on disk, and how to fetch
// them. Models are downloaded once, on first use, into a cache folder that is
// shared by every OpenCode project on the machine.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export type ModelName = 'tiny' | 'base' | 'small'

export type ModelFiles = { encoder: string; decoder: string; tokens: string; vad: string }

const HF = 'https://huggingface.co/csukuangfj'
const VAD_URL = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx'

/**
 * The SHA-256 of every file the plugin downloads, from the GitHub release
 * and Hugging Face listings (or hashed from the published file where those
 * show none). A download that doesn't match is thrown away, never used.
 */
export const DIGESTS: Record<string, string> = {
  'tiny-encoder.int8.onnx': 'd24fb083ae3b1041fc24e97971d60e280c9342201fbb67b0ab428a8b4a51a434',
  'tiny-decoder.int8.onnx': 'd2fece8dd42771f1df975c6c0445770d0c292bf7547c2cae04a6c0cc57540925',
  'base-encoder.int8.onnx': '0b8fb1304b6109976038efff5ace81720e00386f3ff6b54ee8c75291ca0a1e11',
  'base-decoder.int8.onnx': '9759d217388a01b3a4c7c15533201067b48ae819c4daafc8624e64b9409dc02d',
  'small-encoder.int8.onnx': '4cbe7b22fa9026b843b60a68640c747de05bafb1a11b57edc0e66c232d9f33a9',
  'small-decoder.int8.onnx': 'acad50b5c782696e91b55914cc5ab4f756f1532f76e22aa6fc615f39fb69a8ee',
  'tiny-tokens.txt': 'b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126',
  'base-tokens.txt': 'b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126',
  'small-tokens.txt': 'b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126',
  'silero_vad.onnx': '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6',
  'sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2': 'f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a',
  'kokoro-multi-lang-v1_1.tar.bz2': 'b78e1ac42b852e839cceaafbe88f66806bf5860992d1d7b9a3f2ad1198427aed',
  // The voices for replies in other languages, and the helper that turns their text into speech sounds.
  'vits-piper-no_NO-talesyntese-medium-int8.tar.bz2': 'de0fc89178fabf0636554af8ae131b4dfe034866458bb7daa7026ee0d0d8d2f7',
  'vits-piper-sv_SE-nst-medium-int8.tar.bz2': 'ac568458aac847d44b7945ba06f9b352122ae718b50b43af924a7ded8be1a933',
  'vits-piper-da_DK-talesyntese-medium-int8.tar.bz2': '83c5b433e97c86109d659d7adcfc865bdf5bc570baa1e1ce8357f4fbf7346a7e',
  'vits-piper-de_DE-thorsten-medium-int8.tar.bz2': '07e240b7b9c1fc9211d5a69512f8cbe11b3286c2ed79c15c076ac6ed427fdf13',
  'vits-piper-es_ES-davefx-medium-int8.tar.bz2': '8bb8ac1cefb727caec9bd9c6c3185c673c8b42c53bd29bb25d5a7715dac37125',
  'vits-piper-fr_FR-siwis-medium-int8.tar.bz2': '3909cff9b3cfd4820c66aa13bf554315c82e34899c161f0b446ece372bc4b5ec',
  'vits-piper-it_IT-paola-medium-int8.tar.bz2': '2b975ed305391c056944a4dde67ee754dd824099503a860295bb4c1d724662d8',
  'vits-piper-pt_BR-faber-medium-int8.tar.bz2': 'dbc8b1d7d729fd417ea78a350ed35696c928770ac93513d3f507bd4e88eee3fd',
  'vits-piper-nl_NL-ronnie-medium-int8.tar.bz2': 'eb16022c9c8ee48b75dc833e8a8b04e08730929ea68cde9b67e2dc712f988978',
  'vits-piper-fi_FI-harri-medium-int8.tar.bz2': 'b69b4c4465787dd4b9778d16b812ed7577a4051551cd87b88e0762309499c3c5',
  'vits-piper-pl_PL-darkman-medium-int8.tar.bz2': '0ec47b7d591e48913da887ea7e81287f4ef621d9c5aa1848700d2d736ed3f99c',
  'espeak-ng-1.0.2.tgz': '01ba93df87f0e8deefd01803a64f299a42b8ded400a5b6673b1ae226b90abc05',
}

/** No model file is anywhere near this big; a bigger answer is refused. */
const MAX_DOWNLOAD = 600 * 1024 * 1024

/**
 * Downloads one URL to `dest` through a `.part` file, hashing it on the way.
 * The file is kept only when its SHA-256 matches `sha256`.
 */
export async function download(
  url: string,
  dest: string,
  sha256: string | undefined,
  fetchImpl: typeof fetch = fetch,
  onChunk: (bytes: number) => void = () => {},
): Promise<void> {
  if (!sha256) {
    throw new Error(`No known checksum for ${url}; refusing to download it`)
  }
  mkdirSync(join(dest, '..'), { recursive: true })
  const res = await fetchImpl(url)
  if (!res.ok || !res.body) {
    throw new Error(`Could not download ${url} (HTTP ${res.status})`)
  }
  const hash = createHash('sha256')
  let size = 0
  const check = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, ctrl) {
      size += chunk.byteLength
      if (size > MAX_DOWNLOAD) {
        ctrl.error(new Error(`${url} is larger than any model should be`))
        return
      }
      hash.update(chunk)
      onChunk(chunk.byteLength)
      ctrl.enqueue(chunk)
    },
  })
  const part = `${dest}.part`
  try {
    await pipeline(Readable.fromWeb(res.body.pipeThrough(check) as never), createWriteStream(part))
    const got = hash.digest('hex')
    if (got !== sha256) {
      throw new Error(`${url} did not match its expected checksum; it was not used`)
    }
    renameSync(part, dest)
  } catch (error) {
    rmSync(part, { force: true })
    throw error
  }
}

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
  digests: Record<string, string> = DIGESTS,
): Promise<ModelFiles> {
  const missing = downloadsFor(model, root).filter(d => !isPresent(d.path))
  if (missing.length === 0) {
    return modelFiles(model, root)
  }
  const total = MODEL_SIZE_MB[model] * 1024 * 1024
  let done = 0
  for (const { url, path } of missing) {
    await download(url, path, digests[url.split('/').pop()!], fetchImpl, bytes => {
      done += bytes
      onProgress(Math.min(done, total), total)
    })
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
export async function fetchArchive(
  url: string,
  name: string,
  root = cacheDir(),
  fetchImpl: typeof fetch = fetch,
  digests: Record<string, string> | undefined = DIGESTS,
  /** The folder inside the archive, when it isn't named `name`. */
  inside = name,
) {
  const models = join(root, 'models')
  const work = join(models, `${name}.download`)
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })
  try {
    await download(url, join(work, 'archive'), (digests ?? DIGESTS)[url.split('/').pop()!], fetchImpl)
    // Windows ships bsdtar; an older GNU tar earlier on PATH may not read bz2.
    const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
    const done = spawnSync(tar, ['-xf', 'archive'], { cwd: work, windowsHide: true })
    if (done.status !== 0) {
      throw new Error(`Could not unpack ${name}: ${done.stderr?.toString().trim() || done.error?.message}`)
    }
    rmSync(join(models, name), { recursive: true, force: true })
    renameSync(join(work, inside), join(models, name))
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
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
