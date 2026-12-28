import type { Actor } from '../people/actor.ts';
import { createIndex } from '../search.ts';
import { getSections, parsePage, RESERVED, type Page } from './page.ts';

/** File names inside docs/, and their text. */
export type Files = Map<string, string>;

/**
 * Every page, with one way in: what the reader may open is decided here and nowhere else.
 * A page someone can't open looks the same as one that doesn't exist.
 */
export function createLibrary(files: Files) {
  const pages = [...files]
    .map(([file, source]) => parsePage(file, source))
    .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
  const byHref = new Map<string, Page>();
  for (const page of pages) {
    if (RESERVED.includes(page.href)) throw new Error(`${page.file}: that address is taken`);
    const other = byHref.get(page.href);
    if (other) throw new Error(`${page.file} and ${other.file} have the same address`);
    byHref.set(page.href, page);
  }

  const search = createIndex(
    pages.flatMap((page) =>
      getSections(page.body)
        .filter(({ id, text }) => id || text)
        .map(({ id, heading, text }) => ({
          id: id ? `${page.href}#${id}` : page.href,
          title: page.title,
          heading,
          text,
          access: page.access,
        })),
    ),
  );

  const canOpen = <T extends Pick<Page, 'access'>>(actor: Actor, item: T | undefined): item is T =>
    item !== undefined && (item.access === 'tech' || actor.isHead);

  return {
    /** Sidebar order. */
    list: (actor: Actor) =>
      pages
        .filter((page) => canOpen(actor, page))
        .map(({ href, label, title, access }) => ({ href, label: label ?? title, access })),

    find(actor: Actor, href: string) {
      const page = byHref.get(href);
      if (!canOpen(actor, page)) return undefined;
      const headings = getSections(page.body)
        .filter(({ id }) => id)
        .map(({ id, heading, depth }) => ({ id, text: heading, depth }));
      return { ...page, headings };
    },

    search: (actor: Actor, query: string) => search(query, (section) => canOpen(actor, section)),
  };
}
export type Library = ReturnType<typeof createLibrary>;
