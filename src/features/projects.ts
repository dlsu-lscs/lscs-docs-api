import GithubSlugger, { slug as slugOf } from 'github-slugger';
import { asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.ts';
import { projects, STATUSES, TYPES } from '../db/schema.ts';
import { AppError, notFound } from '../http/errors.ts';
import { createIndex } from './search.ts';
import type { Actor } from './people/actor.ts';

const line = (max: number) => z.string().trim().max(max);
/** An empty box on the form clears the detail. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? null : value), schema.nullable());
const repos = z.array(z.string().regex(/^[\w.-]{1,100}$/)).max(30);

const details = {
  name: line(100).min(1),
  status: z.enum(STATUSES),
  type: z.enum(TYPES),
  description: line(300).min(1),
  /** A role, not a person, so it survives turnover. */
  owner: optional(line(100)),
  link: optional(z.url({ protocol: /^https$/ }).max(500)),
  repos,
  /** Listed for members, and marked as private. */
  privateRepos: repos,
  notes: optional(line(1000)),
};
export const newProject = z.strictObject({
  ...details,
  owner: details.owner.default(null),
  link: details.link.default(null),
  repos: repos.default([]),
  privateRepos: repos.default([]),
  notes: details.notes.default(null),
});
/** Only what's sent is changed, so two heads editing different details don't undo each other. */
export const projectChanges = z.strictObject(details).partial();

const shown = {
  slug: projects.slug,
  name: projects.name,
  status: projects.status,
  type: projects.type,
  description: projects.description,
  owner: projects.owner,
  link: projects.link,
  repos: projects.repos,
  privateRepos: projects.privateRepos,
  notes: projects.notes,
  changedBy: projects.changedBy,
  changedAt: projects.changedAt,
};

/** Every member can see every project, including the names of private repos. */
export const listProjects = (db: Db) =>
  db
    .select(shown)
    .from(projects)
    .orderBy(asc(sql`lower(${projects.name})`));

function requireHead(actor: Actor) {
  if (!actor.isHead) throw new AppError(403, 'Only heads can change projects.');
}

const taken = (error: unknown): never => {
  if ((error as { cause?: { code?: string } }).cause?.code === '23505') {
    throw new AppError(409, 'A project already has that name, or used to.');
  }
  throw error;
};

export async function addProject(
  db: Db,
  actor: Actor,
  input: z.output<typeof newProject>,
  now: Date,
) {
  requireHead(actor);
  const slug = slugOf(input.name);
  if (!slug) throw new AppError(400, 'The name needs at least one letter or number.');
  const [added] = await db
    .insert(projects)
    .values({ ...input, slug, changedBy: actor.name, changedAt: now })
    .returning(shown)
    .catch(taken);
  return added;
}

/** The address stays the same when a project is renamed, so links to it keep working. */
export async function changeProject(
  db: Db,
  actor: Actor,
  slug: string,
  changes: z.output<typeof projectChanges>,
  now: Date,
) {
  requireHead(actor);
  const [changed] = await db
    .update(projects)
    .set({ ...changes, changedBy: actor.name, changedAt: now })
    .where(eq(projects.slug, slug))
    .returning(shown)
    .catch(taken);
  if (!changed) throw notFound();
  return changed;
}

/** Adds the projects that aren't there yet. Never changes one that is. */
export async function importProjects(db: Db, list: unknown) {
  const slugger = new GithubSlugger();
  const rows = z
    .strictObject({ projects: z.array(newProject).min(1) })
    .parse(list)
    .projects.map((project) => ({ ...project, slug: slugger.slug(project.name) }));
  const added = await db
    .insert(projects)
    .values(rows)
    .onConflictDoNothing()
    .returning({ id: projects.id });
  return { added: added.length, skipped: rows.length - added.length };
}

/** There are few enough projects to index them on each search, so results are never out of date. */
export async function searchProjects(db: Db, query: string) {
  const all = await listProjects(db);
  return createIndex(
    all.map((p) => ({
      id: `/projects?project=${p.slug}`,
      title: 'Projects',
      heading: p.name,
      text: [p.description, p.status, p.type, p.owner, ...p.repos, ...p.privateRepos, p.notes]
        .filter(Boolean)
        .join(' · '),
    })),
  )(query);
}
