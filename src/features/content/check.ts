// Checks a content folder: page details, links between pages, and raw HTML.
// npm run content:check                               checks sample-content
// npm run content:check -- ../lscs-docs-content
import { SAMPLE_CONTENT } from '../../config.ts';
import { createLibrary } from './library.ts';
import { findProblems } from './page.ts';
import { folderSource } from './sources.ts';

const files = await folderSource(process.argv[2] ?? SAMPLE_CONTENT).read();
createLibrary(files);
const problems = findProblems(files);
for (const problem of problems) console.error(problem);
if (files.size === 0 || problems.length > 0) process.exitCode = 1;
console.log(`Checked ${files.size} pages and found ${problems.length} problems.`);
