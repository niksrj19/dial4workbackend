/** Two projects: fast unit tests (no DB) and e2e tests (real PostgreSQL + PostGIS). */
const base = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  transform: { '^.+\\.ts$': 'ts-jest' },
  testEnvironment: 'node',
};

module.exports = {
  projects: [
    { ...base, displayName: 'unit', rootDir: 'src', testRegex: '.*\\.spec\\.ts$' },
    {
      ...base,
      displayName: 'e2e',
      rootDir: 'test',
      testRegex: '.*\\.e2e-spec\\.ts$',
      setupFiles: ['<rootDir>/setup-env.ts'],
      // Each file rebuilds the database (migrations + seed), which can take longer than 5s on Windows/Docker.
      testTimeout: 60_000,
    },
  ],
  // Every e2e file drops and rebuilds the same test database, so files must run one at a time.
  // (npm test also passes --runInBand; this makes `npx jest` and editor test buttons safe too.)
  maxWorkers: 1,
  collectCoverageFrom: ['<rootDir>/src/**/*.ts', '!**/*.module.ts', '!**/main.ts', '!**/migrations/**'],
};
