// backup.mjs — نسخة احتياطية من قاعدة Supabase: schema.sql (الهيكل) و data.sql (البيانات وحسابات الدخول)
// التشغيل: npm --prefix dev run backup   — يقرأ من القاعدة فقط ولا يغيّر فيها شيئاً.
// النسخ في مجلد supabase-backups داخل مجلد المستخدم، خارج المشروع، لأن فيها بيانات الطلاب.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const HOME = path.join(os.homedir(), 'supabase-backups');
const CONFIG = path.join(HOME, 'connection.json');   // عنوان القاعدة فقط، بدون كلمة السر

export const SCHEMA_ARGS = ['--schema=public', '--schema-only', '--no-owner'];
// INSERT بدل COPY حتى يعمل الملف في SQL Editor أيضاً
export const DATA_ARGS = ['--data-only', '--table=public.*', '--table=auth.users', '--table=auth.identities', '--no-owner',
  '--column-inserts', '--rows-per-insert=500'];

/** يجعل ملف البيانات قابلاً للاسترجاع: كله أو لا شيء، وعلى قاعدة فارغة فقط */
export function restorable(dump) {
  const sql = dump.replace(/^\\(un)?restrict .*\r?\n?/gm, '');   // أوامر psql لا يفهمها SQL Editor
  return `-- الاسترجاع: مشروع Supabase جديد ← شغّل database/fresh_install.sql ← ثم شغّل هذا الملف.
-- لو القاعدة فيها طلاب أو حسابات يتوقف من أول خطوة ولا يغيّر شيئاً.
reset role;
begin;
do $$
declare v_tables text;
begin
  if exists (select 1 from public.students) or exists (select 1 from auth.users) then
    raise exception 'القاعدة ليست فارغة — استرجع النسخة على مشروع جديد فقط';
  end if;
  -- القيم الافتراضية التي أضافها ملف التثبيت تحل محلها قيم النسخة
  select string_agg(format('public.%I', tablename), ', ') into v_tables from pg_tables where schemaname = 'public';
  execute 'truncate ' || v_tables;
end $$;
set local session_replication_role = replica;   -- بدون triggers: البيانات ترجع كما كانت بالضبط

${sql.trim()}

commit;
reset search_path;
`;
}

/** يقبل رابط الاتصال كما ينسخه المستخدم من Supabase، ويتجاهل كلمة السر لو كانت فيه */
export function parseConnection(text) {
  const m = text.trim().replace(/^["']|["']$/g, '').match(/^postgres(?:ql)?:\/\/([^:@/]+)(?::.*)?@([^:/@]+)(?::(\d+))?\/([^?]+)/);
  if (!m) throw new Error('الرابط غير صحيح. انسخه كاملاً ويبدأ بـ postgresql://');
  const [, user, host, port, database] = m;
  // 6543 هو وضع Transaction ولا يصلح للنسخ الاحتياطي
  return { user: decodeURIComponent(user), host, port: !port || port === '6543' ? '5432' : port, database };
}

function findPgDump() {
  const root = 'C:/Program Files/PostgreSQL';
  const versions = fs.existsSync(root) ? fs.readdirSync(root).filter(v => fs.existsSync(`${root}/${v}/bin/pg_dump.exe`)) : [];
  const latest = versions.sort((a, b) => parseFloat(b) - parseFloat(a))[0];
  const file = latest ? `${root}/${latest}/bin/pg_dump.exe` : 'pg_dump';
  if (spawnSync(file, ['--version']).status === 0) return file;
  throw new Error('أداة pg_dump غير موجودة. سطّبها مرة واحدة ثم أعد المحاولة:\n  winget install --id PostgreSQL.PostgreSQL.17 -e');
}

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
    rl.question(question, (answer) => { rl.close(); if (hidden) console.log(); resolve(answer.trim()); });
    if (hidden) rl._writeToOutput = () => {};   // لا تظهر كلمة السر أثناء الكتابة
  });
}

async function connection() {
  if (fs.existsSync(CONFIG)) return JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
  console.log('أول مرة فقط: من Supabase اضغط Connect ← Session pooler ← انسخ الرابط.');
  const target = parseConnection(await ask('الصق الرابط هنا: '));
  fs.writeFileSync(CONFIG, JSON.stringify(target, null, 2));
  return target;
}

function dump(pgDump, { host, port, user, database }, password, args, file) {
  const { status } = spawnSync(pgDump, ['-h', host, '-p', port, '-U', user, '-d', database, '--no-password', ...args, '-f', file],
    { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, PGPASSWORD: password, PGSSLMODE: 'require', PGCLIENTENCODING: 'UTF8' } });
  if (status !== 0) throw new Error(`فشلت النسخة. راجع الرسالة بالأعلى (كلمة سر القاعدة؟ الإنترنت؟). لتغيير الرابط احذف:\n  ${CONFIG}`);
}

async function main() {
  const pgDump = findPgDump();
  fs.mkdirSync(HOME, { recursive: true });
  const target = await connection();
  console.log(`القاعدة: ${target.user} @ ${target.host}`);
  const password = await ask('كلمة سر القاعدة (لا تظهر أثناء الكتابة): ', { hidden: true });
  if (!password) throw new Error('لم تكتب كلمة السر.');

  const now = new Date();
  const stamp = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', '_').replaceAll(':', '-');
  const folder = path.join(HOME, stamp);
  const working = `${folder}.incomplete`;   // يأخذ اسمه النهائي بعد اكتمال الملفين فقط
  fs.mkdirSync(working);
  const schema = path.join(working, 'schema.sql'), data = path.join(working, 'data.sql');
  try {
    console.log('1/2 الهيكل...');
    dump(pgDump, target, password, SCHEMA_ARGS, schema);
    console.log('2/2 البيانات...');
    dump(pgDump, target, password, DATA_ARGS, data);
    fs.writeFileSync(data, restorable(fs.readFileSync(data, 'utf8')));
  } catch (e) {
    fs.rmSync(working, { recursive: true, force: true });
    throw e;
  }
  fs.renameSync(working, folder);
  const kb = (name) => `${name} (${Math.ceil(fs.statSync(path.join(folder, name)).size / 1024)} KB)`;
  console.log(`\nتمت النسخة: ${folder}\n  ${kb('schema.sql')}\n  ${kb('data.sql')}`);
  console.log('فيها بيانات الطلاب وحسابات الدخول: احفظها في مكان خاص ولا ترفعها على GitHub.');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(`\n${e.message}`); process.exitCode = 1; });
}
