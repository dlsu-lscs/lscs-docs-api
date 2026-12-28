// Adds or removes people by hand, such as the first head or while LSCS Core is off.
// npm run people -- add --email ana@dlsu.edu.ph --name "Ana Cruz" [--head-until 2027-09-30]
// npm run people -- remove --email ana@dlsu.edu.ph
// npm run people -- list
import { parseArgs } from 'node:util';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { connect } from '../../db/client.ts';
import { people } from '../../db/schema.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    email: { type: 'string' },
    name: { type: 'string' },
    'head-until': { type: 'string' },
  },
});
const email = z.email().toLowerCase().endsWith('@dlsu.edu.ph');
const { DATABASE_URL: url } = process.env;
if (!url) throw new Error('Set DATABASE_URL.');
const { db, pool } = connect(url);

try {
  const [command] = positionals;
  if (command === 'add') {
    const input = z
      .object({ email, name: z.string().trim().min(1), 'head-until': z.iso.date().optional() })
      .parse(values);
    const person = {
      fullName: input.name,
      active: true,
      headUntil: input['head-until'] ?? null,
    };
    await db
      .insert(people)
      .values({ email: input.email, manual: true, ...person })
      .onConflictDoUpdate({ target: people.email, set: person });
    console.log(`${input.email} can sign in.`);
  } else if (command === 'remove') {
    const input = z.object({ email }).parse(values);
    const removed = await db
      .update(people)
      .set({ active: false, headUntil: null })
      .where(eq(people.email, input.email))
      .returning({ id: people.id });
    if (removed.length === 0) throw new Error(`${input.email} isn’t in the list.`);
    console.log(
      `${input.email} can’t open the docs anymore. If Core still lists them, the next sync adds them back.`,
    );
  } else if (command === 'list') {
    const rows = await db.query.people.findMany({ orderBy: asc(people.fullName) });
    console.table(
      rows.map((p) => ({
        email: p.email,
        active: p.active,
        position: p.positionCode,
        headUntil: p.headUntil,
      })),
    );
  } else {
    throw new Error('Use add, remove, or list.');
  }
} finally {
  await pool.end();
}
