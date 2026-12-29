# Deploying LSCS Docs to Dokploy

LSCS Docs is three repos: `lscs-docs-api` and `lscs-docs-web` hold the code, and the private `lscs-docs-content` holds the pages. On the server, the API reads the pages from GitHub through a read-only GitHub App, so they never go into an image.

This guide sets up the dev deployment at `docs.dev.app.dlsu-lscs.org`. Cloudflare's `*.dev.app` record already points there. Both apps share one address: `/api` goes to the API, and everything else goes to the website.

## Before you start

- The three repos are on GitHub in `dlsu-lscs`. `lscs-docs-content` is **private**.
- If the code repos are private too, connect Dokploy to GitHub first, or it can't clone them.
- You're a directory admin in LSCS Core, to add LSCS Docs there.

## 1. GitHub App for the pages

In **dlsu-lscs → Settings → Developer settings → GitHub Apps → New GitHub App**:

- Name: `lscs-docs-content-reader`, Homepage: the site's address
- Webhook: **off**
- Repository permissions: **Contents: Read-only**. Metadata is read-only on its own. Nothing else.
- Where it can be installed: **Only on this account**

Then:

1. Note the **App ID**, and generate a **private key** at the bottom of its page. Keep the `.pem` in Bitwarden, and delete the download.
2. **Install** it on `dlsu-lscs`, with **Only select repositories** and only `lscs-docs-content` chosen.
3. Turn the key into one line for Dokploy: `awk 'NF {printf "%s\\n", $0}' key.pem`

## 2. Google sign-in

In the Google client used for LSCS sign-in, add:

- Authorized JavaScript origin: `https://docs.dev.app.dlsu-lscs.org`
- Authorized redirect URI: `https://docs.dev.app.dlsu-lscs.org/api/auth/callback/google`

## 3. LSCS Core

In Core's **Connected tools**, add the tool **LSCS Docs**, with "Can check regular members" off:

| Role      | Rule, in the Technology division           | Can                                                  |
| --------- | ------------------------------------------ | ---------------------------------------------------- |
| `admin`   | EVP, VP, and Deputy VP                     | Read and edit everything, including heads-only pages |
| `officer` | AVP, Committee Trainee, and Junior Officer | Read everything except heads-only pages              |

Make a key named **dev deployment**. It's shown once, so put it straight into step 5. Don't reuse a key made for someone's computer.

## 4. Database

**Create Service → Database → PostgreSQL**, version 18, on the same server as the apps. Note its **Internal Connection URL**. In **Backups**, save backups off the server, and restore one once to check it works: projects edited on the site exist only here.

## 5. API

**Create Service → Application**:

| Setting             | Value                                                    |
| ------------------- | -------------------------------------------------------- |
| Provider            | Git, `https://github.com/dlsu-lscs/lscs-docs-api`, `dev` |
| Build type          | Dockerfile                                               |
| Docker File         | `Dockerfile`                                             |
| Docker Context Path | `.` **typed in**                                         |
| Command (Advanced)  | `sh -c "node src/db/migrate.ts && node src/server.ts"`   |

**Environment:**

```env
DATABASE_URL=<Internal Connection URL from step 4>
BETTER_AUTH_SECRET=<openssl rand -base64 32>
BETTER_AUTH_URL=https://docs.dev.app.dlsu-lscs.org
GOOGLE_CLIENT_ID=<from step 2>
GOOGLE_CLIENT_SECRET=<from step 2>
CONTENT_REPO=dlsu-lscs/lscs-docs-content
# dev for this deployment. Production reads main.
CONTENT_BRANCH=dev
GITHUB_APP_ID=<from step 1>
GITHUB_APP_PRIVATE_KEY=<the one-line key from step 1>
CORE_API_URL=<Core's API address>
CORE_API_KEY=<the key from step 3>
```

**Domain:** Host `docs.dev.app.dlsu-lscs.org`, Path `/api`, Internal Path `/api`, Strip Path **off**, Container Port `4100`, HTTPS on, Custom Entrypoint **off**.

Note the API's **App Name** at the top of its General tab. The website uses it to reach the API.

## 6. Website

**Create Service → Application**, from `https://github.com/dlsu-lscs/lscs-docs-web`, branch `dev`, Dockerfile `Dockerfile`, Docker Context Path `.` typed in.

The website's server asks the API for pages, so it needs the API's address inside Dokploy's network. Put it in the website's **Environment**, and again in its **Build-time Arguments**:

```env
API_URL=http://<the API's App Name>:4100
```

**Domain:** the same host, Path `/`, Internal Path `/`, Container Port `3000`, HTTPS on, Custom Entrypoint off.

## 7. First run

Deploy the API, then the website. In the API's **terminal**:

```bash
cd /app
node src/db/import-projects.ts --from-content-repo # the starting list of projects
```

It should say "Added 86 projects." Then open the site and sign in with Google. Core is asked about each person when they sign in and every few minutes after, so nobody needs to be added first.

## After that

- Turn on **Autodeploy** for both apps, so merging into `dev` redeploys them.
- Changes to `lscs-docs-content` show on the site within about a minute, without a deploy.

## When something is wrong

| What you see                                                                                  | Usual cause                                                                                                                                                |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Missing or invalid settings: ...` in the API's logs                                          | A setting from step 5 is missing, or the app wasn't redeployed after adding it                                                                             |
| "Continue with Google" gives a 500, and the logs say `relation "verification" does not exist` | The tables were never made. Run `cd /app && node src/db/migrate.ts`, and set the API’s Command so it runs on every deploy                                  |
| Google says `redirect_uri_mismatch`                                                           | Add `https://docs.dev.app.dlsu-lscs.org/api/auth/callback/google` to the Google client’s redirect URIs                                                     |
| `/api/v1/health/ready` says the pages haven't loaded                                          | The GitHub App isn't installed on `lscs-docs-content`, or the App ID or key is wrong. The API's logs say which                                             |
| Core sync: "gives nobody an LSCS Docs role" or "nobody the admin role"                        | A rule is missing in Core's Connected tools, or the key belongs to another tool                                                                            |
| Everyone is sent back to sign in with "not a member"                                          | Core doesn't give them an LSCS Docs role, or `CORE_API_URL` or `CORE_API_KEY` is wrong                                                                     |
| "We couldn’t load the docs" after signing in                                                  | The website can’t reach the API. `API_URL` must be in the website’s **Environment**, set to `http://<the API’s App Name>:4100`, and the website redeployed |
| Traefik's plain "404 page not found"                                                          | The domain has Custom Entrypoint on, or the apps are on a different server than the address points to                                                      |
| `Cannot find module` in the terminal                                                          | The terminal isn't in `/app`, or it's the website's terminal                                                                                               |
