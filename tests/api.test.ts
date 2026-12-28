import type { AddressInfo } from 'node:net';
import { fromNodeHeaders } from 'better-auth/node';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, expect, test } from 'vitest';
import { createApp } from '../src/app.ts';
import { createAuth, requireMember } from '../src/auth.ts';
import { loadConfig, SAMPLE_CONTENT } from '../src/config.ts';
import { assertLocal, createSession } from '../src/db/dev-session.ts';
import * as t from '../src/db/schema.ts';
import { createLibrary, type Library } from '../src/features/content/library.ts';
import { folderSource } from '../src/features/content/sources.ts';
import { config, db, pool, reset, settings } from './world.ts';

const auth = createAuth(config, db);
const pages = createLibrary(await folderSource(SAMPLE_CONTENT).read());
let library: Library | undefined;
let clock: Date;
const server = createApp({
  config,
  db,
  auth,
  store: { current: () => library },
  // The same as server.ts, so these tests go through real sessions.
  emailOf: async (req) =>
    (await auth.api.getSession({ headers: fromNodeHeaders(req.headers) }))?.user.email ?? null,
  now: () => clock,
}).listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

beforeEach(async () => {
  await reset();
  library = pages;
  clock = new Date('2027-01-18T10:00:00+08:00');
});
afterAll(async () => {
  server.close();
  await pool.end();
});

const cookieFor = async (who: string, secret = config.BETTER_AUTH_SECRET) => {
  const { name, value } = await createSession(db, `${who}@dlsu.edu.ph`, secret);
  return `${name}=${value}`;
};
const get = async (path: string, cookie = '') => {
  const response = await fetch(`${base}${path}`, { headers: { cookie } });
  return { status: response.status, headers: response.headers, text: await response.text() };
};

const PROTECTED = ['/v1/me', '/v1/pages', '/v1/projects', '/v1/page?path=/', '/v1/search?q=sample'];

test.each(PROTECTED)('%s needs a valid session of an active member', async (path) => {
  expect((await get(path)).status).toBe(401);
  expect(
    (await get(path, await cookieFor('ana', 'a-different-secret-000000000000000'))).status,
  ).toBe(401);
  expect((await get(path, await cookieFor('gone'))).status).toBe(403);

  const cookie = await cookieFor('ana');
  const ok = await get(path, cookie);
  expect(ok.status).toBe(200);
  expect(ok.headers.get('cache-control')).toBe('no-store');

  await db.update(t.people).set({ active: false }).where(eq(t.people.email, 'ana@dlsu.edu.ph'));
  expect((await get(path, cookie)).status).toBe(403);
});

test('an expired session stops working', async () => {
  const cookie = await cookieFor('ana');
  await db.update(t.session).set({ expiresAt: new Date(Date.now() - 1000) });
  expect((await get('/v1/pages', cookie)).status).toBe(401);
});

test('members can’t find out that a heads-only page exists', async () => {
  const cookie = await cookieFor('ana');
  const closed = await get('/v1/page?path=/heads', cookie);
  const missing = await get('/v1/page?path=/nothing', cookie);
  const withoutId = (text: string) => ({ ...JSON.parse(text), requestId: '' });
  expect(closed.status).toBe(404);
  expect(withoutId(closed.text)).toEqual(withoutId(missing.text));
  expect((await get('/v1/pages', cookie)).text).not.toContain('/heads');
  expect((await get('/v1/search?q=pineapple', cookie)).text).toBe('[]');
});

test('heads can open heads-only pages, by position or until their set date', async () => {
  for (const who of ['head', 'boss']) {
    const cookie = await cookieFor(who);
    expect((await get('/v1/page?path=/heads', cookie)).status, who).toBe(200);
    expect((await get('/v1/search?q=pineapple', cookie)).text).toContain('/heads');
  }
  const boss = await cookieFor('boss');
  clock = new Date('2027-09-30T23:59:00+08:00');
  expect((await get('/v1/page?path=/heads', boss)).status).toBe(200);
  clock = new Date('2027-10-01T00:01:00+08:00');
  expect((await get('/v1/page?path=/heads', boss)).status).toBe(404);
});

test('a page comes with its headings', async () => {
  const { text } = await get('/v1/page?path=/manuals/backend', await cookieFor('ana'));
  expect(JSON.parse(text)).toMatchObject({
    title: 'Sample Backend Manual',
    file: 'manuals/backend.md',
    headings: [
      { id: 'data', text: 'Data', depth: 2 },
      { id: 'backups', text: 'Backups', depth: 3 },
      { id: 'errors', text: 'Errors', depth: 2 },
    ],
  });
});

test('odd requests get a clear answer', async () => {
  const cookie = await cookieFor('ana');
  for (const path of [
    '/v1/page',
    '/v1/page?path=/a&path=/b',
    '/v1/search?q=',
    '/v1/search?q=%20',
  ]) {
    expect((await get(path, cookie)).status, path).toBe(400);
  }
  expect((await get('/v1/page?path=/../../.env', cookie)).status).toBe(404);
  expect((await get('/v1/nothing', cookie)).status).toBe(404);
});

test('before the pages load, the API says so instead of showing an empty site', async () => {
  library = undefined;
  expect((await get('/v1/pages', await cookieFor('ana'))).status).toBe(503);
  expect((await get('/v1/health/ready')).status).toBe(503);
  expect((await get('/v1/health/live')).status).toBe(200);
});

test('only verified emails of active members can create an account', async () => {
  const check = (email: string, emailVerified = true) =>
    requireMember(db, { email, emailVerified });
  await expect(check('Ana@dlsu.edu.ph')).resolves.toBeUndefined();
  await expect(check('ana@dlsu.edu.ph', false)).rejects.toThrow();
  await expect(check('gone@dlsu.edu.ph')).rejects.toThrow();
  await expect(check('stranger@dlsu.edu.ph')).rejects.toThrow();
});

test('Google sign-in asks for a DLSU account and nothing beyond the basics', async () => {
  const start = (callbackURL: string) =>
    fetch(`${base}/auth/sign-in/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
      body: JSON.stringify({ provider: 'google', callbackURL }),
    });
  const { url } = (await (await start('/manuals/backend')).json()) as { url: string };
  const query = new URL(url).searchParams;
  expect(query.get('hd')).toBe('dlsu.edu.ph');
  expect(query.get('scope')?.split(' ').sort()).toEqual(['email', 'openid', 'profile']);
  expect(query.get('redirect_uri')).toBe('http://localhost:3000/api/auth/callback/google');
  expect((await start('https://evil.example')).status).toBe(403);
  expect((await start('//evil.example')).status).toBe(403);
});

test('there is no password sign-up', async () => {
  const response = await fetch(`${base}/auth/sign-up/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
    body: JSON.stringify({ email: 'ana@dlsu.edu.ph', password: 'made-up-password', name: 'Ana' }),
  });
  expect(response.ok).toBe(false);
  expect(await db.query.user.findMany()).toEqual([]);
});

test('missing settings are named without their values', () => {
  expect(() => loadConfig({ ...settings, CONTENT_REPO: 'org/content' })).toThrow(
    /GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY/,
  );
  expect(() => loadConfig({ ...settings, BETTER_AUTH_SECRET: 'too-short' })).toThrow(
    /^(?!.*too-short).*BETTER_AUTH_SECRET/,
  );
  expect(() => loadConfig({ ...settings, CORE_API_KEY: '' })).toThrow('CORE_API_KEY');
});

test('the local sign-in shortcut refuses real databases', () => {
  expect(() => assertLocal('postgres://u:p@db.example.org/docs_dev')).toThrow();
  expect(() => assertLocal('postgres://u:p@localhost/docs')).toThrow();
  expect(() => assertLocal('postgres://u:p@localhost/docs_dev')).not.toThrow();
});
