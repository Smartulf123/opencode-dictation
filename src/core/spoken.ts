// Getting text ready for a voice that reads words from a word list: numbers
// and file names become words, and long text becomes sentences.

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

/** 42 -> "forty-two", 1500 -> "one thousand five hundred". Up to the billions. */
export function numberToWords(n: number): string {
  if (!Number.isFinite(n)) return String(n)
  if (n < 0) return `minus ${numberToWords(-n)}`
  n = Math.floor(n)
  if (n < 20) return ONES[n]!
  if (n < 100) return TENS[Math.floor(n / 10)]! + (n % 10 ? `-${ONES[n % 10]}` : '')
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${numberToWords(n % 100)}` : ''}`
  for (const [size, word] of [[1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']] as const) {
    if (n >= size) {
      const rest = n % size
      return `${numberToWords(Math.floor(n / size))} ${word}${rest ? ` ${numberToWords(rest)}` : ''}`
    }
  }
  return String(n)
}

/** Words the voice can say: no digits, symbols or file extensions it would skip. */
export function forVoice(text: string): string {
  return (
    text
      // login.ts -> login dot T S; a version like 2.3.0 is handled by the numbers below.
      .replace(/\b([A-Za-z][\w-]*)\.([a-z]{1,4})\b/g, (_, name: string, ext: string) => `${name} dot ${ext.toUpperCase().split('').join(' ')}`)
      .replace(/(\d+)%/g, '$1 percent')
      .replace(/\$(\d+)/g, '$1 dollars')
      .replace(/(\d+)\.(\d+)/g, (_, a: string, b: string) => `${numberToWords(Number(a))} point ${b.split('').map(d => ONES[Number(d)]).join(' ')}`)
      .replace(/\d+/g, d => numberToWords(Number(d)))
      // camelCase and snake_case read as words.
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/_/g, ' ')
      .replace(/&/g, ' and ')
      .replace(/[#*`~<>{}[\]|\\^]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

/** Splits text into sentences, so the first can play while the next is made. */
export function sentences(text: string): string[] {
  return (text.match(/[^.!?]+(?:[.!?]+|$)/g) ?? []).map(s => s.trim()).filter(s => /\w/.test(s))
}

/**
 * Groups sentences into pieces to make and play one after another, so each
 * piece is ready before the one playing ends. The voice makes speech a bit
 * faster than it is spoken, so a piece may be up to `grow` times as long as
 * the one before it. The first piece is kept short so speaking starts soon;
 * a very long sentence is split at its commas.
 */
export function speechPieces(text: string, grow = 1.25, firstMin = 40): string[] {
  const clauses = sentences(text).flatMap(sentence =>
    sentence.length <= 120 ? [sentence] : (sentence.match(/[^,;–—]+(?:[,;–—]+|$)/g) ?? [sentence]).map(c => c.trim()).filter(Boolean),
  )
  const pieces: string[] = []
  let i = 0
  let first = clauses[i++] ?? ''
  while (first.length < firstMin && i < clauses.length) first += ` ${clauses[i++]}`
  if (first) pieces.push(first)
  while (i < clauses.length) {
    let piece = clauses[i++]!
    const room = pieces.at(-1)!.length * grow
    while (i < clauses.length && `${piece} ${clauses[i]}`.length <= room) piece += ` ${clauses[i++]}`
    pieces.push(piece)
  }
  return pieces
}
