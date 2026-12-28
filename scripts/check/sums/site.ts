/** What a version's own `vercel.json` says: which headers a path is sent with, and which outside addresses a page may ask. */

interface Block { source: string; headers: { key: string; value: string }[]; has?: unknown; missing?: unknown }

export const literal = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function blocks(vercel: string): Block[] {
  try {
    return JSON.parse(vercel || '{}').headers ?? []
  } catch (e) {
    throw new Error(`vercel.json can’t be read: ${(e as Error).message}`)
  }
}

const GROUP = String.raw`\((?!\?)(?:[^()]|\([^()]*\))*\)`
// A `:name`, a group in brackets or both, with the slash or dot before it and how often the two may come. Or else one mark, with a backslash if it has one.
const PIECE = new RegExp(String.raw`([/.]?)(?::\w+(${GROUP})?|(${GROUP}))([*+?]?)|\\?[^]`, 'g')

/** A `source` as Vercel reads it: a name is one part of the path unless its group says otherwise, a group is a regular expression, and all else stands for itself. */
function pattern(source: string): RegExp {
  const read = source.replace(PIECE, (all, before, own, alone, times) => {
    if (times !== undefined) return `(?:${literal(before)}(?:${own ?? alone ?? '[^/]+'}))${times}`
    if ('(){}*+?:\\'.includes(all)) throw new Error(`vercel.json has headers for ${source}, and it can’t be told here which paths that means`)
    return literal(all.at(-1)!)
  })
  return new RegExp(`^${read}$`)
}

/** The headers for a path, from the text of `vercel.json`: those of every block whose `source` fits it. */
export function headersFor(vercel: string): (path: string) => Record<string, string> {
  const all = blocks(vercel).map(({ source, headers, has, missing }) => {
    if (has || missing) throw new Error(`vercel.json gives the headers for ${source} to some visits only (\`${has ? 'has' : 'missing'}\`), and it can’t be told here which`)
    return { paths: pattern(source), sent: Object.fromEntries(headers.map(({ key, value }) => [key.toLowerCase(), value])) }
  })
  return (path) => Object.assign({}, ...all.filter(({ paths }) => paths.test(path)).map(({ sent }) => sent))
}

/** Whom one policy lets a page ask, or nothing if it doesn't say. */
function sources(policy: string): string[] | undefined {
  const said = policy.split(';').map((directive) => directive.trim().toLowerCase().split(/\s+/))
  // Of two with one name, a browser goes by the first
  const of = (name: string) => said.find(([first]) => first === name)?.slice(1)
  return of('connect-src') ?? of('default-src')
}

function covers(source: string, host: string): boolean {
  if (source === 'https:') return true
  const named = source.replace(/^\w+:\/\//, '').replace(/[:/].*/, '')
  return named === '*' || (named.startsWith('*.') ? host.endsWith(named.slice(1)) : named === host)
}

/** Whether the site lets a page ask an outside host. Without a policy a page may ask anybody. */
export function lets(vercel: string): (host: string) => boolean {
  // A comma starts another policy, and a page has to keep to them all
  const policies = (headersFor(vercel)('/')['content-security-policy'] ?? '').split(',').map(sources)
  return (host) => policies.every((policy) => !policy || policy.some((source) => covers(source, host)))
}
