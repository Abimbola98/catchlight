/**
 * The website's one function: keeps the owner's saved sets, kit, custom lights and outdoor plan in their private store.
 * Vercel's sign-in guards it like every other address, and is the only thing that does.
 */

import { answer } from '../src/sync/answer.ts'
import { storeFor } from '../src/sync/blob.ts'

declare const process: { env: Record<string, string | undefined> }

export default { fetch: (request: Request) => answer(request, storeFor(process.env)) }
