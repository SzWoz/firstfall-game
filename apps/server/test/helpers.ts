import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { createDb, type DbHandle } from '../src/db/client';
import { loadEnv } from '../src/env';

export const ORIGIN = 'http://localhost:5173';

export interface TestContext {
  app: FastifyInstance;
  handle: DbHandle;
}

export async function createTestApp(): Promise<TestContext> {
  const url = process.env.TEST_DATABASE_URL as string;
  const env = loadEnv({ ...process.env, DATABASE_URL: url, NODE_ENV: 'test', LOG_LEVEL: 'silent' });
  const handle = createDb(url, { max: 2 });
  const { app } = await buildApp({ env, db: handle.db });
  await app.ready();
  return { app, handle };
}

export async function resetDb(handle: DbHandle): Promise<void> {
  await handle.db.execute(
    sql`TRUNCATE "game_actions", "games", "session", "account", "verification", "user" CASCADE`,
  );
}

/** Signs up a new user and returns the Cookie header value for subsequent requests. */
export async function signUp(
  app: FastifyInstance,
  email: string,
  password = 'correct-horse-1',
): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-up/email',
    headers: { origin: ORIGIN },
    payload: { email, password, name: email.split('@')[0] },
  });
  if (res.statusCode !== 200) throw new Error(`sign-up failed: ${res.statusCode} ${res.body}`);
  return cookieHeader(res.headers['set-cookie']);
}

export function cookieHeader(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  return list.map((c) => c.split(';')[0]).join('; ');
}
