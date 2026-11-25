import 'reflect-metadata';
import { existsSync, readFileSync } from 'fs';
import { DataSource } from 'typeorm';
import { buildTypeOrmOptions } from './typeorm.options';

// Load .env for the CLI (the Nest app loads it through ConfigModule).
if (existsSync('.env')) {
  for (const line of readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

/** Used by `npm run migration:run` and the seed script. */
export default new DataSource(buildTypeOrmOptions());
