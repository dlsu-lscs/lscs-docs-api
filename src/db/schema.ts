import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const instant = () => timestamp({ withTimezone: true });
const createdAt = () => instant().notNull().defaultNow();

/** Synced from LSCS Core by email. No student IDs or contact details are stored. */
export const people = pgTable(
  'people',
  {
    id: uuid().primaryKey().defaultRandom(),
    email: text().notNull().unique(),
    fullName: text().notNull(),
    active: boolean().notNull().default(true),
    /** Core's position code, such as VP. Shown only: access comes from roles. */
    positionCode: text().notNull().default(''),
    /** LSCS Core gives them the admin role in LSCS Docs, so they can write. */
    head: boolean().notNull().default(false),
    /** Makes someone added by hand a head until this date. */
    headUntil: date({ mode: 'string' }),
    /** When LSCS Core last answered for them. Their access is asked again after a few minutes. */
    checkedAt: instant(),
    /** Added by hand. The Core sync leaves them alone until Core lists them too. */
    manual: boolean().notNull().default(false),
  },
  (t) => [check('people_email_lower', sql`${t.email} = lower(${t.email})`)],
);

export const STATUSES = [
  'Live',
  'Ongoing',
  'Broken',
  'On hold',
  'Experimental',
  'Unclear',
  'Finished',
  'Replaced',
  'Archived',
  'Never started',
] as const;
export const TYPES = [
  'App',
  'Website',
  'Service',
  'Developer tool',
  'Infrastructure',
  'Event',
  'Training',
  'Unknown',
] as const;

export const projects = pgTable(
  'projects',
  {
    id: uuid().primaryKey().defaultRandom(),
    slug: text().notNull().unique(),
    name: text().notNull(),
    status: text({ enum: STATUSES }).notNull(),
    type: text({ enum: TYPES }).notNull(),
    description: text().notNull(),
    owner: text(),
    link: text(),
    repos: text().array().notNull().default([]),
    privateRepos: text().array().notNull().default([]),
    notes: text(),
    /** Empty until someone changes it on the site. */
    changedBy: text(),
    changedAt: instant(),
  },
  (t) => [uniqueIndex('projects_name').on(sql`lower(${t.name})`)],
);

// --- Better Auth ----------------------------------------------------------
// Names and columns are the ones Better Auth expects.

export const user = pgTable('user', {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean().notNull().default(false),
  image: text(),
  createdAt: createdAt(),
  updatedAt: createdAt(),
});

export const session = pgTable('session', {
  id: text().primaryKey(),
  expiresAt: instant().notNull(),
  token: text().notNull().unique(),
  createdAt: createdAt(),
  updatedAt: createdAt(),
  ipAddress: text(),
  userAgent: text(),
  userId: text()
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
});

export const account = pgTable('account', {
  id: text().primaryKey(),
  accountId: text().notNull(),
  providerId: text().notNull(),
  userId: text()
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text(),
  refreshToken: text(),
  idToken: text(),
  accessTokenExpiresAt: instant(),
  refreshTokenExpiresAt: instant(),
  scope: text(),
  password: text(),
  createdAt: createdAt(),
  updatedAt: createdAt(),
});

export const verification = pgTable('verification', {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: instant().notNull(),
  createdAt: createdAt(),
  updatedAt: createdAt(),
});
