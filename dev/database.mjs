// database.mjs — قاعدة PostgreSQL محلية: تطبيق ملفات database/migrations بالترتيب، مرة واحدة لكل ملف
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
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
  const db = await PGlite.create({ dataDir, extensions: { pgcrypto }, parsers: { 1082: v => v, 1700: Number, 20: Number } });
  const { rows } = await db.query(`select to_regnamespace('auth') is null as is_new`);
  if (rows[0].is_new) {
    await db.exec(readSql(DB_DIR, 'local_auth.sql'));
    await db.exec('create schema dev; create table dev.migrations (name text primary key, applied_at timestamptz default now())');
  }
  // نفس مكان pgcrypto وعمود كلمة المرور في Supabase (reset_user_password تعتمد عليهما)
  await db.exec(`create schema if not exists extensions; create extension if not exists pgcrypto schema extensions;
    alter table auth.users add column if not exists encrypted_password text;`);
  return db;
}

/** كلمة المرور المعيّنة من المنصة (bcrypt مثل Supabase) لها الأولوية على كلمة المرور التجريبية */
export async function verifyPassword(db, user, password) {
  if (!user.encrypted_password) return checkPassword(password, user.password_hash);
  const { rows } = await db.query('select extensions.crypt($1, $2) = $2 as ok', [String(password), user.encrypted_password]);
  return rows[0].ok;
}

export async function setPassword(db, id, password) {
  await db.query(`update auth.users set encrypted_password = extensions.crypt($2, extensions.gen_salt('bf', 6)) where id = $1`, [id, password]);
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
