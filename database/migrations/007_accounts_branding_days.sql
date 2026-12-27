-- ============================================================================
-- 007 — هوية المؤسسة وشعارها، صورة الحساب، تعيين كلمة المرور، أيام الدراسة لكل ترم،
--       واطلاع الموظف على رصد المعلم بدون تعديل
-- شغّله مرة واحدة في Supabase SQL Editor بعد 006. إعادة تشغيله آمنة.
-- ============================================================================
reset role;   -- يرجع لمالك الجداول (postgres) لو المحرر مضبوط على دور آخر
begin;

-- صورة محفوظة كنص (الموقع يصغّرها قبل الحفظ). الشكل محدد بدقة حتى لا يُحفظ فيها أي شيء غير صورة
create or replace function public.is_image_data(p_value text, p_max int)
returns boolean language sql immutable as $$
  select length(p_value) <= p_max and p_value ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$'
$$;

-- ========== 1) هوية المؤسسة ==========
create table if not exists public.branding (
  id int primary key default 1 check (id = 1),
  name             text not null default 'مدارس جيل الإبداع' check (length(trim(name)) between 1 and 100),
  certificate_name text not null default 'مدارس جيل الابداع المتوسطة بنين بمكة المكرمة' check (length(trim(certificate_name)) between 1 and 150),
  logo             text check (logo is null or is_image_data(logo, 400000)),   -- فارغ = شعار الموقع الأصلي
  updated_at timestamptz not null default now()
);
insert into public.branding (id) values (1) on conflict do nothing;
alter table public.branding enable row level security;
drop policy if exists "branding read"   on public.branding;
drop policy if exists "branding update" on public.branding;
create policy "branding read"   on public.branding for select using (true);   -- تظهر في شاشة الدخول قبل تسجيل الدخول
create policy "branding update" on public.branding for update using ((select is_admin())) with check ((select is_admin()));
grant select on public.branding to anon, authenticated;

-- ========== 2) صورة الحساب ==========
create table if not exists public.user_avatars (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  image      text not null check (is_image_data(image, 150000)),
  updated_at timestamptz not null default now()
);
alter table public.user_avatars enable row level security;
drop policy if exists "avatars own" on public.user_avatars;
create policy "avatars own" on public.user_avatars for all
  using      (user_id = auth.uid() and (select app_role()) is not null)
  with check (user_id = auth.uid() and (select app_role()) is not null);

-- ========== 3) تعيين كلمة مرور جديدة ==========
-- للمدير والمطوّر فقط، وبنفس حدود إدارة الحسابات: لا أحد يغيّر كلمة مرور المطوّر، ولا مدير يغيّر كلمة مرور صاحب المنصة.
create or replace function public.reset_user_password(p_user_id uuid, p_password text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_target profiles%rowtype;
begin
  if not is_admin() then raise exception 'تغيير كلمات المرور للمدير فقط'; end if;
  if p_user_id = auth.uid() then raise exception 'غيّر كلمة مرورك من نافذة «حسابي»'; end if;
  select * into v_target from profiles where id = p_user_id;
  if v_target.id is null or v_target.role::text = 'developer'
     or (not is_developer() and (v_target.is_owner or v_target.suspended_by_platform)) then
    raise exception 'ليس لديك صلاحية على هذا الحساب';
  end if;
  if length(coalesce(p_password, '')) < 8 or octet_length(p_password) > 72 then
    raise exception 'كلمة المرور من 8 إلى 72 حرفاً';
  end if;

  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf', 10)) where id = p_user_id;
  if not found then raise exception 'لا يوجد حساب دخول لهذا المستخدم'; end if;
  -- خروج الحساب من كل الأجهزة المفتوحة عليها
  if to_regclass('auth.sessions') is not null then
    execute 'delete from auth.sessions where user_id = $1' using p_user_id;
  end if;
end; $$;

-- ========== 4) أيام الدراسة لكل ترم ==========
-- 0 = الأحد ... 6 = السبت. محفوظة مع الترم، فتغييرها في ترم جديد لا يغيّر تقارير الترمات السابقة.
alter table public.academic_terms add column if not exists school_days smallint[] not null default '{0,1,2,3,4}';
alter table public.academic_terms drop constraint if exists academic_terms_school_days;
alter table public.academic_terms add constraint academic_terms_school_days
  check (cardinality(school_days) between 1 and 7 and school_days <@ '{0,1,2,3,4,5,6}'::smallint[]);

create or replace function public.guard_school_days()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.school_days is distinct from old.school_days and not is_admin() then
    raise exception 'أيام الدراسة يغيّرها المدير فقط';
  end if;
  return new;
end; $$;
drop trigger if exists trg_guard_school_days on public.academic_terms;
create trigger trg_guard_school_days before update on public.academic_terms
  for each row execute function public.guard_school_days();

-- الأسبوع يبدأ السبت في المؤسسات التي تعمل يوم السبت، والأحد في غيرها
alter table public.student_evaluations drop constraint if exists student_evaluations_week_start_check;
alter table public.student_evaluations add constraint student_evaluations_week_start_check
  check (extract(dow from week_start) in (0, 6));

-- ========== 5) الصلاحيات ==========
-- الرصد للمعلم والمدير فقط. الموظف يطّلع عليه بدون تعديل لو منحه المدير attendance_view
delete from public.role_permissions where role = 'employee' and permission = 'attendance';
insert into public.role_permissions (role, permission, allowed) values ('admin', 'attendance_view', true) on conflict do nothing;

alter table public.user_permissions drop constraint if exists user_permissions_permission_check;
alter table public.user_permissions add constraint user_permissions_permission_check
  check (permission in ('followup', 'attendance_view', 'fees', 'whatsapp'));

do $$
declare f text; v_def text;
  v_old constant text := 'if not (is_admin_or_employee() or teaches_class(p_class_id))';
  v_new constant text := 'if not (is_admin() or has_permission(''attendance_view'') or teaches_class(p_class_id))';
begin
  foreach f in array array['get_week_slots', 'get_session_roll'] loop
    select pg_get_functiondef(p.oid) into strict v_def from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = f;
    if position(v_new in v_def) > 0 then continue; end if;
    if position(v_old in v_def) = 0 then raise exception 'تعذّر تأمين الدالة %', f; end if;
    execute replace(v_def, v_old, v_new);
  end loop;
end $$;

-- ========== 6) متابعة المعلمين أسبوعاً بأسبوع ==========
-- p_from = بداية أول أسبوع في الترم، و week_no يبدأ من صفر
create or replace function public.get_followup_weeks(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform require_permission('followup');
  return coalesce((
    select jsonb_agg(to_jsonb(r)) from (
      select s.teacher_id, s.class_id, s.subject_id, (s.att_date - p_from) / 7 as week_no,
             count(*) as sessions, count(*) filter (where s.participated > 0) as with_participation
      from get_followup_sessions(p_from, p_to) s
      group by 1, 2, 3, 4) r), '[]');
end; $$;

revoke all on function public.reset_user_password(uuid, text), public.get_followup_weeks(date, date) from public, anon;
grant execute on function public.reset_user_password(uuid, text), public.get_followup_weeks(date, date) to authenticated;

commit;

notify pgrst, 'reload schema';
