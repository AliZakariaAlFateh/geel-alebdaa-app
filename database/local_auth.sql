-- طبقة الهوية لأي PostgreSQL خارج Supabase (التطوير المحلي، أو سيرفر .NET لاحقاً).
-- على Supabase لا تشغّل هذا الملف: كل ما فيه موجود هناك بالفعل.
-- الخادم يحدد المستخدم الحالي لكل طلب:  select set_config('request.jwt.sub', '<user id>', true);
create role anon;
create role authenticated;

create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  password_hash text,
  raw_user_meta_data jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.sub', true), '')::uuid $$;

grant usage on schema auth, public to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
alter default privileges in schema public grant all on tables    to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
alter default privileges in schema public grant all on functions to anon, authenticated;
