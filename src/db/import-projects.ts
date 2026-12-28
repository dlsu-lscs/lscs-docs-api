// Adds the projects in a YAML file that aren't on the site yet. Never changes one that is.
// npm run projects:import -- ../lscs-docs-content/projects.yaml
// On the server, where the content repo isn't on disk, read it through the GitHub App instead:
// node src/db/import-projects.ts --from-content-repo
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { loadConfig } from '../config.ts';
import { readRepoFile } from '../features/content/sources.ts';
import { importProjects } from '../features/projects.ts';
import { connect } from './client.ts';

const file = process.argv[2];
if (!file) throw new Error('Give the path to a YAML file, or --from-content-repo.');
const config = loadConfig();
if (file === '--from-content-repo' && !config.CONTENT_REPO)
  throw new Error('Set CONTENT_REPO first.');
const text =
  file === '--from-content-repo'
    ? await readRepoFile(config, 'projects.yaml')
    : await readFile(file, 'utf8');
const { db, pool } = connect(config.DATABASE_URL);
try {
  const { added, skipped } = await importProjects(db, parse(text));
  console.log(`Added ${added} projects. ${skipped} were already there.`);
} finally {
  await pool.end();
}
