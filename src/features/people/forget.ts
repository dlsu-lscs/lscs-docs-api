import { and, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.ts';
import { people, user } from '../../db/schema.ts';

/** How long someone can go without LSCS Core confirming them before they're forgotten. */
export const FORGET_AFTER_DAYS = 30;
const DAY = 86_400_000;

/**
 * Removes people LSCS Core hasn't confirmed lately, with their sign-in, so their name and email
 * aren't kept for nothing. Anyone using the site is confirmed every few minutes, so this only
 * finds people who stopped coming. If they come back, Core is asked again when they sign in.
 * People added by hand stay until they're removed by hand.
 */
export async function forgetUnconfirmed(db: Database, now: Date): Promise<number> {
  const before = new Date(now.getTime() - FORGET_AFTER_DAYS * DAY);
  return db.transaction(async (tx) => {
    const gone = await tx
      .delete(people)
      .where(
        and(eq(people.manual, false), or(isNull(people.checkedAt), lt(people.checkedAt, before))),
      )
      .returning({ email: people.email });
    if (gone.length > 0) {
      // Their sessions and Google link go with it.
      await tx.delete(user).where(
        inArray(
          sql`lower(${user.email})`,
          gone.map((p) => p.email),
        ),
      );
    }
    return gone.length;
  });
}
