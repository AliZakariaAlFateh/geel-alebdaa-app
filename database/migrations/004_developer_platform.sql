-- ============================================================================
-- مدارس جيل الإبداع — 004: حساب المطوّر، إيقاف المنصة والحسابات، الصلاحيات، جوال الموظفين
-- شغّله بعد 003 مرة واحدة (آمن لو تكرر)، وقبل رفع نسخة الموقع الجديدة.
-- بعده عيّن حسابك مطوّراً — الخطوات في آخر الملف.
-- ============================================================================
begin;

do $$ begin
  if to_regclass('public.school_settings') is null then
    raise exception 'شغّل ملف 003_participation_reports.sql أولاً';
  end if;
end $$;

-- القيمة الجديدة لا تُستخدم داخل نفس الـ transaction، لذلك كل المقارنات بالأسفل نصية (role::text)
alter type public.user_role add value if not exists 'developer' before 'admin';

-- ========== 1) الحسابات ==========
alter table public.profiles
  add column if not exists phone                 text,
  add column if not exists is_owner              boolean not null default false,  -- صاحب المنصة: لا يديره إلا المطوّر
  add column if not exists suspended_by_platform boolean not null default false;  -- إيقاف من المطوّر: الإدارة لا تلغيه
update public.profiles set is_active = true where is_active is null;
alter table public.profiles alter column is_active set not null;

-- الحساب الجديد يبدأ موقوفاً حتى تفعّله الإدارة، فلا يستفيد أحد من التسجيل بالمفتاح العام للموقع
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, email, role, is_active)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)), new.email, 'teacher', false)
  on conflict (id) do update set full_name = excluded.full_name, email = excluded.email;
  return new;
end; $$;

-- ========== 2) حالة المنصة والصلاحيات ==========
create table if not exists public.platform_settings (
  id int primary key default 1 check (id = 1),
  is_active    boolean not null default true,
  stop_message text    not null default 'المنصة متوقفة مؤقتاً. للاستفسار تواصل مع الجهة المزوّدة.' check (length(stop_message) between 1 and 500),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
insert into public.platform_settings (id) values (1) on conflict do nothing;

-- صف لكل صلاحية متاحة للدور. غياب الصف = الصلاحية لا تنطبق على هذا الدور أصلاً.
create table if not exists public.role_permissions (
  role       text not null check (role in ('admin', 'employee', 'teacher')),
  permission text not null,
  allowed    boolean not null,
  primary key (role, permission)
);
insert into public.role_permissions (role, permission, allowed)
select r.role, p.permission,
       case r.role when 'admin' then true
                   when 'employee' then p.permission not in ('settings', 'logs', 'certificates')
                   else p.permission <> 'export' end
from (values ('admin'), ('employee'), ('teacher')) r(role)
cross join (values ('structure'), ('accounts'), ('assignments'), ('students'), ('terms'), ('settings'), ('logs'),
                   ('certificates'), ('grades'), ('attendance'), ('evaluations'), ('reports'), ('export')) p(permission)
where r.role <> 'teacher' or p.permission in ('grades', 'attendance', 'evaluations', 'reports', 'export')
on conflict do nothing;

-- ========== 3) دوال الصلاحيات ==========
-- دور المستخدم الحالي، أو null لو الحساب أو المنصة موقوفة. كل الحماية بالأسفل مبنية عليها،
-- فالإيقاف يسري فوراً حتى على من سجّل دخوله قبله.
create or replace function public.app_role()
returns text language sql stable security definer set search_path = public as $$
  select p.role::text from profiles p, platform_settings s
  where p.id = auth.uid() and s.id = 1
    and (p.role::text = 'developer' or (p.is_active and not p.suspended_by_platform and s.is_active))
$$;

create or replace function public.is_developer()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(app_role() = 'developer', false)
$$;
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(app_role() in ('developer', 'admin'), false)
$$;
create or replace function public.is_admin_or_employee()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(app_role() in ('developer', 'admin', 'employee'), false)
$$;
create or replace function public.has_permission(p_permission text)
returns boolean language sql stable security definer set search_path = public as $$
  select is_developer()
      or exists (select 1 from role_permissions where role = app_role() and permission = p_permission and allowed)
$$;
create or replace function public.require_permission(p_permission text)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not has_permission(p_permission) then raise exception 'ليس لديك صلاحية لهذه العملية'; end if;
end; $$;

create or replace function public.teaches_class(p_class bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select app_role() is not null and exists (
    select 1 from teacher_class_subjects where teacher_id = auth.uid() and class_id = p_class)
$$;
create or replace function public.teaches_class_subject(p_class bigint, p_subject bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select app_role() is not null and exists (
    select 1 from teacher_class_subjects where teacher_id = auth.uid() and class_id = p_class and subject_id = p_subject)
$$;

-- ما يحتاجه الموقع عند فتح أي صفحة: هل يُسمح بالدخول؟ ولماذا لا؟ وما الصلاحيات؟
create or replace function public.get_access()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'allowed', app_role() is not null,
    'reason',  case when app_role() is not null then null
                    when p.suspended_by_platform or not p.is_active then 'account' else 'platform' end,
    'message', case when app_role() is null and p.is_active and not p.suspended_by_platform then s.stop_message end,
    'permissions', case when app_role() is null then '[]'::jsonb
      else coalesce((select jsonb_agg(distinct rp.permission) from role_permissions rp
                     where is_developer() or (rp.role = app_role() and rp.allowed)), '[]') end)
  from profiles p, platform_settings s where p.id = auth.uid() and s.id = 1
$$;

-- ========== 4) حماية الحسابات ==========
create or replace function public.guard_profile_role()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_old_role text := case when tg_op = 'INSERT' then null else old.role::text end;
  v_new_role text := case when tg_op = 'DELETE' then null else new.role::text end;
  v_row profiles := case when tg_op = 'DELETE' then old else new end;
  v_changed boolean := tg_op <> 'UPDATE';
begin
  if auth.uid() is null then return v_row; end if;   -- SQL Editor أو تسجيل حساب جديد
  if tg_op = 'UPDATE' then
    v_changed := (new.role, new.is_active, new.is_owner, new.suspended_by_platform)
                 is distinct from (old.role, old.is_active, old.is_owner, old.suspended_by_platform);
  end if;

  if is_developer() then
    if v_changed and v_row.id = auth.uid() then raise exception 'لا يمكنك تغيير دورك أو إيقاف حسابك'; end if;
    return v_row;
  end if;

  -- غير المطوّر: لا يمس حساب المطوّر، ولا يغيّر ما يخص صاحب المنصة
  if 'developer' in (v_old_role, v_new_role) then raise exception 'ليس لديك صلاحية على هذا الحساب'; end if;
  if v_changed then
    if v_row.id = auth.uid() then raise exception 'لا يمكنك تغيير دورك أو إيقاف حسابك'; end if;
    if v_row.is_owner or v_row.suspended_by_platform
       or (tg_op = 'UPDATE' and (old.is_owner or old.suspended_by_platform)) then
      raise exception 'حساب صاحب المنصة والحسابات الموقوفة من المزوّد لا تُدار من هنا';
    end if;
    if not is_admin_or_employee() or ('admin' in (v_old_role, v_new_role) and not is_admin()) then
      raise exception 'ليس لديك صلاحية لتغيير هذا الدور';
    end if;
  elsif v_row.id <> auth.uid() and v_old_role = 'admin' and not is_admin() then
    raise exception 'ليس لديك صلاحية لتعديل حساب مدير';
  end if;
  return v_row;
end; $$;
drop trigger if exists trg_guard_profile_role on public.profiles;
create trigger trg_guard_profile_role before insert or update or delete on public.profiles
  for each row execute function public.guard_profile_role();

-- ========== 5) صلاحيات العمليات ==========
-- نضيف سطر التحقق في أول الدوال الموجودة (من 002 و003) بدل تكرار نصها كاملاً هنا
do $$
declare f record; v_def text; v_check text;
begin
  for f in select * from (values
      ('save_grades_bulk', 'grades'), ('save_attendance_bulk', 'attendance'), ('clear_attendance_session', 'attendance'),
      ('save_evaluations_bulk', 'evaluations'), ('get_attendance_report', 'reports'), ('set_teacher_classes', 'assignments')
    ) x(name, permission) loop
    select pg_get_functiondef(p.oid) into strict v_def
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = f.name;
    v_check := format('perform require_permission(%L);', f.permission);
    if position(v_check in v_def) = 0 then
      execute regexp_replace(v_def, '\nbegin\s*\n', E'\nbegin\n  ' || v_check || E'\n');
    end if;
    select pg_get_functiondef(p.oid) into strict v_def
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = f.name;
    if position(v_check in v_def) = 0 then raise exception 'تعذّر تأمين الدالة %', f.name; end if;
  end loop;
end $$;

create or replace function public.set_platform_status(p_active boolean, p_message text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_developer() then raise exception 'هذه العملية للمطوّر فقط'; end if;
  update platform_settings set is_active = p_active, stop_message = coalesce(nullif(trim(p_message), ''), stop_message),
                               updated_at = now(), updated_by = auth.uid() where id = 1;
end; $$;

-- لتعيين المطوّر من SQL Editor فقط (لا تُستدعى من الموقع)
create or replace function public.make_developer(p_email text)
returns text language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  update profiles set role = 'developer'::user_role, is_active = true, is_owner = false, suspended_by_platform = false
  where lower(email) = lower(trim(p_email)) returning id into v_id;
  if v_id is null then raise exception 'لا يوجد حساب بهذا البريد: %', p_email; end if;
  return 'تم تعيين المطوّر: ' || p_email;
end; $$;

-- ========== 6) RLS ==========
alter table public.platform_settings enable row level security;
alter table public.role_permissions  enable row level security;
do $$
declare p record; t record;
begin
  for p in select policyname, tablename from pg_policies
           where schemaname = 'public' and tablename in
             ('profiles', 'stages', 'grade_levels', 'classes', 'subjects', 'students', 'teacher_subjects', 'teacher_class_subjects',
              'academic_terms', 'school_settings', 'error_logs', 'grades', 'attendance', 'platform_settings', 'role_permissions') loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;

  -- قراءة عامة لكل مستخدم مفعّل، والكتابة للإدارة حسب الصلاحية
  for t in select * from (values ('stages', 'structure'), ('grade_levels', 'structure'), ('classes', 'structure'), ('subjects', 'structure'),
                                 ('teacher_subjects', 'assignments'), ('academic_terms', 'terms')) x(name, permission) loop
    execute format('create policy "%s read" on public.%I for select using ((select app_role()) is not null)', t.name, t.name);
  end loop;
  for t in select * from (values ('stages', 'structure'), ('grade_levels', 'structure'), ('classes', 'structure'), ('subjects', 'structure'),
                                 ('teacher_subjects', 'assignments'), ('teacher_class_subjects', 'assignments'), ('academic_terms', 'terms'),
                                 ('students', 'students'), ('grades', 'grades'), ('attendance', 'attendance')) x(name, permission) loop
    execute format('create policy "%s write" on public.%I for all
                      using      ((select is_admin_or_employee()) and (select has_permission(%L)))
                      with check ((select is_admin_or_employee()) and (select has_permission(%L)))',
                   t.name, t.name, t.permission, t.permission);
  end loop;
end $$;

create policy "students read"   on public.students   for select using ((select is_admin_or_employee()) or teaches_class(class_id));
create policy "grades read"     on public.grades     for select using ((select is_admin_or_employee()) or can_access_class_subject(class_id, subject_id));
create policy "attendance read" on public.attendance for select using ((select is_admin_or_employee()) or can_access_class_subject(class_id, subject_id));
create policy "tcs read" on public.teacher_class_subjects for select
  using ((select is_admin_or_employee()) or (teacher_id = auth.uid() and (select app_role()) is not null));

-- كل مستخدم يقرأ ملفه، والإدارة تقرأ الجميع ما عدا المطوّر
create policy "profiles read" on public.profiles for select
  using (id = auth.uid() or (select is_developer()) or ((select is_admin_or_employee()) and role::text <> 'developer'));
create policy "profiles update own" on public.profiles for update
  using (id = auth.uid() and (select app_role()) is not null) with check (id = auth.uid());
create policy "profiles write" on public.profiles for all
  using      ((select is_admin_or_employee()) and (select has_permission('accounts')) and (role::text <> 'developer' or (select is_developer())))
  with check ((select is_admin_or_employee()) and (select has_permission('accounts')) and (role::text <> 'developer' or (select is_developer())));

create policy "settings read"   on public.school_settings for select using ((select app_role()) is not null);
create policy "settings update" on public.school_settings for update
  using ((select has_permission('settings'))) with check ((select has_permission('settings')));

create policy "logs insert" on public.error_logs for insert with check (auth.uid() is not null and user_id = auth.uid());
create policy "logs manage" on public.error_logs for all
  using      ((select has_permission('logs')) and ((select is_developer()) or user_role is distinct from 'developer'))
  with check ((select has_permission('logs')));

create policy "platform read" on public.platform_settings for select using ((select is_developer()));
create policy "permissions developer" on public.role_permissions for all
  using ((select is_developer())) with check ((select is_developer()));

-- ========== 7) صلاحيات التنفيذ ==========
revoke all on function public.make_developer(text) from public, anon, authenticated;
revoke all on function public.get_access(), public.set_platform_status(boolean, text) from public, anon;
grant execute on function public.get_access(), public.set_platform_status(boolean, text) to authenticated;

commit;

notify pgrst, 'reload schema';

-- ============================================================================
-- تعيين حساب المطوّر (مرة واحدة):
--   1) Supabase ← Authentication ← Users ← Add user، وفعّل Auto Confirm User.
--   2) في SQL Editor شغّل السطر التالي ببريدك:
--        select public.make_developer('developer@example.com');
-- ============================================================================
