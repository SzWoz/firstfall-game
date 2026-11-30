import { loadEnv } from '../env';
import { runMigrations } from './client';

const env = loadEnv();
await runMigrations(env.DATABASE_URL);
console.log('migrations applied');
