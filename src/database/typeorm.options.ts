import { join } from 'path';
import { DataSourceOptions } from 'typeorm';

/** One source of truth for DB options, used by the app and the migration CLI. */
export function buildTypeOrmOptions(env: NodeJS.ProcessEnv = process.env): DataSourceOptions {
  return {
    type: 'postgres',
    host: env.DB_HOST,
    port: Number(env.DB_PORT ?? 5432),
    username: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
    // Entities live next to the module that owns them: src/modules/<module>/entities/*.ts
    entities: [join(__dirname, '..', 'modules', '**', 'entities', '*.{ts,js}')],
    migrations: [join(__dirname, 'migrations', '*.{ts,js}')],
    synchronize: false, // schema changes only through migrations
    logging: env.DB_LOGGING === 'true',
    extra: { max: Number(env.DB_POOL_MAX ?? 10) },
  };
}
