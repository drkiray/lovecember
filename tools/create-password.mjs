import { randomBytes, createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const password = randomBytes(24).toString('base64url');
const hash = createHash('sha256').update(password, 'utf8').digest('hex');
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const setup = await readFile(join(root, 'supabase', 'setup.sql'), 'utf8');
const sql = setup.replace("NOTIFY pgrst, 'reload schema';", `INSERT INTO lovecember_private.access (singleton, key_hash, strong_key) VALUES (true, decode('${hash}', 'hex'), true) ON CONFLICT (singleton) DO UPDATE SET key_hash = EXCLUDED.key_hash, strong_key = true;\n\nNOTIFY pgrst, 'reload schema';`);
if (sql === setup) throw new Error('Migration marker missing; no file written');
const path = join(tmpdir(), `lovecember-security-${randomBytes(8).toString('hex')}.sql`);
await writeFile(path, sql, { mode: 0o600, flag: 'wx' });
console.log(`Общий пароль (сохраните в менеджере паролей):\n${password}\n\nSQL для Supabase: ${path}\nНе добавляйте пароль в Git. После выполнения SQL прежний PIN перестанет работать.`);
