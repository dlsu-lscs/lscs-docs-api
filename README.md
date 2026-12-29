# lscs-docs-api

Signs people in to LSCS Docs, decides which pages each person can open, and serves them to [`lscs-docs-web`](../lscs-docs-web). It's built with Express, PostgreSQL, Drizzle, and Better Auth, like `lscs-tech-dashboard`.

**This code is meant to be public. The real pages are not.** They're in a private repo, `lscs-docs-content`. This repo has only made-up pages, in `sample-content/`.

## Run it

You need Node.js 26 and Docker.

```bash
npm ci
git config core.hooksPath .githooks   # quick checks before each commit
cp .env.example .env     # then set BETTER_AUTH_SECRET to 32 random characters
npm run db:up            # PostgreSQL on port 5435
npm run db:migrate
npm run db:seed          # adds two made-up people and four projects
npm run dev              # http://localhost:4100
npm run dev:session      # in another terminal: signs you in without Google
```

Start `lscs-docs-web` too, then open http://localhost:3998 and choose who to be.

If you have access to the real pages, clone `lscs-docs-content` next to this folder and set `CONTENT_DIR=../lscs-docs-content`.

## Who can open what

| Who                                 | Can open                                    |
| ----------------------------------- | ------------------------------------------- |
| Signed out, or not an active member | Nothing                                     |
| Tech member                         | Every page except heads-only ones           |
| Tech head                           | Every page, and can add and change projects |

- Someone has to have a verified `dlsu.edu.ph` account **and** be on the member list. Both are checked on every request.
- A page is heads-only if it has `access: heads` at the top. Members get the same "not found" as for a page that doesn't exist, and it never shows up in their search or sidebar.
- Everyone with access to the content repo can still read its heads-only files on GitHub. Don't put sensitive pages there.
- A head is anyone LSCS Core gives the `admin` role in LSCS Docs, or who was added by hand with `--head-until`. Positions alone never make someone a head. Only heads can write.

The rules are in `src/features/content/library.ts`, and `tests/` checks them.

## Members

LSCS Core decides who gets in when `CORE_API_URL` is set: everyone with an LSCS Docs role there, and nobody else. Core is asked about each person when they sign in, and again on their next request once its answer is 5 minutes old, so a change in Core shows within minutes. Only people who use the site are stored, and anyone Core hasn't confirmed in 30 days is forgotten, with their sign-in. If Core doesn't answer, the last answer is kept, and requests stop waiting on Core for a minute. People added by hand are never asked about. Set it up on Core's Connected tools page, with these rules for the Technology division:

| Role      | Rule                                       | Can                                                  |
| --------- | ------------------------------------------ | ---------------------------------------------------- |
| `admin`   | EVP, VP, and Deputy VP                     | Read and edit everything, including heads-only pages |
| `officer` | AVP, Committee Trainee, and Junior Officer | Read everything except heads-only pages              |

Any other LSCS Docs role also lets someone read. Regular members aren't officers, so give them `officer` one by one. `npm run core:sync` copies everyone with a role at once, which is optional. It changes nothing if Core gives nobody a role or nobody `admin`, or until `-- --confirm` is added if more than 20% would be removed at once.

To add people by hand:

```bash
npm run people -- add --email ana@dlsu.edu.ph --name "Ana Cruz" --head-until 2027-09-30
npm run people -- remove --email ana@dlsu.edu.ph
npm run people -- list
```

## Where the pages come from

| Setting        | Pages come from           | Changes show up after |
| -------------- | ------------------------- | --------------------- |
| Neither        | `sample-content/`         | A second              |
| `CONTENT_DIR`  | A folder on this computer | A second              |
| `CONTENT_REPO` | A private GitHub repo     | About a minute        |

Pages are kept in memory only. If an update has a mistake in a page's details, the last good version of every page stays up and the problem is logged.

For `CONTENT_REPO`, create a GitHub App owned by the LSCS organization with read-only access to **Contents**, and install it on the content repo only.

## Projects

They're in the database, and heads change them on the site. To load a starting list from a file:

```bash
npm run projects:import -- ../lscs-docs-content/projects.yaml
```

It adds only projects that aren't there yet, so it never undoes a change. **The database is now the only up-to-date copy, so back it up.**

## API

Everything needs a session except the health checks and sign-in.

| Address                                                 | Answer                                             |
| ------------------------------------------------------- | -------------------------------------------------- |
| `GET /api/v1/me`                                        | Name, and whether they're a head                   |
| `GET /api/v1/pages`                                     | The pages they can open, in sidebar order          |
| `GET /api/v1/projects`                                  | Every project                                      |
| `POST /api/v1/projects`, `PATCH /api/v1/projects/:slug` | Adds or changes a project. Heads only              |
| `GET /api/v1/page?path=/manuals/backend`                | One page, as markdown, with its headings           |
| `GET /api/v1/search?q=rollback`                         | Up to 12 matching sections                         |
| `GET /api/v1/health/live`, `/ready`                     | Whether it's running, and whether pages are loaded |
| `/api/auth/*`                                           | Sign-in, handled by Better Auth                    |

## Check your changes

```bash
npm run check                                     # everything, using a separate test database
npm run content:check -- ../lscs-docs-content     # broken links and missing page details
```

`npm run sample` runs a second copy on port 4101 with only made-up data, which it resets each time. The website's browser tests use it.

## Deploy

See [docs/deploy-dokploy.md](docs/deploy-dokploy.md). It covers this API, the website, the GitHub App for the pages, Google sign-in, and LSCS Core.

## Not tested yet

Google sign-in and the GitHub App have only been tested with made-up answers, because they need real keys. Try each one before relying on it.

LSCS Core was tried on December 28, 2026 against its real code (the Rust version on `dev`), run locally with made-up officers. Not yet against a deployed Core.

## License

[Apache 2.0](LICENSE). The pages in `lscs-docs-content` are not covered: they stay private to LSCS.
