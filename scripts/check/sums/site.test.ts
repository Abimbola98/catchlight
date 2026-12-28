import { expect, it } from 'vitest'
import { headersFor, lets } from './site.ts'

const block = (source: string, ...own: [string, string][]) => ({ source, headers: own.map(([key, value]) => ({ key, value })) })
const site = (...blocks: object[]) => JSON.stringify({ headers: blocks })

it('gives a path the headers of every block that fits it, and the last of two with one name', () => {
  const of = headersFor(site(block('/(.*)', ['X-All', 'yes'], ['Cache-Control', 'no-store']), block('/assets/(.*)', ['cache-control', 'immutable']), block('/other', ['X-Other', 'yes'])))
  expect([of('/'), of('/assets/a.js')]).toEqual([{ 'x-all': 'yes', 'cache-control': 'no-store' }, { 'x-all': 'yes', 'cache-control': 'immutable' }])
  expect([headersFor('')('/'), headersFor('{}')('/')]).toEqual([{}, {}])
})

// As Vercel's own reader has them
it.each([
  ['/(.*)', ['/', '/a/b.js'], []],
  ['/a.js', ['/a.js'], ['/a-js', '/a.js/']],
  ['/assets/:file', ['/assets/a.js'], ['/assets/', '/assets/a/b.js']],
  ['/assets/:file*', ['/assets', '/assets/a.js', '/assets/a/b.js'], ['/assets/', '/assetsa']],
  ['/assets/:file+', ['/assets/a.js', '/assets/a/b.js'], ['/assets']],
  ['/:lang?/about', ['/about', '/en/about'], ['/en/gb/about', 'about']],
  ['/figure-:hash.bin', ['/figure-a1.bin'], ['/figure-.bin', '/figure-a/1.bin', '/figure-a1-bin']],
  ['/:name.:kind(js|css)', ['/a.js', '/a.b.css'], ['/a.png', '/a']],
  ['/set-:id(\\d+)', ['/set-12'], ['/set-a', '/set-']],
  ['/((?!api/).*)', ['/', '/a/b'], ['/api/sync']],
  ['/:name\\.(js|css)', ['/a.js', '/a.b.css'], ['/a-js', '/a.png']],
] as [string, string[], string[]][])('reads %s', (source, fits, others) => {
  const of = headersFor(site(block(source, ['X', 'yes'])))
  expect([...fits, ...others].filter((path) => of(path).x)).toEqual(fits)
})

it('says so when it can’t tell what a block is for, rather than leaving its headers out', () => {
  const some = { ...block('/(.*)'), has: [{ type: 'host', value: 'a.b' }] }, others = { ...block('/a'), missing: [{ type: 'cookie', key: 'c' }] }
  expect(() => headersFor(site(some))).toThrow('vercel.json gives the headers for /(.*) to some visits only (`has`), and it can’t be told here which')
  expect(() => headersFor(site(others))).toThrow('/a to some visits only (`missing`)')
  for (const odd of ['/{a}?', '/*', '/(a', '/a)', '/a\\', '/(?:a|b)', '/((a|(b|c)))']) expect(() => headersFor(site(block(odd)))).toThrow(`vercel.json has headers for ${odd}, and it can’t be told here which paths that means`)
  expect(() => headersFor('{ "headers": [ }')).toThrow('vercel.json can’t be read')
})

const policy = (value: string) => lets(site(block('/(.*)', ['Content-Security-Policy', value])))

it('goes by what the page’s own policy lets it ask', () => {
  const ask = (value: string) => ['maps.org', 'a.maps.org', 'evilmaps.org'].map(policy(value))
  expect(ask("connect-src 'self' blob: https://maps.org")).toEqual([true, false, false])
  expect(ask('connect-src https://*.maps.org')).toEqual([false, true, false])
  expect([ask('connect-src maps.org'), ask('connect-src https://Maps.org:443/tiles')]).toEqual([[true, false, false], [true, false, false]])
  for (const all of ['connect-src https:', 'connect-src *', 'connect-src https://*', "default-src 'self' https:", "script-src 'self'", '']) expect(ask(all)).toEqual([true, true, true])
  for (const none of ["connect-src 'none'", 'connect-src', "connect-src 'self' data: wss:", "default-src 'self'"]) expect(ask(none)).toEqual([false, false, false])
})

it('reads a policy as a browser does', () => {
  expect(policy("default-src https:; connect-src 'self'")('maps.org')).toBe(false)
  expect(policy("default-src 'self'; connect-src https://maps.org")('maps.org')).toBe(true)
  // The first of two with one name counts
  expect(policy("Connect-Src 'self';connect-src https://maps.org")('maps.org')).toBe(false)
  // A comma starts another policy, and a page has to keep to both
  expect(['maps.org', 'tiles.org'].map(policy("default-src 'self'; connect-src https://maps.org, https://tiles.org"))).toEqual([true, false])
  expect(policy('connect-src https:, connect-src https://maps.org')('tiles.org')).toBe(false)
})

it('goes by the page itself, and blocks nothing where there is no policy', () => {
  const own: [string, string] = ['Content-Security-Policy', "connect-src 'self'"]
  expect(lets(site(block('/api/(.*)', own)))('maps.org')).toBe(true)
  expect(lets(site(block('/', own)))('maps.org')).toBe(false)
  expect(['', '{}', site(block('/(.*)', ['Content-Security-Policy-Report-Only', "connect-src 'self'"]))].map((vercel) => lets(vercel)('maps.org'))).toEqual([true, true, true])
})
