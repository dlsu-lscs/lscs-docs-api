import { and, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.ts';
import { people } from '../../db/schema.ts';

/** The signed-in person and what they may do. Built from the database on every request. */
export interface Actor {
  name: string;
  isHead: boolean;
}

/** Undefined when the email isn't an active member's. */
export const findMember = (db: Db, email: string) =>
  db.query.people.findFirst({
    where: and(eq(people.email, email.toLowerCase()), eq(people.active, true)),
  });

/** Heads come from LSCS Core's roles, or are added by hand until a date. Never from positions. */
export async function loadActor(db: Db, email: string, now: Date): Promise<Actor | undefined> {
  const person = await findMember(db, email);
  if (!person) return undefined;
  const isHead = person.head || (person.headUntil !== null && person.headUntil >= manilaDate(now));
  return { name: person.fullName, isHead };
}

/** The date in Manila, which is always UTC+8, such as "2027-01-21". */
const manilaDate = (at: Date) => new Date(at.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
