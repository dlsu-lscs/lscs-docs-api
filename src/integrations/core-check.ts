import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Config } from '../config.ts';
import type { Database } from '../db/client.ts';
import { people } from '../db/schema.ts';
import { canRead, coreMember, fromCore } from './core.ts';
import { withTimeout, type Fetch } from './http.ts';

/** How long Core's answer about one person is trusted before asking again. */
export const RECHECK_MS = 5 * 60_000;
/** After Core fails, requests stop waiting on it for this long, and use the last answer. */
export const PAUSE_MS = 60_000;
/** Someone is waiting for the page, so this is shorter than the hourly sync's. */
const TIMEOUT_MS = 2000;

const absent = z.object({ state: z.literal('absent') });

/** Brings one person's access up to date with LSCS Core, if Core's last answer is old. */
export type CoreCheck = (email: string, now: Date) => Promise<void>;
export const noCoreCheck: CoreCheck = async () => {};

/**
 * Core is asked at sign-in and every few minutes after, as its README asks of every tool, so
 * someone added or removed there gets or loses access within minutes. The hourly sync still runs.
 */
export function createCoreCheck(
  db: Database,
  config: Pick<Config, 'CORE_API_URL' | 'CORE_API_KEY'>,
  { fetchFn = fetch, onError = () => {} }: { fetchFn?: Fetch; onError?: (e: unknown) => void } = {},
): CoreCheck {
  if (!config.CORE_API_URL) return noCoreCheck;
  let pausedUntil = 0;
  return async (rawEmail, now) => {
    const email = rawEmail.trim().toLowerCase();
    const person = await db.query.people.findFirst({ where: eq(people.email, email) });
    // People added by hand are managed by hand.
    if (person?.manual) return;
    if (person?.checkedAt && now.getTime() - person.checkedAt.getTime() < RECHECK_MS) return;
    if (now.getTime() < pausedUntil) return;
    try {
      await askCore(db, config, email, now, fetchFn);
    } catch (error) {
      pausedUntil = now.getTime() + PAUSE_MS;
      onError(error);
    }
  };
}

async function askCore(
  db: Database,
  config: Pick<Config, 'CORE_API_URL' | 'CORE_API_KEY'>,
  email: string,
  now: Date,
  fetchFn: Fetch,
) {
  // The email goes in the body, so it stays out of access logs.
  const response = await withTimeout(fetchFn, TIMEOUT_MS)(new URL('/member', config.CORE_API_URL), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${config.CORE_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ email }),
  });
  const body: unknown = await response.json().catch(() => undefined);
  if (response.status === 404 && absent.safeParse(body).success) return remove(db, email, now);
  if (!response.ok) throw new Error(`LSCS Core answered ${response.status}`);
  const parsed = coreMember.safeParse(body);
  // The parser's own message could quote member data, and this one gets logged.
  if (!parsed.success || parsed.data.email !== email) {
    throw new Error('LSCS Core’s answer wasn’t what we expected');
  }
  if (!canRead(parsed.data)) return remove(db, email, now);
  const person = fromCore(parsed.data, now);
  await db
    .insert(people)
    .values({ email, ...person })
    .onConflictDoUpdate({ target: people.email, set: person });
}

/** In LSCS, but without an LSCS Docs role, or not in LSCS at all. Only Core's people are touched. */
async function remove(db: Database, email: string, now: Date) {
  await db
    .update(people)
    .set({ active: false, head: false, headUntil: null, checkedAt: now })
    .where(and(eq(people.email, email), eq(people.manual, false)));
}
