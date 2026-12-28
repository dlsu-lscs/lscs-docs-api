import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { App, Octokit } from 'octokit';
import { z } from 'zod';
import type { Config } from '../../config.ts';
import { withTimeout, type Fetch } from '../../integrations/http.ts';
import type { Files } from './library.ts';

export interface Source {
  read: () => Promise<Files>;
  /** How often to look for changes. */
  everyMs: number;
}

/** A folder on this computer, for local work. Pages are in its docs/ folder. */
export function folderSource(dir: string): Source {
  const docs = path.join(dir, 'docs');
  return {
    everyMs: 1000,
    async read() {
      const names = (await readdir(docs, { recursive: true })).filter((n) => n.endsWith('.md'));
      const entries = names.map(
        async (name) =>
          [name.split(path.sep).join('/'), await readFile(path.join(docs, name), 'utf8')] as const,
      );
      return new Map(await Promise.all(entries));
    },
  };
}

const treeSchema = z.object({
  truncated: z.boolean(),
  tree: z.array(z.object({ path: z.string(), type: z.string(), sha: z.string() })),
});
const blobSchema = z.object({ content: z.string(), encoding: z.literal('base64') });

type RepoConfig = Pick<
  Config,
  'CONTENT_REPO' | 'CONTENT_BRANCH' | 'GITHUB_APP_ID' | 'GITHUB_APP_PRIVATE_KEY'
>;

const appFor = (config: RepoConfig, fetchFn: Fetch) =>
  new App({
    appId: config.GITHUB_APP_ID,
    privateKey: config.GITHUB_APP_PRIVATE_KEY,
    // Covers every call the app makes, including the ones that fetch its access tokens.
    Octokit: Octokit.defaults({ request: { fetch: withTimeout(fetchFn) } }),
  });

/** One file from the content repo, such as projects.yaml, read through the same GitHub App. */
export async function readRepoFile(config: RepoConfig, path: string, fetchFn: Fetch = fetch) {
  const [owner = '', repo = ''] = config.CONTENT_REPO.split('/');
  const app = appFor(config, fetchFn);
  const { data } = await app.octokit.request('GET /repos/{owner}/{repo}/installation', {
    owner,
    repo,
  });
  const octokit = await app.getInstallationOctokit(data.id);
  const answer = await octokit.request('GET /repos/{owner}/{repo}/contents/{path}', {
    owner,
    repo,
    path,
    ref: config.CONTENT_BRANCH,
  });
  return Buffer.from(blobSchema.parse(answer.data).content, 'base64').toString('utf8');
}

/** The private content repo, read through a GitHub App. Nothing is written to disk. */
export function githubSource(config: RepoConfig, fetchFn: Fetch = fetch): Source {
  const [owner = '', repo = ''] = config.CONTENT_REPO.split('/');
  const app = appFor(config, fetchFn);
  let octokit: Octokit | undefined;
  /** A file's sha changes with its content, so unchanged files aren't downloaded again. */
  let downloaded = new Map<string, string>();

  return {
    everyMs: 60_000,
    async read() {
      if (!octokit) {
        const { data } = await app.octokit.request('GET /repos/{owner}/{repo}/installation', {
          owner,
          repo,
        });
        octokit = await app.getInstallationOctokit(data.id);
      }
      const client = octokit;
      const answer = await client.request('GET /repos/{owner}/{repo}/git/trees/{tree_sha}', {
        owner,
        repo,
        tree_sha: config.CONTENT_BRANCH,
        recursive: '1',
      });
      const { tree, truncated } = treeSchema.parse(answer.data);
      if (truncated) throw new Error('The content repo is too large to read in one go');
      const latest = new Map<string, string>();
      const files: Files = new Map();
      for (const item of tree) {
        const name = /^docs\/(.+\.md)$/.exec(item.path)?.[1];
        if (item.type !== 'blob' || !name) continue;
        let text = downloaded.get(item.sha);
        if (text === undefined) {
          const blob = await client.request('GET /repos/{owner}/{repo}/git/blobs/{file_sha}', {
            owner,
            repo,
            file_sha: item.sha,
          });
          text = Buffer.from(blobSchema.parse(blob.data).content, 'base64').toString('utf8');
        }
        latest.set(item.sha, text);
        files.set(name, text);
      }
      downloaded = latest;
      return files;
    },
  };
}

export const createSource = (config: Config) =>
  config.CONTENT_REPO ? githubSource(config) : folderSource(config.CONTENT_DIR);
