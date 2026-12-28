import { randomUUID } from 'node:crypto';
import { toNodeHandler } from 'better-auth/node';
import { sql } from 'drizzle-orm';
import express, { type Request } from 'express';
import { z } from 'zod';
import type { Auth } from './auth.ts';
import type { Config } from './config.ts';
import type { Database } from './db/client.ts';
import type { Library } from './features/content/library.ts';
import type { Store } from './features/content/store.ts';
import {
  addProject,
  changeProject,
  listProjects,
  newProject,
  projectChanges,
  searchProjects,
} from './features/projects.ts';
import { best } from './features/search.ts';
import { loadActor, type Actor } from './features/people/actor.ts';
import { noCoreCheck, type CoreCheck } from './integrations/core-check.ts';
import { AppError, errorHandler, notFound } from './http/errors.ts';

export interface AppDeps {
  config: Config;
  db: Database;
  store: Pick<Store, 'current'>;
  auth: Auth;
  /** The verified email of whoever is making the request, taken only from their session. */
  emailOf: (req: Request) => Promise<string | null>;
  /** Asks LSCS Core again about someone whose access hasn't been checked for a few minutes. */
  checkWithCore?: CoreCheck;
  now?: () => Date;
}

const pageQuery = z.object({ path: z.string().startsWith('/').max(300) });
const searchQuery = z.object({ q: z.string().trim().min(1).max(200) });

export function createApp({
  config,
  db,
  store,
  auth,
  emailOf,
  checkWithCore = noCoreCheck,
  now = () => new Date(),
}: AppDeps) {
  const app = express();
  app.disable('x-powered-by');
  // Traefik is the one proxy in front of this app.
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.locals.requestId = randomUUID();
    res.set({ 'x-request-id': res.locals.requestId, 'cache-control': 'no-store' });
    next();
  });

  app.get('/api/v1/health/live', (_req, res) => void res.json({ ok: true }));
  app.get('/api/v1/health/ready', async (_req, res) => {
    await db.execute(sql`select 1`);
    if (!store.current()) throw new AppError(503, 'The pages haven’t loaded yet.');
    res.json({ ok: true });
  });
  app.all('/api/auth/*splat', toNodeHandler(auth));

  app.use(express.json({ limit: '100kb' }));
  // Cookies are sent by the browser on their own, so changes must come from our own pages.
  app.use((req, _res, next) => {
    const origin = req.get('origin');
    const safe = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (!safe && origin && origin !== new URL(config.BETTER_AUTH_URL).origin) {
      throw new AppError(403, 'Changes have to come from the LSCS Docs site.');
    }
    next();
  });

  const api = express.Router();
  type Handler = (ctx: { actor: Actor; req: Request; now: Date }) => unknown;
  /** Every route below requires an active member, checked again on each request. */
  const route = (method: 'get' | 'post' | 'patch', path: string, handler: Handler) =>
    api[method](path, async (req, res) => {
      const at = now();
      const email = await emailOf(req);
      if (!email) throw new AppError(401, 'Please sign in.');
      await checkWithCore(email, at);
      const actor = await loadActor(db, email, at);
      if (!actor) throw new AppError(403, 'This account isn’t an active member.');
      res.json(await handler({ actor, req, now: at }));
    });
  const pages = (): Library => {
    const library = store.current();
    if (!library) throw new AppError(503, 'The docs are still loading. Please try again.');
    return library;
  };

  route('get', '/me', ({ actor }) => actor);
  route('get', '/pages', ({ actor }) => pages().list(actor));
  route('get', '/page', ({ actor, req }) => {
    const page = pages().find(actor, pageQuery.parse(req.query).path);
    if (!page) throw notFound();
    return page;
  });
  route('get', '/search', async ({ actor, req }) => {
    const { q } = searchQuery.parse(req.query);
    return best([...pages().search(actor, q), ...(await searchProjects(db, q))]);
  });

  route('get', '/projects', () => listProjects(db));
  route('post', '/projects', ({ actor, req, now }) =>
    addProject(db, actor, newProject.parse(req.body), now),
  );
  route('patch', '/projects/:slug', ({ actor, req, now }) =>
    changeProject(db, actor, String(req.params.slug), projectChanges.parse(req.body), now),
  );

  app.use('/api/v1', api);
  app.use(() => {
    throw notFound();
  });
  app.use(errorHandler);
  return app;
}
