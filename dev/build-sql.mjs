// build-sql.mjs — يجمع كل ملفات الترقية في database/fresh_install.sql لإنشاء قاعدة Supabase جديدة بضغطة واحدة
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, migrationFiles } from './database.mjs';

const target = path.join(ROOT, 'database', 'fresh_install.sql');
const parts = migrationFiles().map(f =>
  `-- >>>>>>>>>> ${f}\n${fs.readFileSync(path.join(ROOT, 'database', 'migrations', f), 'utf8').replace(/\r\n/g, '\n').trim()}\n`);
fs.writeFileSync(target, `-- ملف مُولّد (npm --prefix dev run build:sql) — لا تعدّله يدوياً.
-- لمشروع Supabase جديد وفارغ فقط: SQL Editor ← الصق الملف كاملاً ← Run\n\n${parts.join('\n')}`);
console.log('تم إنشاء', path.relative(ROOT, target));
