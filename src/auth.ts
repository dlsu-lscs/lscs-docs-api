import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import type { Config } from './config.ts';
import type { Database } from './db/client.ts';
import * as schema from './db/schema.ts';
import { findMember } from './features/people/actor.ts';
import { noCoreCheck, type CoreCheck } from './integrations/core-check.ts';

/** Differs from the dashboard's, so both can be open on localhost at once. */
export const COOKIE_PREFIX = 'lscs-docs';

export function createAuth(config: Config, db: Database, checkWithCore = noCoreCheck) {
  return betterAuth({
    appName: 'LSCS Docs',
    baseURL: config.BETTER_AUTH_URL,
    basePath: '/api/auth',
    secret: config.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, { provider: 'pg', schema, transaction: true }),
    socialProviders: {
      google: {
        clientId: config.GOOGLE_CLIENT_ID,
        clientSecret: config.GOOGLE_CLIENT_SECRET,
        hd: 'dlsu.edu.ph',
        prompt: 'select_account',
      },
    },
    session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 },
    // The check is on by default, except in tests, where it has to be on to be tested.
    advanced: { cookiePrefix: COOKIE_PREFIX, disableOriginCheck: false },
    telemetry: { enabled: false },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            await requireMember(db, user, checkWithCore);
          },
        },
      },
    },
  });
}
export type Auth = ReturnType<typeof createAuth>;

/**
 * Google proves who someone is. LSCS Core decides whether they get in, so it's asked first:
 * someone given a role there today can sign in without waiting for the hourly sync.
 */
export async function requireMember(
  db: Database,
  user: { email: string; emailVerified: boolean },
  checkWithCore: CoreCheck = noCoreCheck,
) {
  if (!user.emailVerified) throw new APIError('FORBIDDEN', { message: 'not_a_member' });
  await checkWithCore(user.email, new Date());
  if (await findMember(db, user.email)) return;
  throw new APIError('FORBIDDEN', { message: 'not_a_member' });
}
