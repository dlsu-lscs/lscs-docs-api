import { and, count, eq, notInArray } from 'drizzle-orm';
import { z } from 'zod';
import type { Config } from '../config.ts';
import type { Database } from '../db/client.ts';
import { people } from '../db/schema.ts';
import { withTimeout, type Fetch } from './http.ts';

// LSCS Core decides who can read: everyone it gives an LSCS Docs role. Its answer also has
// every officer's positions, so only what the docs need is kept.
export const coreMember = z.object({
  full_name: z.string().trim().min(1),
  email: z.string().trim().toLowerCase(),
  position_id: z.string().nullish(),
  roles: z.array(z.string()).default([]),
});
const members = z.array(coreMember);
type CoreMember = z.infer<typeof coreMember>;

/** The role in Core that lets someone write. Any other LSCS Docs role, such as officer, reads. */
export const WRITE_ROLE = 'admin';
/** Only people Core gives an LSCS Docs role get in. */
export const canRead = (m: CoreMember) => m.email.endsWith('@dlsu.edu.ph') && m.roles.length > 0;
/** Heads can write. Everyone else with an LSCS Docs role can only read. */
export const isHead = (m: CoreMember) => m.roles.includes(WRITE_ROLE);
/** What's saved about someone Core lets in. */
export const fromCore = (m: CoreMember, now: Date) => ({
  fullName: m.full_name,
  positionCode: m.position_id ?? '',
  head: isHead(m),
  active: true,
  manual: false,
  checkedAt: now,
});

/** A sudden drop this large is more likely a mistake in Core than people leaving. */
const MAX_DROP = 0.2;

export class NeedsConfirmation extends Error {}

/** Copies the division's members. `confirmed` accepts a large change. */
export async function syncCore(
  db: Database,
  config: Config,
  {
    confirmed = false,
    fetchFn = fetch,
    now = new Date(),
  }: { confirmed?: boolean; fetchFn?: Fetch; now?: Date } = {},
) {
  const response = await withTimeout(fetchFn)(new URL('/members', config.CORE_API_URL), {
    headers: { authorization: `Bearer ${config.CORE_API_KEY}` },
  });
  if (!response.ok) throw new Error(`LSCS Core answered ${response.status}`);
  const parsed = members.safeParse(await response.json());
  // The parser's own message could quote member data, and this one gets logged.
  if (!parsed.success) throw new Error('LSCS Core’s answer wasn’t what we expected');
  // Officers without an LSCS Docs role, such as those in other divisions, are left out.
  const found = parsed.data.filter(canRead);
  if (found.length === 0) {
    throw new Error('LSCS Core gives nobody an LSCS Docs role, so nothing was changed');
  }
  // Probably a missing rule in Core. Going ahead would hide every heads-only page from everyone.
  if (!found.some(isHead))
    throw new Error('LSCS Core gives nobody the admin role, so nothing was changed');

  await db.transaction(async (tx) => {
    const synced = and(eq(people.active, true), eq(people.manual, false));
    const gone = and(
      synced,
      notInArray(
        people.email,
        found.map((m) => m.email),
      ),
    );
    const [before] = await tx.select({ n: count() }).from(people).where(synced);
    const [leaving] = await tx.select({ n: count() }).from(people).where(gone);
    const total = before?.n ?? 0;
    if (!confirmed && (leaving?.n ?? 0) > total * MAX_DROP) {
      throw new NeedsConfirmation(
        `${leaving?.n} of ${total} people would be removed. If that’s right, run: npm run core:sync -- --confirm`,
      );
    }
    await tx.update(people).set({ active: false, head: false, headUntil: null }).where(gone);
    for (const m of found) {
      const person = fromCore(m, now);
      await tx
        .insert(people)
        .values({ email: m.email, ...person })
        .onConflictDoUpdate({ target: people.email, set: person });
    }
  });
}
