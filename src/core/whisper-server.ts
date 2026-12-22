// Runs Whisper in its own process, started by whisper-process.ts. The native
// speech engine prints warnings straight to stderr (for example when a burst
// of noise makes Whisper babble up to its token limit); in OpenCode's own
// process they would be drawn over the TUI. Here stderr goes nowhere.
//
// Usage: whisper-server.ts <config JSON>
// Each input line is JSON {"id", "audio": base64 of 16 kHz float32 samples};
// each output line is JSON {"id", "text"} or {"id", "error"}. The first line
// out is {"ready": true}, once the model is loaded.
import { createInterface } from 'node:readline'

type Config = { encoder: string; decoder: string; tokens: string; language: string; threads: number; options: Record<string, string> }

const config = JSON.parse(process.argv[2] ?? '{}') as Config
const reply = (obj: object) => process.stdout.write(JSON.stringify(obj) + '\n')

const mod = (await import('sherpa-onnx-node')) as any
const sherpa = mod.default ?? mod
const recognizer = await sherpa.OfflineRecognizer.createAsync({
  featConfig: { sampleRate: 16000, featureDim: 80 },
  modelConfig: {
    whisper: { encoder: config.encoder, decoder: config.decoder, language: config.language, task: 'transcribe' },
    tokens: config.tokens,
    numThreads: config.threads,
    provider: 'cpu',
    debug: 0,
  },
})
reply({ ready: true })

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue
  let id: unknown
  try {
    const job = JSON.parse(line) as { id: number; audio: string }
    id = job.id
    const bytes = Buffer.from(job.audio, 'base64')
    const samples = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
    const stream = recognizer.createStream()
    for (const [key, value] of Object.entries(config.options)) stream.setOption?.(key, value)
    stream.acceptWaveform({ sampleRate: 16000, samples: Float32Array.from(samples) })
    await recognizer.decodeAsync(stream)
    reply({ id, text: recognizer.getResult(stream).text })
  } catch (error) {
    reply({ id, error: error instanceof Error ? error.message : String(error) })
  }
}
