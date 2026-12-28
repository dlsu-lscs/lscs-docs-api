import { asc } from 'drizzle-orm';
import { afterAll, beforeEach, expect, test } from 'vitest';
import { people } from '../src/db/schema.ts';
import { loadActor } from '../src/features/people/actor.ts';
import { NeedsConfirmation, syncCore } from '../src/integrations/core.ts';
import { config, db, pool, reset } from './world.ts';

beforeEach(reset);
afterAll(() => pool.end());

// Shaped like Core's GET /members. Extra fields that must never be kept are added too.
const member = (name: string, values: object = {}) => ({
  id: '6a1f0c2e-0000-4000-8000-000000000000',
  full_name: `${name} Core`,
  email: `${name}@dlsu.edu.ph`,
  position_id: 'JO',
  committee_id: 'SI',
  division_id: 'TECH',
  positions: [],
  roles: ['officer'],
  student_id: '12345678',
  contact_number: '0917',
  ...values,
});
const head = (name = 'head', values: object = {}) =>
  member(name, { position_id: 'VP', roles: ['admin'], ...values });
const sync = (body: unknown, confirmed = false) =>
  syncCore(db, config, { confirmed, fetchFn: async () => Response.json(body) });
const active = async () =>
  (await db.query.people.findMany({ orderBy: asc(people.email) }))
    .filter((p) => p.active)
    .map((p) => p.email.split('@')[0]);
const isHead = async (name: string) =>
  (await loadActor(db, `${name}@dlsu.edu.ph`, new Date('2027-01-21T02:00:00Z')))?.isHead;

test('members are added, and people added by hand stay', async () => {
  await sync([member('ana'), head(), member('new')]);
  expect(await active()).toEqual(['ana', 'boss', 'head', 'new']);
  expect(JSON.stringify(await db.query.people.findMany())).not.toMatch(/12345678|0917|6a1f0c2e/);
});

test('heads come from Core’s roles, never from positions', async () => {
  await sync([
    member('ana', { position_id: 'VP' }), // a VP whose Core rules give no head role
    head('head', { position_id: 'AVP' }),
    member('evp', { position_id: 'EVP', committee_id: 'CORE', roles: ['admin'] }),
    member('avp', { position_id: 'AVP', roles: ['officer', 'head'] }), // "head" isn't the write role
  ]);
  expect(await isHead('ana')).toBe(false);
  expect(await isHead('head')).toBe(true);
  expect(await isHead('evp')).toBe(true);
  expect(await isHead('avp')).toBe(false);
  expect(await isHead('boss')).toBe(true); // added by hand, until a date
});

test('people without an LSCS Docs role, and other email addresses, are left out', async () => {
  await sync([
    member('ana'),
    head(),
    member('other', { committee_id: 'FIN', roles: [] }),
    member('x', { email: 'x@gmail.com' }),
  ]);
  expect(await active()).toEqual(['ana', 'boss', 'head']);
});

test('someone who loses their role in Core loses access', async () => {
  await sync([member('ana'), head(), member('cara'), member('dan'), member('eve')]);
  await sync([member('ana'), head(), member('cara'), member('dan', { roles: [] }), member('eve')]);
  expect(await active()).toEqual(['ana', 'boss', 'cara', 'eve', 'head']);
});

test('a large drop has to be confirmed', async () => {
  await expect(sync([head('ana')])).rejects.toThrow(NeedsConfirmation);
  expect(await active()).toEqual(['ana', 'boss', 'head']);
  await sync([head('ana')], true);
  expect(await active()).toEqual(['ana', 'boss']);
});

test.each([
  ['nobody', []],
  ['nobody with a role', [member('ana', { roles: [] }), head('head', { roles: [] })]],
  ['nobody with the admin role', [member('ana'), member('head')]],
])('an answer with %s changes nothing', async (_name, body) => {
  await expect(sync(body, true)).rejects.toThrow('nothing was changed');
  expect(await active()).toEqual(['ana', 'boss', 'head']);
  expect(await isHead('head')).toBe(true);
});

test('an odd answer changes nothing, and the error doesn’t quote it', async () => {
  await expect(sync([{ email: 'ana@dlsu.edu.ph' }], true)).rejects.toThrow(/^(?!.*ana@).*$/);
  expect(await active()).toEqual(['ana', 'boss', 'head']);
});
