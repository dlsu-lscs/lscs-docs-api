import { createLibrary, type Files, type Library } from './library.ts';
import type { Source } from './sources.ts';

const same = (a: Files | undefined, b: Files) =>
  a?.size === b.size && [...b].every(([name, text]) => a.get(name) === text);

/** Keeps the pages in memory. If an update can't be used, the last good pages stay up. */
export function createStore(source: Source, log: (problem: string) => void = logProblem) {
  let library: Library | undefined;
  let files: Files | undefined;
  let problem = '';
  let timer: NodeJS.Timeout | undefined;

  const refresh = async () => {
    try {
      const latest = await source.read();
      if (latest.size === 0) throw new Error('There are no pages in docs/');
      if (!same(files, latest)) {
        library = createLibrary(latest);
        files = latest;
      }
      problem = '';
    } catch (error) {
      const message = describe(error);
      // The same problem is logged once, not on every try.
      if (message !== problem) log(message);
      problem = message;
    }
  };
  return {
    current: () => library,
    refresh,
    async start() {
      await refresh();
      const next = () => {
        timer = setTimeout(() => void refresh().then(next), source.everyMs);
      };
      next();
    },
    stop: () => clearTimeout(timer),
  };
}
export type Store = ReturnType<typeof createStore>;

/** GitHub's errors carry the whole request, so only the status is kept. */
function describe(error: unknown): string {
  const status = (error as { status?: unknown }).status;
  if (typeof status === 'number') {
    return `GitHub answered ${status}. Check that the app is installed on the content repo.`;
  }
  return error instanceof Error ? error.message : 'Unknown problem';
}

const logProblem = (problem: string) =>
  console.error(JSON.stringify({ level: 'error', where: 'content', problem }));
