// api.mjs — نفس عناوين Supabase التي يستخدمها الموقع (Auth + REST) فوق القاعدة المحلية.
// يدعم ما يستخدمه هذا المشروع فقط، وليس كل إمكانيات Supabase. للتطوير على جهازك فقط.
import { createUser, setPassword, verifyPassword } from './database.mjs';

const OPERATORS = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' };
const RESERVED = ['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'];
const MAX_ROWS = 1000;   // نفس حد Supabase الافتراضي

const ident = (name) => `"${name.replace(/"/g, '')}"`;
const literal = (value) => `'${value.replace(/'/g, "''")}'`;
const fail = (status, code, message) => Object.assign(new Error(message), { status, code });

/** يرجع دالة: handle({ method, pathname, params, headers, body }) => { status, body } */
export async function createApi(db) {
  return async function handle(req) {
    if (req.pathname.startsWith('/auth/v1/')) return auth(db, req);
    if (req.pathname.startsWith('/rest/v1/rpc/')) return rpc(db, req, req.pathname.slice('/rest/v1/rpc/'.length));
    if (req.pathname.startsWith('/rest/v1/')) return table(db, req, req.pathname.slice('/rest/v1/'.length));
    throw fail(404, 'PGRST125', 'Invalid path');
  };
}

const TOKEN = /^Bearer dev\.([0-9a-f-]{36})$/;
const userIdOf = (req) => req.headers.authorization?.match(TOKEN)?.[1] || null;

/** ينفذ الاستعلامات بصلاحيات المستخدم نفسه، فتعمل سياسات الحماية RLS كما في الإنتاج */
function asUser(db, req, run) {
  const uid = userIdOf(req);
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.sub', $1, true)`, [uid || '']);
    await tx.exec(`set local role ${uid ? 'authenticated' : 'anon'}`);
    return run((sql, params) => tx.query(sql, params).then(r => r.rows));
  });
}

// ---------------- Auth ----------------
async function auth(db, req) {
  const session = ({ id, email, raw_user_meta_data }) => ({
    access_token: `dev.${id}`, refresh_token: id, token_type: 'bearer', expires_in: 604800,
    expires_at: Math.floor(Date.now() / 1000) + 604800, user: { id, email, aud: 'authenticated', user_metadata: raw_user_meta_data || {} }
  });
  const find = async (column, value) =>
    (await db.query(`select id, email, password_hash, encrypted_password, raw_user_meta_data from auth.users where ${column} = $1`, [value])).rows[0];

  switch (req.pathname.slice('/auth/v1/'.length)) {
    case 'token': {
      const refresh = req.params.get('grant_type') === 'refresh_token';
      const user = refresh ? await find('id', req.body.refresh_token) : await find('email', String(req.body.email).trim().toLowerCase());
      if (!user || (!refresh && !await verifyPassword(db, user, req.body.password))) {
        return { status: 400, body: { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' } };
      }
      return { status: 200, body: session(user) };
    }
    case 'signup': {
      if (await find('email', String(req.body.email).trim().toLowerCase())) {
        return { status: 422, body: { code: 422, error_code: 'user_already_exists', msg: 'User already registered' } };
      }
      return { status: 200, body: session(await createUser(db, req.body)) };
    }
    case 'user': {
      const user = userIdOf(req) && await find('id', userIdOf(req));
      if (!user) return { status: 401, body: { code: 401, msg: 'Unauthorized' } };
      if (req.method === 'PUT') {
        if (req.body.password) await setPassword(db, user.id, req.body.password);
        user.raw_user_meta_data = { ...user.raw_user_meta_data, ...req.body.data };
        await db.query('update auth.users set raw_user_meta_data = $2 where id = $1', [user.id, user.raw_user_meta_data]);
      }
      return { status: 200, body: session(user).user };
    }
    default: return { status: 204 };   // logout
  }
}

// ---------------- REST: الدوال ----------------
async function rpc(db, req, name) {
  const args = req.body || {};
  const keys = Object.keys(args);
  return asUser(db, req, async (query) => {
    const [fn] = await query(`
      select p.proretset as is_set, p.proargnames as names,
             array(select format_type(t, null) from unnest(p.proargtypes) t) as types
      from pg_proc p where p.proname = $1 and p.pronamespace = 'public'::regnamespace`, [name]);
    if (!fn || keys.some(k => !fn.names?.includes(k))) throw fail(404, 'PGRST202', `Could not find the function public.${name}`);

    const typeOf = (key) => fn.types[fn.names.indexOf(key)];
    const call = `${ident(name)}(${keys.map((k, i) => `${ident(k)} => $${i + 1}::${typeOf(k)}`).join(', ')})`;
    const params = keys.map(k => (typeOf(k) === 'jsonb' ? JSON.stringify(args[k]) : args[k]));
    const rows = await query(fn.is_set ? `select * from ${call}` : `select ${call} as value`, params);
    return { status: 200, body: fn.is_set ? rows : rows[0].value };
  });
}

// ---------------- REST: الجداول ----------------
async function table(db, req, name) {
  const { params, body } = req;
  const returning = (req.headers.prefer || '').includes('return=representation') ? ' returning *' : '';
  const rows = await asUser(db, req, async (query) => {
    const from = ident(name);
    switch (req.method) {
      case 'GET': {
        const order = (params.get('order') || '').split(',').filter(Boolean)
          .map(o => { const [col, dir] = o.split('.'); return `t.${ident(col)}${dir === 'desc' ? ' desc' : ''}`; }).join(', ');
        const limit = Math.min(Number(params.get('limit') || MAX_ROWS), MAX_ROWS);
        return query(`select ${await columns(query, name, params.get('select') || '*', 't')} from ${from} t${where(params)}
          ${order && `order by ${order}`} limit ${limit} offset ${Number(params.get('offset') || 0)}`);
      }
      case 'POST': {
        const list = [body].flat();
        const keys = [...new Set(list.flatMap(Object.keys))].map(ident);
        const conflict = params.get('on_conflict');
        const upsert = conflict
          ? ` on conflict (${conflict.split(',').map(ident)}) do update set ${keys.map(k => `${k} = excluded.${k}`)}` : '';
        return query(`insert into ${from} (${keys}) select ${keys} from jsonb_populate_recordset(null::${from}, $1::jsonb)${upsert}${returning}`,
          [JSON.stringify(list)]);
      }
      case 'PATCH':
        return query(`update ${from} t set ${Object.keys(body).map(k =>
          `${ident(k)} = (jsonb_populate_record(null::${from}, $1::jsonb)).${ident(k)}`)}${where(params)}${returning}`, [JSON.stringify(body)]);
      case 'DELETE':
        return query(`delete from ${from} t${where(params)}${returning}`);
      default: throw fail(405, 'PGRST117', 'Unsupported HTTP method');
    }
  });

  if (!(req.headers.accept || '').includes('vnd.pgrst.object')) return { status: 200, body: rows };
  if (rows.length === 1) return { status: 200, body: rows[0] };
  throw fail(406, 'PGRST116', 'JSON object requested, multiple (or no) rows returned');
}

function where(params) {
  const condition = (column, expression) => {
    const dot = expression.indexOf('.');
    const [operator, value] = [expression.slice(0, dot), expression.slice(dot + 1)];
    if (operator === 'is' && ['null', 'true', 'false'].includes(value)) return `t.${ident(column)} is ${value}`;
    if (operator === 'in') return `t.${ident(column)} in (${value.slice(1, -1).split(',').map(v => literal(v.replace(/^"|"$/g, '')))})`;
    if (!OPERATORS[operator]) throw fail(400, 'PGRST100', `الخادم المحلي لا يدعم المعامل "${operator}" — أضفه في dev/api.mjs`);
    return `t.${ident(column)} ${OPERATORS[operator]} ${literal(value)}`;
  };
  const parts = [...params].filter(([key]) => !RESERVED.includes(key)).map(([key, value]) => {
    if (key !== 'or') return condition(key, value);
    const any = value.slice(1, -1).split(',').map(c => condition(c.slice(0, c.indexOf('.')), c.slice(c.indexOf('.') + 1)));
    return `(${any.join(' or ')})`;
  });
  return parts.length ? ` where ${parts.join(' and ')}` : '';
}

/** يحوّل select=name,classes(name) إلى أعمدة SQL، والجدول المرتبط يصير كائن JSON */
async function columns(query, name, select, alias) {
  const out = [];
  for (const part of splitTopLevel(select.replace(/\s/g, ''))) {
    const nested = part.match(/^(\w+)\((.*)\)$/);
    if (!nested) { out.push(part === '*' ? `${alias}.*` : `${alias}.${ident(part)}`); continue; }
    const [, ref, inner] = nested;
    const [fk] = await query(`
      select a.attname as col from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and c.conrelid = $1::regclass and c.confrelid = $2::regclass`, [name, ref]);
    if (!fk) throw fail(400, 'PGRST200', `Could not find a relationship between '${name}' and '${ref}'`);
    const child = `${alias}_${ref}`;
    out.push(`(select to_jsonb(q) from (select ${await columns(query, ref, inner, child)} from ${ident(ref)} ${child}
      where ${child}.id = ${alias}.${ident(fk.col)}) q) as ${ident(ref)}`);
  }
  return out.join(', ');
}

function splitTopLevel(text) {
  const parts = ['']; let depth = 0;
  for (const ch of text) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && !depth) parts.push(''); else parts[parts.length - 1] += ch;
  }
  return parts;
}
