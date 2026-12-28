import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const required = z.string().min(1);
const optional = z.string().trim().default('');

export const SAMPLE_CONTENT = fileURLToPath(new URL('../sample-content', import.meta.url));

const schema = z
  .object({
    PORT: z.coerce.number().default(4100),
    DATABASE_URL: required,
    BETTER_AUTH_SECRET: z.string().min(32),
    BETTER_AUTH_URL: z.url(),
    GOOGLE_CLIENT_ID: required,
    GOOGLE_CLIENT_SECRET: required,
    CONTENT_DIR: optional.transform((dir) => dir || SAMPLE_CONTENT),
    CONTENT_REPO: z.union([z.literal(''), z.string().regex(/^[\w.-]+\/[\w.-]+$/)]).default(''),
    CONTENT_BRANCH: z.string().trim().min(1).default('main'),
    GITHUB_APP_ID: optional,
    GITHUB_APP_PRIVATE_KEY: optional.transform((key) => key.replaceAll('\\n', '\n')),
    CORE_API_URL: z.union([z.literal(''), z.url()]).default(''),
    CORE_API_KEY: optional,
  })
  .superRefine((env, ctx) => {
    const need = (keys: (keyof typeof env)[]) => {
      for (const key of keys) {
        if (env[key].toString() === '') ctx.addIssue({ code: 'custom', path: [key] });
      }
    };
    if (env.CONTENT_REPO) need(['GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY']);
    if (env.CORE_API_URL) need(['CORE_API_KEY']);
  });

export type Config = z.infer<typeof schema>;

/** Stops the app at startup when a setting is missing, naming it without printing values. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = schema.safeParse(env);
  if (result.success) return result.data;
  const names = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))];
  throw new Error(`Missing or invalid settings: ${names.join(', ')}. See .env.example.`);
}
