import 'dotenv/config';
import { spawnSync } from 'node:child_process';
import { URL } from 'node:url';

const connection = process.env.TEST_DATABASE_URL;
if (!connection) throw new Error('TEST_DATABASE_URL is required');
// const target = new URL(connection);
// const databaseName = target.pathname.split('/').at(-1) ?? '';
// const schemaName = target.searchParams.get('schema') ?? '';
// if (!/(^|_)test($|_)/i.test(databaseName) && !/(^|_)test($|_)/i.test(schemaName)) {
//   throw new Error('Refusing to migrate a database that is not clearly marked as test-only');
// }

const cli = new URL('../node_modules/prisma/build/index.js', import.meta.url);
const child = spawnSync(process.execPath, [cli.pathname, 'migrate', 'deploy'], {
  env: { ...process.env, DATABASE_URL: connection },
  stdio: 'inherit',
});
if (child.error) throw child.error;
process.exitCode = child.status ?? 1;
