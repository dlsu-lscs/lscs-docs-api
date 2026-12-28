import path from 'node:path';
import GithubSlugger from 'github-slugger';
import type { Nodes, Root } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

/** The block between the --- lines at the top of each page. */
const detailsSchema = z.strictObject({
  title: z.string().min(1),
  description: z.string().min(1),
  /** Shorter name for the sidebar. */
  label: z.string().optional(),
  order: z.number().default(100),
  version: z.string().optional(),
  edition: z.string().optional(),
  owner: z.string().optional(),
  original: z.url({ protocol: /^https$/ }).optional(),
  /** Who can open the page on the site. */
  access: z.enum(['tech', 'heads']).default('tech'),
});

export type Page = z.infer<typeof detailsSchema> & {
  /** Path inside docs/, such as "manuals/backend.md". */
  file: string;
  /** Address on the site, such as "/manuals/backend". */
  href: string;
  body: string;
};
export interface Section {
  id: string;
  heading: string;
  depth: number;
  text: string;
}

const addressOf = (file: string) => `/${file.replace(/\.md$/, '').replace(/(^|\/)index$/, '')}`;

/** Errors name the file and the detail, but never quote the page, because they get logged. */
export function parsePage(file: string, source: string): Page {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source.replaceAll('\r\n', '\n'));
  if (!match) throw new Error(`${file}: must start with its details between two --- lines`);
  let yaml: unknown;
  try {
    yaml = parseYaml(match[1] ?? '');
  } catch {
    throw new Error(`${file}: the details at the top aren’t valid YAML`);
  }
  const details = detailsSchema.safeParse(yaml);
  if (!details.success) {
    const names = details.error.issues.map((issue) =>
      issue.code === 'unrecognized_keys' ? `unknown ${issue.keys.join(', ')}` : issue.path[0],
    );
    throw new Error(`${file}: check these details: ${names.join(', ')}`);
  }
  return { ...details.data, file, href: addressOf(file), body: match[2] ?? '' };
}

/** Turns a link to another page's file, such as "./backend.md#data", into its address. */
export function resolveHref(file: string, href: string): string {
  const match = /^(?![a-z][a-z\d+.-]*:|\/|#)([^#]+\.md)(#.*)?$/i.exec(href);
  if (!match) return href;
  const target = path.posix.join(path.posix.dirname(file), match[1] ?? '');
  return `${addressOf(target)}${match[2] ?? ''}`;
}

const parseMarkdown = (body: string): Root => unified().use(remarkParse).use(remarkGfm).parse(body);

/** The words inside a Mermaid flowchart's boxes. */
const diagramLabels = (source: string) =>
  [...source.matchAll(/"([^"]*)"/g)]
    .map((match) => (match[1] ?? '').replaceAll(/<br\s*\/?>/g, ' '))
    .join(' ');

const INLINE = new Set(['paragraph', 'heading', 'tableCell', 'strong', 'emphasis', 'link']);

/** Readable text, with spaces between blocks and table cells so words don't run together. */
function plainText(node: Nodes): string {
  if (node.type === 'code') return node.lang === 'mermaid' ? diagramLabels(node.value) : node.value;
  if ('value' in node) return node.type === 'html' ? '' : node.value;
  if (node.type === 'break') return ' ';
  if (!('children' in node)) return '';
  return node.children.map(plainText).join(INLINE.has(node.type) ? '' : ' ');
}

/** Splits a page at its headings. The first section is the text before any heading. */
export function getSections(body: string): Section[] {
  const slugger = new GithubSlugger();
  const sections: Section[] = [{ id: '', heading: '', depth: 1, text: '' }];
  for (const node of parseMarkdown(body).children) {
    if (node.type === 'heading') {
      const heading = plainText(node);
      sections.push({ id: slugger.slug(heading), heading, depth: node.depth, text: '' });
    } else {
      const section = sections.at(-1);
      if (section) section.text = `${section.text} ${plainText(node)}`.trim();
    }
  }
  return sections;
}

const collect = <T>(node: Nodes, pick: (node: Nodes) => T[]): T[] => [
  ...pick(node),
  ...('children' in node ? node.children.flatMap((child) => collect(child, pick)) : []),
];

/** The site uses these for its own pages. */
export const RESERVED = ['/projects', '/sign-in'];

/** Broken links and raw HTML, which the site doesn't show. */
export function findProblems(files: Map<string, string>): string[] {
  const pages = [...files].map(([file, source]) => parsePage(file, source));
  const ids = new Map(pages.map((p) => [p.href, new Set(getSections(p.body).map((s) => s.id))]));
  return pages.flatMap((page) => {
    const root = parseMarkdown(page.body);
    const lines = (text = '') => text.split('\n').length;
    const above = lines(files.get(page.file)) - lines(page.body);
    const html = collect(root, (node) => (node.type === 'html' ? [node] : []));
    const links = collect(root, (node) =>
      node.type === 'link' || node.type === 'image' || node.type === 'definition' ? [node.url] : [],
    );
    return [
      ...html.map(
        (node) => `${page.file}:${above + (node.position?.start.line ?? 1)}: HTML isn’t shown`,
      ),
      ...links
        .filter((url) => !/^(https?|mailto):/.test(url))
        .filter((url) => {
          const [address, id] = resolveHref(page.file, url).split('#');
          if (address && RESERVED.includes(address.split('?')[0] ?? '')) return false;
          const target = ids.get(address || page.href);
          return !target || (id && !target.has(decodeURIComponent(id)));
        })
        .map((url) => `${page.file}: ${url} doesn’t lead anywhere`),
    ];
  });
}
