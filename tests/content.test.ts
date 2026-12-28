import { generateKeyPairSync } from 'node:crypto';
import { expect, test } from 'vitest';
import { createLibrary } from '../src/features/content/library.ts';
import { excerpt } from '../src/features/search.ts';
import { findProblems, getSections, parsePage, resolveHref } from '../src/features/content/page.ts';
import { folderSource, githubSource, readRepoFile } from '../src/features/content/sources.ts';
import { createStore } from '../src/features/content/store.ts';
import { SAMPLE_CONTENT } from '../src/config.ts';
import { page } from './world.ts';

const member = { name: 'Ana', isHead: false };
const head = { name: 'Head', isHead: true };

test('a page address comes from its file name', () => {
  expect(parsePage('manuals/backend.md', page()).href).toBe('/manuals/backend');
  expect(parsePage('index.md', page()).href).toBe('/');
  expect(parsePage('manuals/index.md', page()).href).toBe('/manuals');
});

test.each([
  ['no details', '# Secret text'],
  ['a missing detail', '---\ntitle: Secret text\n---\n'],
  ['a misspelled detail', page('Secret text', 'acess: heads')],
  ['an unknown access level', page('', 'access: Secret text')],
  ['details that aren’t YAML', '---\ntitle: "Secret text\n---\n'],
])('a page with %s is refused by name, without quoting it', (_name, source) => {
  let message = '';
  try {
    parsePage('a.md', source);
  } catch (error) {
    message = String(error);
  }
  expect(message).toContain('a.md');
  expect(message).not.toContain('Secret');
});

test('links between files become page addresses, and other links stay as they are', () => {
  const from = 'manuals/backend.md';
  expect(resolveHref(from, './frontend.md')).toBe('/manuals/frontend');
  expect(resolveHref(from, '../index.md')).toBe('/');
  expect(resolveHref(from, 'frontend.md#speed')).toBe('/manuals/frontend#speed');
  expect(resolveHref(from, '#speed')).toBe('#speed');
  expect(resolveHref(from, 'https://example.com/a.md')).toBe('https://example.com/a.md');
});

test('sections keep table cells apart, read diagrams as words, and have different ids', () => {
  const body =
    '## A\n\n| x | y |\n| - | - |\n| one | **two** |\n\n```mermaid\nflowchart LR\n  A["PR<br/>READY"]\n```\n\n## A';
  const sections = getSections(body);
  expect(sections[1]?.text).toBe('x y one two PR READY');
  expect(sections.map(({ id }) => id)).toEqual(['', 'a', 'a-1']);
});

test('the check finds broken links and HTML', () => {
  const files = new Map([
    [
      'a.md',
      page(
        '[ok](./b.md#here) [bad](./c.md) [bad](./b.md#gone) [ok](https://x.test) [ok](/projects?project=x)',
      ),
    ],
    ['b.md', page('## Here\n\n<b>hi</b>')],
  ]);
  const problems = findProblems(files);
  expect(problems).toHaveLength(4);
  expect(problems.join()).toMatch(/c\.md.*b\.md#gone.*b\.md:7.*b\.md:7/);
});

test('a heads-only page is hidden from members in the list, by address, and in search', () => {
  const library = createLibrary(
    new Map([
      ['open.md', page('apple')],
      ['closed.md', page('pineapple', 'access: heads')],
    ]),
  );
  expect(library.list(member).map((p) => p.href)).toEqual(['/open']);
  expect(library.find(member, '/closed')).toBeUndefined();
  expect(library.search(member, 'pineapple')).toEqual([]);
  expect(library.search(member, 'pineaple')).toEqual([]);

  expect(library.list(head)).toHaveLength(2);
  expect(library.find(head, '/closed')?.body).toContain('pineapple');
  expect(library.search(head, 'pineapple')[0]?.href).toBe('/closed');
});

test('a page can’t take the address of the project list', () => {
  expect(() => createLibrary(new Map([['projects.md', page()]]))).toThrow('taken');
});

test('two files can’t have the same address', () => {
  const files = new Map([
    ['a.md', page()],
    ['a/index.md', page()],
  ]);
  expect(() => createLibrary(files)).toThrow('same address');
});

test('search puts headings first, forgives small typos, and shows the matching words', async () => {
  const library = createLibrary(await folderSource(SAMPLE_CONTENT).read());
  expect(library.search(member, 'rollback')[0]?.href).toBe('/manuals/release#rollback');
  expect(library.search(member, 'rollbak')[0]?.href).toBe('/manuals/release#rollback');
  expect(library.search(member, 'zzzzqqqq')).toEqual([]);
  const text = `${'word '.repeat(60)}rollback ${'word '.repeat(60)}`;
  expect(excerpt(text, 'rollback')).toMatch(/^….*rollback.*…$/);
});

test('a bad update keeps the last good pages, and is logged once', async () => {
  let files = new Map([['a.md', page('first')]]);
  const problems: string[] = [];
  const store = createStore({ everyMs: 1, read: async () => files }, (p) => problems.push(p));
  expect(store.current()).toBeUndefined();
  await store.refresh();
  files = new Map([['a.md', 'broken']]);
  await store.refresh();
  await store.refresh();
  expect(store.current()?.find(member, '/a')?.body).toContain('first');
  expect(problems).toHaveLength(1);
  files = new Map([['a.md', page('second')]]);
  await store.refresh();
  expect(store.current()?.find(member, '/a')?.body).toContain('second');
});

test('GitHub pages are read from docs/ only, and unchanged files aren’t downloaded again', async () => {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const blobs: Record<string, string> = { s1: page('one'), s2: page('two') };
  let tree = [
    { path: 'README.md', type: 'blob', sha: 's0' },
    { path: 'docs', type: 'tree', sha: 't1' },
    { path: 'docs/manuals/a.md', type: 'blob', sha: 's1' },
    { path: 'docs/picture.png', type: 'blob', sha: 's9' },
  ];
  const calls: string[] = [];
  const fetchFn = (async (input: string | URL | Request) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    calls.push(pathname);
    const sha = pathname.split('/').at(-1) ?? '';
    const answer = pathname.endsWith('/installation')
      ? { id: 7 }
      : pathname.endsWith('/access_tokens')
        ? {
            token: 'made-up',
            expires_at: new Date(Date.now() + 3_600_000).toISOString(),
            permissions: { contents: 'read' },
            repository_selection: 'selected',
          }
        : pathname.includes('/git/trees/')
          ? { truncated: false, tree }
          : { encoding: 'base64', content: Buffer.from(blobs[sha] ?? '').toString('base64') };
    return Response.json(answer, { status: pathname.endsWith('/access_tokens') ? 201 : 200 });
  }) as typeof fetch;
  const source = githubSource(
    {
      CONTENT_REPO: 'org/content',
      CONTENT_BRANCH: 'main',
      GITHUB_APP_ID: '1',
      GITHUB_APP_PRIVATE_KEY: privateKey,
    },
    fetchFn,
  );
  expect([...(await source.read())]).toEqual([['manuals/a.md', page('one')]]);
  tree = [...tree, { path: 'docs/b.md', type: 'blob', sha: 's2' }];
  expect([...(await source.read()).keys()]).toEqual(['manuals/a.md', 'b.md']);
  expect(calls.filter((path) => path.includes('/git/blobs/'))).toEqual([
    '/repos/org/content/git/blobs/s1',
    '/repos/org/content/git/blobs/s2',
  ]);
});

test('one file can be read from the content repo, from its branch', async () => {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const asked: string[] = [];
  const fetchFn = (async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    asked.push(url.pathname + url.search);
    const answer = url.pathname.endsWith('/installation')
      ? { id: 7 }
      : url.pathname.endsWith('/access_tokens')
        ? {
            token: 'made-up',
            expires_at: new Date(Date.now() + 3_600_000).toISOString(),
            permissions: { contents: 'read' },
            repository_selection: 'selected',
          }
        : { encoding: 'base64', content: Buffer.from('projects: []\n').toString('base64') };
    return Response.json(answer, { status: url.pathname.endsWith('/access_tokens') ? 201 : 200 });
  }) as typeof fetch;
  const config = {
    CONTENT_REPO: 'org/content',
    CONTENT_BRANCH: 'main',
    GITHUB_APP_ID: '1',
    GITHUB_APP_PRIVATE_KEY: privateKey,
  };
  expect(await readRepoFile(config, 'projects.yaml', fetchFn)).toBe('projects: []\n');
  expect(asked.at(-1)).toBe('/repos/org/content/contents/projects.yaml?ref=main');
});
