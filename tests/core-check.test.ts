import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, expect, test } from 'vitest';
import { createApp } from '../src/app.ts';
import { createAuth, requireMember } from '../src/auth.ts';
import { people } from '../src/db/schema.ts';
import { createLibrary } from '../src/features/content/library.ts';
import { createCoreCheck, PAUSE_MS, RECHECK_MS } from '../src/integrations/core-check.ts';
import type { Fetch } from '../src/integrations/http.ts';
import { config, db, page, pool, reset } from './world.ts';

// --- A made-up LSCS Core, answering POST /member like the real one ---

type Answer = { status: number; body: unknown } | 'down';
let answers: Record<string, Answer>;
let asked: { url: string; email: string; key: string | null }[];
const coreFetch: Fetch = async (input, init) => {
  const email = (JSON.parse(String(init?.body)) as { email: string }).email;
  asked.push({
    url: String(input),
    email,
    key: new Headers(init?.headers).get('authorization'),
  });
  const answer = answers[email] ?? {
    status: 404,
    body: { error: 'Not an LSCS member', state: 'absent' },
  };
  if (answer === 'down') throw new DOMException('timed out', 'TimeoutError');
  return Response.json(answer.body, { status: answer.status });
};
const inCore = (name: string, roles: string[], values = {}) => {
  answers[`${name}@dlsu.edu.ph`] = {
    status: 200,
    body: {
      id: '6a1f0c2e-0000-4000-8000-000000000000',
      email: `${name}@dlsu.edu.ph`,
      full_name: `${name} Core`,
      position_id: 'JO',
      positions: [],
      roles,
      ...values,
    },
  };
};

// The check keeps a short pause after a failure, so each test gets its own.
let check: ReturnType<typeof createCoreCheck>;
let clock: Date;
const later = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};

const library = createLibrary(new Map([['index.md', page('Hello')]]));
const server = createApp({
  config,
  db,
  auth: createAuth(config, db),
  store: { current: () => library },
  emailOf: async (req) => req.get('x-test-email') ?? null,
  checkWithCore: (email, now) => check(email, now),
  now: () => clock,
}).listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
const me = async (who: string) => {
  const response = await fetch(`${base}/me`, { headers: { 'x-test-email': `${who}@dlsu.edu.ph` } });
  return { status: response.status, body: await response.json() };
};

beforeEach(async () => {
  await reset();
  answers = {};
  asked = [];
  check = createCoreCheck(db, config, { fetchFn: coreFetch });
  clock = new Date('2027-01-18T10:00:00+08:00');
  inCore('ana', ['officer']);
  inCore('head', ['admin']);
});
afterAll(async () => {
  server.close();
  await pool.end();
});

test('someone given a role in Core today can sign in, without waiting for the hourly sync', async () => {
  inCore('new', ['admin'], { position_id: 'DVP' });
  await requireMember(db, { email: 'New@dlsu.edu.ph', emailVerified: true }, check);
  expect((await me('new')).body).toEqual({ name: 'new Core', isHead: true });
});

test('someone Core doesn’t know, or gives no LSCS Docs role, can’t sign in', async () => {
  inCore('outsider', []);
  for (const email of ['stranger@dlsu.edu.ph', 'outsider@dlsu.edu.ph']) {
    await expect(requireMember(db, { email, emailVerified: true }, check)).rejects.toThrow();
  }
  expect(
    await db.query.people.findMany({ where: eq(people.email, 'outsider@dlsu.edu.ph') }),
  ).toEqual([]);
});

test('Core is asked with the key, and the email stays out of the address', async () => {
  await me('ana');
  expect(asked).toEqual([
    { url: 'http://core.test/member', email: 'ana@dlsu.edu.ph', key: 'Bearer test' },
  ]);
});

test('Core is asked again only after a few minutes', async () => {
  await me('ana');
  await me('ana');
  later(RECHECK_MS - 1000);
  await me('ana');
  expect(asked).toHaveLength(1);
  later(2000);
  await me('ana');
  expect(asked).toHaveLength(2);
});

test('a change in Core shows within minutes: a new head, then someone removed', async () => {
  expect((await me('ana')).body.isHead).toBe(false);
  inCore('ana', ['admin']);
  later(RECHECK_MS);
  expect((await me('ana')).body.isHead).toBe(true);

  delete answers['ana@dlsu.edu.ph']; // no longer in LSCS
  later(RECHECK_MS);
  expect((await me('ana')).status).toBe(403);

  inCore('head', ['officer']); // still in LSCS, but no longer a head
  expect((await me('head')).body.isHead).toBe(false);
  inCore('head', []); // still in LSCS, but no role in LSCS Docs
  later(RECHECK_MS);
  expect((await me('head')).status).toBe(403);
});

test('while Core is down, the last answer is kept and requests stop waiting on it', async () => {
  answers['head@dlsu.edu.ph'] = 'down';
  expect((await me('head')).body.isHead).toBe(true);
  expect((await me('ana')).status).toBe(200); // not asked: Core just failed
  expect(asked.map((a) => a.email)).toEqual(['head@dlsu.edu.ph']);
  later(PAUSE_MS);
  await me('ana');
  expect(asked.map((a) => a.email)).toEqual(['head@dlsu.edu.ph', 'ana@dlsu.edu.ph']);
});

test.each([
  ['an error', { status: 500, body: { error: 'oops' } }],
  ['a 404 that isn’t “absent”', { status: 404, body: 'Not Found' }],
  [
    'someone else',
    { status: 200, body: { email: 'other@dlsu.edu.ph', full_name: 'O', roles: ['admin'] } },
  ],
  ['the wrong shape', { status: 200, body: { nope: true } }],
] as [string, Answer][])('an answer with %s changes nothing', async (_name, answer) => {
  answers['head@dlsu.edu.ph'] = answer;
  expect((await me('head')).body.isHead).toBe(true);
  expect((await db.query.people.findMany()).map((p) => p.email)).not.toContain('other@dlsu.edu.ph');
});

test('people added by hand are never asked about, and keep their access', async () => {
  expect((await me('boss')).body.isHead).toBe(true);
  expect(asked).toEqual([]);
});
