import type { AddressInfo } from 'node:net';
import { afterAll, beforeEach, expect, test } from 'vitest';
import { createApp } from '../src/app.ts';
import { createAuth } from '../src/auth.ts';
import { createLibrary } from '../src/features/content/library.ts';
import { importProjects } from '../src/features/projects.ts';
import { config, db, page, pool, reset } from './world.ts';

const library = createLibrary(new Map([['index.md', page('Nothing here')]]));
const server = createApp({
  config,
  db,
  auth: createAuth(config, db),
  store: { current: () => library },
  emailOf: async (req) => req.get('x-test-email') ?? null,
  now: () => new Date('2027-01-18T10:00:00+08:00'),
}).listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;

async function call(who: string, method: string, path: string, body?: unknown, origin?: string) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      'x-test-email': `${who}@dlsu.edu.ph`,
      ...(body !== undefined && { 'content-type': 'application/json' }),
      ...(origin && { origin }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() };
}
const vault = { name: 'Test Vault', status: 'Ongoing', type: 'App', description: 'Keeps files' };
const list = async () => (await call('ana', 'GET', '/projects')).body;

beforeEach(async () => {
  await reset();
  await importProjects(db, { projects: [{ ...vault, owner: 'VP', privateRepos: ['vault-api'] }] });
});
afterAll(async () => {
  server.close();
  await pool.end();
});

test('heads can change a status and type, and the rest stays as it was', async () => {
  const changes = { status: 'Live', type: 'Website' };
  const { status, body } = await call('head', 'PATCH', '/projects/test-vault', changes);
  expect(status).toBe(200);
  expect(body).toEqual({
    ...vault,
    ...changes,
    slug: 'test-vault',
    owner: 'VP',
    link: null,
    repos: [],
    privateRepos: ['vault-api'],
    notes: null,
    changedBy: 'Head Test',
    changedAt: '2027-01-18T02:00:00.000Z',
  });
  expect(await list()).toEqual([body]);
});

test('members can’t change or add projects', async () => {
  expect((await call('ana', 'PATCH', '/projects/test-vault', { status: 'Live' })).status).toBe(403);
  expect((await call('ana', 'POST', '/projects', { ...vault, name: 'Other' })).status).toBe(403);
  // The same answer for one that doesn't exist.
  expect((await call('ana', 'PATCH', '/projects/nothing', { status: 'Live' })).status).toBe(403);
  expect((await call('gone', 'PATCH', '/projects/test-vault', { status: 'Live' })).status).toBe(
    403,
  );
  expect(await list()).toMatchObject([{ status: 'Ongoing', changedBy: null }]);
});

test('changes sent from another site are refused', async () => {
  const from = (origin: string) =>
    call('head', 'PATCH', '/projects/test-vault', { status: 'Live' }, origin);
  expect((await from('https://evil.example')).status).toBe(403);
  expect((await from('null')).status).toBe(403);
  expect((await from('http://localhost:3000')).status).toBe(200);
});

test('renaming keeps the address, and an empty box clears a detail', async () => {
  const changes = { name: 'New Name', owner: '' };
  const { body } = await call('head', 'PATCH', '/projects/test-vault', changes);
  expect(body).toMatchObject({ slug: 'test-vault', name: 'New Name', owner: null });
});

test.each([
  { status: 'Alive' },
  { type: 'Thing' },
  { name: ' ' },
  { link: 'javascript:alert(1)' },
  { repos: ['../other'] },
  { slug: 'x' },
  { changedBy: 'Someone else' },
])('%j is refused', async (changes) => {
  expect((await call('head', 'PATCH', '/projects/test-vault', changes)).status).toBe(400);
});

test('heads can add a project, but not two with the same name', async () => {
  const added = await call('head', 'POST', '/projects', { ...vault, name: 'Study Hub' });
  expect(added.body).toMatchObject({ slug: 'study-hub', changedBy: 'Head Test' });
  expect((await call('head', 'POST', '/projects', { ...vault, name: 'STUDY hub' })).status).toBe(
    409,
  );
  const rename = await call('head', 'PATCH', '/projects/test-vault', { name: 'Study Hub' });
  expect(rename.status).toBe(409);
  expect((await call('head', 'POST', '/projects', { ...vault, name: '!!!' })).status).toBe(400);
  expect((await call('head', 'POST', '/projects')).status).toBe(400);
  expect((await call('head', 'PATCH', '/projects/nothing', { status: 'Live' })).status).toBe(404);
  expect(await list()).toHaveLength(2);
});

test('search shows a change right away', async () => {
  const find = async (q: string) => (await call('ana', 'GET', `/search?q=${q}`)).body;
  expect((await find('vault'))[0]).toMatchObject({
    href: '/projects?project=test-vault',
    page: 'Projects',
    heading: 'Test Vault',
  });
  await call('head', 'PATCH', '/projects/test-vault', { notes: 'Uses pineapples' });
  expect(await find('pineapples')).toHaveLength(1);
});

test('importing again adds only what’s missing', async () => {
  await call('head', 'PATCH', '/projects/test-vault', { status: 'Broken' });
  const again = await importProjects(db, { projects: [vault, { ...vault, name: 'Other' }] });
  expect(again).toEqual({ added: 1, skipped: 1 });
  expect(await list()).toMatchObject([{ name: 'Other' }, { status: 'Broken' }]);
});
