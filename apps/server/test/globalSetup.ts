import { runMigrations } from '../src/db/client';

/** Migrates the test database once before the whole run. Requires TEST_DATABASE_URL. */
export default async function setup(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error(
      'TEST_DATABASE_URL is not set. Run tests in Docker: docker compose exec server npm test',
    );
  }
  await runMigrations(url);
}
