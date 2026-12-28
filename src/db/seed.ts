// Adds made-up people and projects to a local database, so you can try the site.
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { importProjects } from '../features/projects.ts';
import { connect, type Db } from './client.ts';
import { assertLocal } from './dev-session.ts';
import { people } from './schema.ts';

export async function seedPeople(db: Db) {
  await db
    .insert(people)
    .values([
      { email: 'ana@dlsu.edu.ph', fullName: 'Ana Sample', manual: true },
      {
        email: 'head@dlsu.edu.ph',
        fullName: 'Hana Sample',
        positionCode: 'VP',
        head: true,
        manual: true,
      },
    ])
    .onConflictDoNothing();
}

export const seedProjects = async (db: Db) =>
  importProjects(
    db,
    parse(await readFile(new URL('./sample-projects.yaml', import.meta.url), 'utf8')),
  );

if (import.meta.main) {
  const url = process.env.DATABASE_URL ?? '';
  assertLocal(url);
  const { db, pool } = connect(url);
  await seedPeople(db);
  await seedProjects(db);
  await pool.end();
  console.log('Added Ana (member), Hana (head), and 4 projects. Sign in: npm run dev:session');
}
