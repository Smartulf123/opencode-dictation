// Turning the agent's reply into a sentence or two worth hearing.

/** Markdown, code and long paths are noise when read aloud. */
export function toSpeech(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/^\s*\|.*$/gm, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'a link')
    .replace(/(?:[\w.-]+[\\/])+([\w-]+\.\w+)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+(.*)$/gm, '$1.')
    .replace(/^\s*(?:[-*+]|\d+\.)\s+(.*?)[.:]?\s*$/gm, '$1.')
    .replace(/[*_`~>]+/g, '')
    .replace(/:\s*(?=\n|$)/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * What to say when a reply is done: its first sentence, plus the next one
 * when the first is very short ("Done."), at most `limit` characters. Kept
 * short because the natural voices take time to make each second of speech.
 */
export function summarize(markdown: string, limit = 160): string {
  const sentences = (toSpeech(markdown).match(/.+?(?:[.!?](?=\s|$)|$)/g) ?? [])
    .map(s => s.trim())
    .filter(s => /\w/.test(s))
  if (!sentences.length) return ''
  let out = sentences[0]!
  if (out.length < 40 && sentences[1] && `${out} ${sentences[1]}`.length <= limit) {
    out = `${out} ${sentences[1]}`
  }
  if (out.length > limit) {
    out = out.slice(0, limit).replace(/[\s,;:]+\S*$/, '') + '.'
  }
  return out
}

/**
 * The whole reply as something to listen to: no code, tables or markdown.
 * Very long replies stop at a sentence near `limit` characters, with a note.
 */
export function speechText(markdown: string, limit = 1500, language = 'en'): string {
  const text = toSpeech(markdown)
  if (text.length <= limit) return text
  const cut = text.slice(0, limit)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '))
  const kept = end > 200 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '.')
  // The note is in English, so only English replies get it.
  return language === 'en' ? `${kept} The rest is in OpenCode.` : kept
}
