// server.mjs — بيئة التطوير: الموقع + قاعدة بيانات محلية على http://localhost:5480
//   npm --prefix dev start        تشغيل (أول مرة ينشئ القاعدة ويملؤها ببيانات تجريبية)
//   npm --prefix dev run reset    مسح القاعدة المحلية والبدء من جديد
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, openDatabase, migrate, seed, ensureDeveloper } from './database.mjs';
import { createApi } from './api.mjs';

const PORT = 5480;
const DATA_DIR = path.join(ROOT, 'dev', '.data');
const DEV_PASSWORD = 'Dev@12345';
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2'
};
// ملفات الموقع فقط: لا نعرض قاعدة البيانات ولا السكربتات
const PRIVATE = /^\/(\.|dev\/|database\/|integrations\/)|\.(sql|txt|md|py)$/i;
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

export async function serve(db, port) {
  const api = await createApi(db);
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (LOCAL_ORIGIN.test(req.headers.origin || '')) {
      res.setHeader('access-control-allow-origin', req.headers.origin);
      res.setHeader('access-control-allow-headers', req.headers['access-control-request-headers'] || '*');
      res.setHeader('access-control-allow-methods', 'GET, POST, PATCH, DELETE');
    }
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    if (!/^\/(auth|rest)\/v1\//.test(url.pathname)) return sendFile(res, url.pathname);

    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const text = Buffer.concat(chunks).toString('utf8');
      const result = await api({
        method: req.method, pathname: url.pathname, params: url.searchParams, headers: req.headers, body: text ? JSON.parse(text) : null
      });
      sendJson(res, result.status, result.body);
    } catch (err) {
      sendJson(res, err.status || 400, { code: err.code || 'XX000', message: err.message, details: err.detail || null, hint: err.hint || null });
    }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return server;
}

function sendJson(res, status, body) {
  if (body === undefined) return res.writeHead(status).end();
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
}

function sendFile(res, pathname) {
  const name = pathname === '/' ? '/login.html' : decodeURIComponent(pathname);
  const file = path.join(ROOT, name);
  if (PRIVATE.test(name) || !file.startsWith(ROOT + path.sep) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
    return res.writeHead(404).end('Not found');
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
  // هذه العلامة وحدها توجّه الموقع لقاعدة التطوير (انظر supabase-config.js)
  if (file.endsWith('.html')) return res.end(fs.readFileSync(file, 'utf8').replace('<head>', "<head><script>window.APP_ENV = 'development'</script>"));
  fs.createReadStream(file).pipe(res);
}

async function main() {
  if (process.argv.includes('--reset')) {
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
    console.log('تم مسح القاعدة المحلية.');
  }
  const db = await openDatabase(DATA_DIR);
  const applied = await migrate(db);
  if (applied.length) console.log('تم تطبيق:', applied.join(', '));
  const { rows: [{ empty }] } = await db.query('select not exists (select 1 from auth.users) as empty');
  if (empty) await seed(db, DEV_PASSWORD);
  else await ensureDeveloper(db, DEV_PASSWORD);
  const server = await serve(db, PORT);
  console.log(`بيئة التطوير تعمل: http://localhost:${PORT}   (Ctrl+C للإيقاف)`);
  process.once('SIGINT', async () => { server.close(); await db.close(); process.exit(0); });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch(err => {
    console.error(err.code === 'EADDRINUSE' ? `المنفذ ${PORT} مستخدم: بيئة التطوير تعمل بالفعل في نافذة أخرى.` : err);
    process.exit(1);
  });
}
