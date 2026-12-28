/** An error in words that hold no personal data, to store and to show on the desk. */

const MAX = 200;

/** Takes out whatever an error may quote: addresses, links, quoted values, tokens and long numbers. */
export function cleanErrorText(text: string): string {
  // Drizzle's message lists the query's parameters: names, addresses, words people typed.
  if (/^Failed query:/i.test(text)) return 'Database error';
  return (text.split('\n')[0] ?? '')
    .replace(/[^\s<>"'“”]+@[^\s<>"'“”]+/g, '[email]')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[link]')
    .replace(/"[^"]*("|$)|“[^”]*(”|$)|`[^`]*(`|$)/g, '[value]')
    // A property name in "reading 'x'" is code; any other quoted text may be someone's.
    .replace(/(^|[\s(:=,[])'[^']*('|$)/g, (all, before: string, _end, at: number, whole: string) => (/(reading|setting) $/.test(whole.slice(0, at + before.length)) ? all : `${before}[value]`))
    .replace(/[A-Za-z0-9_+/=-]{20,}/g, '[id]')
    .replace(/\+?\d[\d\s().-]{6,}\d/g, '[number]')
    .trim()
    .slice(0, MAX);
}

/** A database error keeps only its code and the constraint it broke. */
export function safeError(err: unknown): string {
  if (!(err instanceof Error)) return cleanErrorText(String(err)) || 'Unknown error';
  const wrapped = err.message.startsWith('Failed query:');
  const source = (wrapped ? err.cause : err) as { code?: unknown; constraint?: unknown; constraint_name?: unknown } | undefined;
  const code = typeof source?.code === 'string' && /^[0-9A-Z_]{5,40}$/.test(source.code) ? source.code : '';
  if (wrapped || /^[0-9][0-9A-Z]{4}$/.test(code)) {
    const rule = [source?.constraint, source?.constraint_name].find((x) => typeof x === 'string' && /^\w{1,63}$/.test(x));
    return ['Database error', code, rule ? `(${String(rule)})` : ''].filter(Boolean).join(' ');
  }
  return cleanErrorText(err.message) || err.name;
}

/** Where it happened: file and line only, for the private log. The stack's first lines repeat the message. */
export const stackFrames = (err: unknown): string => (err instanceof Error ? (err.stack ?? '').split('\n').filter((l) => /^\s+at /.test(l)).join('\n') : '');
