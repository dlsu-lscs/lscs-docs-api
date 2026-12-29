import { afterAll, beforeEach, expect, test } from 'vitest';
import { people, session, user } from '../src/db/schema.ts';
import { FORGET_AFTER_DAYS, forgetUnconfirmed } from '../src/features/people/forget.ts';
import { db, pool, reset } from './world.ts';

beforeEach(reset);
afterAll(() => pool.end());

const now = new Date('2027-01-21T02:00:00Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
const emails = async () => (await db.query.people.findMany()).map((p) => p.email).sort();

/** Someone from Core, last confirmed some days ago, who has signed in. */
async function fromCore(name: string, days: number | null) {
  const email = `${name}@dlsu.edu.ph`;
  await db.insert(people).values({
    email,
    fullName: `${name} Core`,
    checkedAt: days === null ? null : daysAgo(days),
  });
  await db.insert(user).values({ id: `u-${name}`, name, email, emailVerified: true });
  await db.insert(session).values({
    id: `s-${name}`,
    token: `t-${name}`,
    userId: `u-${name}`,
    expiresAt: daysAgo(-7),
  });
}

test('people Core hasn’t confirmed in a while are forgotten, with their sign-in', async () => {
  await fromCore('stale', FORGET_AFTER_DAYS + 1);
  await fromCore('recent', FORGET_AFTER_DAYS - 1);
  await fromCore('never', null);

  expect(await forgetUnconfirmed(db, now)).toBe(5); // stale, never, and three from reset()
  expect(await emails()).toEqual(['boss@dlsu.edu.ph', 'recent@dlsu.edu.ph']);
  expect((await db.query.user.findMany()).map((u) => u.id)).toEqual(['u-recent']);
  expect((await db.query.session.findMany()).map((s) => s.id)).toEqual(['s-recent']);
});

test('people added by hand stay, however long ago', async () => {
  // reset() adds "boss" by hand, never confirmed by Core.
  await forgetUnconfirmed(db, now);
  expect(await emails()).toContain('boss@dlsu.edu.ph');
});

test('nothing to forget changes nothing', async () => {
  await db.delete(people);
  await fromCore('recent', 1);
  expect(await forgetUnconfirmed(db, now)).toBe(0);
  expect(await emails()).toEqual(['recent@dlsu.edu.ph']);
});
