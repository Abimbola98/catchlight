/**
 * Which copy of the app this is: the live site, a pull request's test link, or one running on somebody's computer. They
 * look alike, but only the live site has the real sets, so the top bar marks the others.
 *
 * It goes by Vercel's word for what it was building, which the build leaves in the page (`vite.config.ts`). The same word
 * picks the file in the store (`blob.ts`), so the two agree, and it holds with no signal and at any address.
 *
 * On a computer there is no such word. There is none on the website either if Vercel is not allowed to say (README, "Enable
 * access to System Environment Variables"), but only the website has https. Anything in doubt passes for the live site,
 * because that must never be marked as something else.
 */
const word: string | undefined = import.meta.env.VERCEL_ENV

export const PLACE: 'live' | 'test' | 'here' =
  word === 'preview' ? 'test' : word === 'production' || location.protocol === 'https:' ? 'live' : 'here'
