// database.mjs — قاعدة PostgreSQL محلية: تطبيق ملفات database/migrations بالترتيب، مرة واحدة لكل ملف
import { PGlite } from '@electric-sql/pglite';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DB_DIR = path.join(ROOT, 'database');
const MIGRATIONS = path.join(DB_DIR, 'migrations');
const readSql = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');

export const migrationFiles = () => fs.readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort();

/** dataDir فارغ = قاعدة مؤقتة في الذاكرة (للاختبارات) */
export async function openDatabase(dataDir) {
  // نفس شكل القيم الذي يرجعه Supabase: التاريخ نص، والأرقام أرقام
  const db = await PGlite.create({ dataDir, parsers: { 1082: v => v, 1700: Number, 20: Number } });
  const { rows } = await db.query(`select to_regnamespace('auth') is null as is_new`);
  if (rows[0].is_new) {
    await db.exec(readSql(DB_DIR, 'local_auth.sql'));
    await db.exec('create schema dev; create table dev.migrations (name text primary key, applied_at timestamptz default now())');
  }
  return db;
}

export async function migrate(db) {
  const done = new Set((await db.query('select name from dev.migrations')).rows.map(r => r.name));
  const pending = migrationFiles().filter(f => !done.has(f));
  for (const file of pending) {
    try {
      await db.exec(readSql(MIGRATIONS, file));
    } catch (err) {
      await db.exec('rollback').catch(() => {});
      throw new Error(`فشل ملف ${file}: ${err.message}`, { cause: err });
    }
    await db.query('insert into dev.migrations (name) values ($1)', [file]);
  }
  return pending;
}

export async function createUser(db, { email, password, data = {} }) {
  const { rows } = await db.query(
    'insert into auth.users (email, password_hash, raw_user_meta_data) values ($1, $2, $3) returning id, email',
    [email.trim().toLowerCase(), hashPassword(password), data]);
  return rows[0];
}

/** حساب المطوّر للقاعدة المحلية: يُنشأ أيضاً في القواعد القديمة عند ترقيتها */
export async function ensureDeveloper(db, password) {
  const { rows } = await db.query(`select 1 from public.profiles where role::text = 'developer'`);
  if (rows.length) return;
  await createUser(db, { email: 'developer@dev.test', password, data: { full_name: 'المطوّر' } });
  await db.query(`select public.make_developer('developer@dev.test')`);
}

export async function seed(db, password) {
  await ensureDeveloper(db, password);
  for (const name of ['admin', 'employee', 'teacher1', 'teacher2']) {
    await createUser(db, { email: `${name}@dev.test`, password });
  }
  await db.exec(readSql(DB_DIR, 'seed_dev.sql'));
}

export function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(password, salt, 32).toString('hex')}`;
}
export function checkPassword(password, stored) {
  const [salt, hash] = String(stored || '').split(':').map(h => Buffer.from(h, 'hex'));
  return Boolean(hash?.length) && timingSafeEqual(scryptSync(String(password), salt, 32), hash);
}
