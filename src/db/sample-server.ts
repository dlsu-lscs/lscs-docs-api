// Runs the API with made-up pages, people, and projects, in a database of its own that is reset
// each time. The website's browser tests use it, so they never touch the data you work with.
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { connect } from './client.ts';
import { createDatabase } from './create.ts';
import { assertLocal } from './dev-session.ts';
import { migrationsFolder } from './migrate.ts';
import { people, projects } from './schema.ts';
import { seedPeople, seedProjects } from './seed.ts';

const url = 'postgres://docs:local-only@127.0.0.1:5435/docs_sample_dev';
assertLocal(url);
await createDatabase(url);
const { db, pool } = connect(url);
await migrate(db, { migrationsFolder });
await db.delete(projects);
await db.delete(people);
await seedPeople(db);
await seedProjects(db);
await pool.end();

Object.assign(process.env, {
  DATABASE_URL: url,
  PORT: '4101',
  BETTER_AUTH_URL: 'http://localhost:3100',
  CONTENT_DIR: '',
  CONTENT_REPO: '',
  CORE_API_URL: '',
});
await import('../server.ts');
