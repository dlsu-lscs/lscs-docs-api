import MiniSearch from 'minisearch';

/** One section of a page, or one project. The id is its address. */
export interface Entry {
  id: string;
  title: string;
  heading: string;
  text: string;
}
export interface Match {
  href: string;
  page: string;
  heading: string;
  excerpt: string;
  score: number;
}

export function createIndex<T extends Entry>(entries: T[]) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const index = new MiniSearch({
    fields: ['title', 'heading', 'text'],
    searchOptions: {
      boost: { heading: 4, title: 2 },
      prefix: true,
      fuzzy: (term) => (term.length > 4 ? 0.2 : false),
      combineWith: 'AND',
    },
  });
  index.addAll(entries);
  /** `allowed` decides which entries this reader may know about. */
  return (query: string, allowed: (entry: T) => boolean = () => true): Match[] =>
    index.search(query).flatMap(({ id, score }) => {
      const entry = byId.get(id as string);
      if (!entry || !allowed(entry)) return [];
      const { title, heading, text } = entry;
      return { href: entry.id, page: title, heading, excerpt: excerpt(text, query), score };
    });
}

/** The best matches from every index, without their scores. */
export const best = (matches: Match[], limit = 12) =>
  matches
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ href, page, heading, excerpt }) => ({ href, page, heading, excerpt }));

/** A short piece of the text around the first matching word. */
export function excerpt(text: string, query: string, length = 140): string {
  const lower = text.toLowerCase();
  const found = query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => lower.indexOf(word))
    .filter((at) => at >= 0);
  const at = found.length ? Math.min(...found) : 0;
  const start = at > 40 ? text.lastIndexOf(' ', at - 40) + 1 : 0;
  const piece = text.slice(start, start + length);
  return `${start > 0 ? '…' : ''}${piece}${start + length < text.length ? '…' : ''}`;
}
