import { sql } from 'drizzle-orm';
import { loadConfig } from '../src/config.ts';
import { connect } from '../src/db/client.ts';
import { people } from '../src/db/schema.ts';
import { testDatabaseUrl } from './database-url.ts';

export const settings = {
  DATABASE_URL: testDatabaseUrl,
  BETTER_AUTH_SECRET: 'made-up-secret-for-tests-only-000000',
  BETTER_AUTH_URL: 'http://localhost:3000',
  GOOGLE_CLIENT_ID: 'test',
  GOOGLE_CLIENT_SECRET: 'test',
  CORE_API_URL: 'http://core.test',
  CORE_API_KEY: 'test',
};
export const config = loadConfig(settings);
export const { db, pool } = connect(testDatabaseUrl);

export async function reset() {
  await db.execute(sql`truncate people, projects, "user", verification cascade`);
  await db.insert(people).values([
    { email: 'ana@dlsu.edu.ph', fullName: 'Ana Test', positionCode: 'MEM' },
    { email: 'head@dlsu.edu.ph', fullName: 'Head Test', positionCode: 'VP', head: true },
    { email: 'boss@dlsu.edu.ph', fullName: 'Boss Test', manual: true, headUntil: '2027-09-30' },
    {
      email: 'gone@dlsu.edu.ph',
      fullName: 'Gone Test',
      positionCode: 'VP',
      head: true,
      active: false,
    },
  ]);
}

export const page = (body = '', details = '') =>
  `---\ntitle: T\ndescription: D\n${details}${details && '\n'}---\n${body}`;
