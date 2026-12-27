-- ============================================================================
-- 006 — متابعة المعلمين: من رصد الغياب والمشاركة ومن لم يرصد، بصلاحية يمنحها المدير لكل موظف
-- شغّله مرة واحدة في Supabase SQL Editor بعد 005. إعادة تشغيله آمنة.
-- ============================================================================
reset role;   -- يرجع لمالك الجداول (postgres) لو المحرر مضبوط على دور آخر
begin;

-- ========== 1) الصلاحية ==========
-- المدير يملكها بدوره (يتحكم فيها المطوّر)، والموظف تُمنح له بالاسم في user_permissions
insert into public.role_permissions (role, permission, allowed) values ('admin', 'followup', true) on conflict do nothing;

create table if not exists public.user_permissions (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  permission text not null check (permission in ('followup')),
  granted_at timestamptz not null default now(),
  primary key (user_id, permission)
);
alter table public.user_permissions enable row level security;
drop policy if exists "user permissions admin" on public.user_permissions;
create policy "user permissions admin" on public.user_permissions for all
  using      ((select is_admin()) and (select has_permission(permission)))
  with check ((select is_admin()) and (select has_permission(permission)));

-- صلاحيات المستخدم الحالي: صلاحيات دوره + ما مُنح له بالاسم.
-- المنح للموظفين فقط، ويتوقف لو أوقف المطوّر الصلاحية عن المدير نفسه.
create or replace function public.my_permissions()
returns setof text language sql stable security definer set search_path = public as $$
  select rp.permission from role_permissions rp where is_developer() or (rp.role = app_role() and rp.allowed)
  union
  select up.permission from user_permissions up
  join role_permissions rp on rp.role = 'admin' and rp.permission = up.permission and rp.allowed
  where up.user_id = auth.uid() and app_role() = 'employee'
$$;

create or replace function public.has_permission(p_permission text)
returns boolean language sql stable security definer set search_path = public as $$
  select is_developer() or p_permission in (select my_permissions())
$$;

create or replace function public.get_access()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'allowed', app_role() is not null,
    'reason',  case when app_role() is not null then null
                    when p.suspended_by_platform or not p.is_active then 'account' else 'platform' end,
    'message', case when app_role() is null and p.is_active and not p.suspended_by_platform then s.stop_message end,
    'permissions', coalesce((select jsonb_agg(x) from my_permissions() x), '[]'))
  from profiles p, platform_settings s where p.id = auth.uid() and s.id = 1
$$;

-- ========== 2) الحصص المرصودة ==========
-- صف لكل حصة مرصودة، ومن رصدها (آخر من حفظها)
create or replace function public.get_followup_sessions(p_from date, p_to date, p_class_id bigint default null, p_subject_id bigint default null)
returns table (
  class_id bigint, subject_id bigint, att_date date, period_no smallint, teacher_id uuid, teacher_name text,
  present int, absent int, late int, excused int, participated int, homework int, saved_at timestamptz
) language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform require_permission('followup');
  return query
  select x.class_id, x.subject_id, x.att_date, x.period_no, x.teacher_id, p.full_name,
         x.present, x.absent, x.late, x.excused, x.participated, x.homework, x.saved_at
  from (
    select a.class_id, a.subject_id, a.att_date, a.period_no,
           (array_agg(a.teacher_id order by a.updated_at desc))[1] as teacher_id,
           (count(*) filter (where a.status = 'present'))::int as present,
           (count(*) filter (where a.status = 'absent'))::int  as absent,
           (count(*) filter (where a.status = 'late'))::int    as late,
           (count(*) filter (where a.status = 'excused'))::int as excused,
           (count(*) filter (where a.participated))::int       as participated,
           (count(*) filter (where a.homework1 or a.homework2))::int as homework,
           max(a.updated_at) as saved_at
    from attendance a
    where a.att_date between p_from and p_to and a.subject_id is not null
      and (p_class_id is null or a.class_id = p_class_id)
      and (p_subject_id is null or a.subject_id = p_subject_id)
    group by a.class_id, a.subject_id, a.att_date, a.period_no
  ) x
  left join profiles p on p.id = x.teacher_id
  order by x.att_date desc, x.period_no desc;
end; $$;

-- ========== 3) ملخص كل معلم في كل فصل ومادة مسندة له ==========
-- JSON لتفادي حد الـ 1000 صف. المعلم بلا إسناد يظهر بصف واحد بدون فصل.
-- by_others = حصص رصدها غير معلمي هذه المادة في هذا الفصل (الإدارة نيابة عن المعلم)
create or replace function public.get_teacher_followup(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform require_permission('followup');
  return coalesce((
    with sessions as materialized (select * from get_followup_sessions(p_from, p_to))
    select jsonb_agg(to_jsonb(r) order by r.teacher_name, r.teacher_id, r.class_name, r.subject_name)
    from (
      select p.id as teacher_id, p.full_name as teacher_name,
             t.class_id, concat_ws(' / ', gl.name, c.name) as class_name, t.subject_id, sb.name as subject_name,
             s.sessions, s.with_participation, s.with_homework, s.absent, s.by_others,
             (select max(a.att_date) from attendance a
              where a.class_id = t.class_id and a.subject_id = t.subject_id and a.teacher_id = p.id) as last_date
      from profiles p
      left join teacher_class_subjects t on t.teacher_id = p.id
      left join classes c       on c.id = t.class_id
      left join grade_levels gl on gl.id = c.grade_level_id
      left join subjects sb     on sb.id = t.subject_id
      cross join lateral (
        select count(*) filter (where x.teacher_id = p.id)                          as sessions,
               count(*) filter (where x.teacher_id = p.id and x.participated > 0)   as with_participation,
               count(*) filter (where x.teacher_id = p.id and x.homework > 0)       as with_homework,
               coalesce(sum(x.absent) filter (where x.teacher_id = p.id), 0)        as absent,
               count(*) filter (where not exists (
                 select 1 from teacher_class_subjects o
                 where o.teacher_id = x.teacher_id and o.class_id = x.class_id and o.subject_id = x.subject_id)) as by_others
        from sessions x where x.class_id = t.class_id and x.subject_id = t.subject_id
      ) s
      where p.role::text = 'teacher' and p.is_active and not p.suspended_by_platform
    ) r), '[]');
end; $$;

revoke all on function public.my_permissions(), public.get_followup_sessions(date, date, bigint, bigint),
                       public.get_teacher_followup(date, date) from public, anon;
grant execute on function public.my_permissions(), public.get_followup_sessions(date, date, bigint, bigint),
                          public.get_teacher_followup(date, date) to authenticated;

commit;

notify pgrst, 'reload schema';
