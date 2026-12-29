import { fromNodeHeaders } from 'better-auth/node';
import { createApp } from './app.ts';
import { createAuth } from './auth.ts';
import { loadConfig } from './config.ts';
import { connect } from './db/client.ts';
import { createSource } from './features/content/sources.ts';
import { createStore } from './features/content/store.ts';
import { createCoreCheck } from './integrations/core-check.ts';
import { forgetUnconfirmed } from './features/people/forget.ts';

const DAY = 86_400_000;
const logError = (where: string, error: unknown) =>
  console.error(
    JSON.stringify({ level: 'error', where, error: error instanceof Error ? error.message : '' }),
  );

const config = loadConfig();
const { db, pool } = connect(config.DATABASE_URL);
// Without a listener, a dropped idle connection would stop the whole app.
pool.on('error', (error) => logError('database pool', error));
// Only our own messages are logged, because a database error's message can hold member data.
const checkWithCore = createCoreCheck(db, config, {
  onError: (error) =>
    logError('core check', (error as { query?: unknown }).query ? undefined : error),
});
const auth = createAuth(config, db, checkWithCore);
const store = createStore(createSource(config));
await store.start();

const app = createApp({
  config,
  db,
  store,
  auth,
  emailOf: async (req) =>
    (await auth.api.getSession({ headers: fromNodeHeaders(req.headers) }))?.user.email ?? null,
  checkWithCore,
});
const server = app.listen(config.PORT, (error) => {
  if (error) throw error;
  console.log(JSON.stringify({ level: 'info', message: 'API is running', port: config.PORT }));
});

// LSCS Core is asked about each person as they use the site, not for everyone at once. Once a
// day, people it hasn't confirmed in a while are forgotten.
let cleaning: Promise<void> = Promise.resolve();
const cleanUp = () => {
  cleaning = forgetUnconfirmed(db, new Date()).then(
    (count) => {
      if (count > 0)
        console.log(JSON.stringify({ level: 'info', message: 'Forgot people', count }));
    },
    // A database error's message can hold member data, so only our own messages are logged.
    (error: unknown) =>
      logError('forget people', (error as { query?: unknown }).query ? undefined : error),
  );
};
const timer = config.CORE_API_URL ? setInterval(cleanUp, DAY) : undefined;
if (timer) cleanUp();

let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    store.stop();
    // Finish what's in progress, then close. Give up after 10 seconds.
    setTimeout(() => process.exit(1), 10_000).unref();
    server.close(() => {
      void cleaning.then(() => pool.end()).then(() => process.exit(0));
    });
  });
}
