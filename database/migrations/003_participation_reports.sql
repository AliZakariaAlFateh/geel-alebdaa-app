-- ============================================================================
-- مدارس جيل الإبداع — الترقية الخامسة
-- المشاركة والواجبات، الاحتساب التلقائي، إسناد الفصول للمعلمين، التقارير،
-- التقييم الأسبوعي، جوالات الطلاب، سجل الأخطاء، والربط مع نظام بصمة الوجه.
--
-- التشغيل: Supabase → SQL Editor → الصق الملف كاملاً → Run
--   • شغّله بعد Fourth_Attendance_Supabase_SQL.txt وقبل رفع نسخة الموقع الجديدة.
--   • آمن للتشغيل أكثر من مرة، وكله داخل Transaction: لو حصل خطأ لا يتغير شيء.
--   • لا يحذف أي درجات أو حضور قديم.
-- ============================================================================
begin;

-- ========== 0) التأكد من المتطلبات ==========
do $$
begin
  if to_regclass('public.attendance') is null or to_regclass('public.academic_terms') is null then
    raise exception 'شغّل ملف Fourth_Attendance_Supabase_SQL.txt أولاً';
  end if;
  if (select format_type(atttypid, atttypmod) from pg_attribute
      where attrelid = 'public.students'::regclass and attname = 'id') <> 'bigint' then
    raise exception 'هذا الملف يتوقع أن تكون أرقام الجداول من نوع bigint';
  end if;
end $$;

-- ========== 1) الصلاحيات ==========
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false)
$$;

-- كل حساب جديد يبدأ "مدرس" بلا فصول؛ الإدارة فقط ترفع الدور بعد ذلك.
-- (قبلها كان أي شخص يقدر يسجّل نفسه مديراً عن طريق المفتاح العام للموقع)
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, email, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
    new.email,
    'teacher'
  )
  on conflict (id) do update set
    full_name = excluded.full_name,
    email = excluded.email;
  return new;
end; $$;

-- المستخدم يعدّل بياناته لكن لا يغيّر دوره، ومنح دور المدير للمدير فقط.
create or replace function public.guard_profile_role()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- auth.uid() فارغ = تشغيل من SQL Editor
  if auth.uid() is null or public.is_admin() then return new; end if;
  if new.role is distinct from old.role or new.is_active is distinct from old.is_active then
    if not public.is_admin_or_employee() or new.role = 'admin' or old.role = 'admin' then
      raise exception 'ليس لديك صلاحية لتغيير هذا الدور';
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists trg_guard_profile_role on public.profiles;
create trigger trg_guard_profile_role before update on public.profiles
  for each row execute function public.guard_profile_role();

-- ========== 2) إسناد المعلم: مادة + فصل ==========
do $$
begin
  if to_regclass('public.teacher_class_subjects') is null then
    create table public.teacher_class_subjects (
      teacher_id uuid   not null references public.profiles(id) on delete cascade,
      subject_id bigint not null references public.subjects(id) on delete cascade,
      class_id   bigint not null references public.classes(id)  on delete cascade,
      created_at timestamptz not null default now(),
      primary key (teacher_id, subject_id, class_id)
    );
    -- استنتاج الإسنادات الحالية من الدرجات والحضور المسجل فعلاً حتى لا يتوقف عمل أي معلم
    insert into public.teacher_class_subjects (teacher_id, subject_id, class_id)
    select distinct x.teacher_id, x.subject_id, x.class_id
    from (select teacher_id, subject_id, class_id from public.grades
          union select teacher_id, subject_id, class_id from public.attendance) x
    join public.profiles p on p.id = x.teacher_id and p.role = 'teacher'
    join public.teacher_subjects ts on ts.teacher_id = x.teacher_id and ts.subject_id = x.subject_id
    where x.class_id is not null;
  end if;
end $$;
create index if not exists idx_tcs_class on public.teacher_class_subjects(class_id, subject_id);

create or replace function public.teaches_class(p_class bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.teacher_class_subjects
                 where teacher_id = auth.uid() and class_id = p_class)
$$;

create or replace function public.teaches_class_subject(p_class bigint, p_subject bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.teacher_class_subjects
                 where teacher_id = auth.uid() and class_id = p_class and subject_id = p_subject)
$$;

create or replace function public.can_access_class_subject(p_class bigint, p_subject bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin_or_employee()
      or (p_subject is not null and public.teaches_class_subject(p_class, p_subject))
$$;

-- يحدد فصول المعلم في مادة معينة (القائمة الجديدة تستبدل القديمة)
create or replace function public.set_teacher_classes(p_teacher uuid, p_subject bigint, p_class_ids bigint[])
returns int language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  if not is_admin_or_employee() then raise exception 'ليس لديك صلاحية لإسناد المواد'; end if;
  insert into teacher_subjects (teacher_id, subject_id)
  select p_teacher, p_subject
  where not exists (select 1 from teacher_subjects where teacher_id = p_teacher and subject_id = p_subject);

  delete from teacher_class_subjects
  where teacher_id = p_teacher and subject_id = p_subject and not (class_id = any (p_class_ids));

  insert into teacher_class_subjects (teacher_id, subject_id, class_id)
  select p_teacher, p_subject, c.id from classes c where c.id = any (p_class_ids)
  on conflict do nothing;

  select count(*) into v_count from teacher_class_subjects
  where teacher_id = p_teacher and subject_id = p_subject;
  return v_count;
end; $$;

create or replace function public.on_teacher_subject_deleted()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from teacher_class_subjects where teacher_id = old.teacher_id and subject_id = old.subject_id;
  return old;
end; $$;
drop trigger if exists trg_teacher_subject_deleted on public.teacher_subjects;
create trigger trg_teacher_subject_deleted after delete on public.teacher_subjects
  for each row execute function public.on_teacher_subject_deleted();

-- ========== 3) أعمدة جديدة ==========
alter table public.students
  add column if not exists student_phone  text,
  add column if not exists guardian_phone text;

alter table public.subjects add column if not exists absence_max_score       numeric(5,2) default 5;
alter table public.subjects add column if not exists participation_max_score numeric(5,2) not null default 5;

alter table public.attendance
  add column if not exists participated   boolean not null default false,
  add column if not exists homework1      boolean not null default false,
  add column if not exists homework2      boolean not null default false,
  add column if not exists att_date_hijri text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'students_phones_e164') then
    alter table public.students add constraint students_phones_e164 check (
      (student_phone  is null or student_phone  ~ '^\+[1-9][0-9]{6,14}$') and
      (guardian_phone is null or guardian_phone ~ '^\+[1-9][0-9]{6,14}$'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'attendance_participation_needs_presence') then
    alter table public.attendance add constraint attendance_participation_needs_presence
      check (not participated or status in ('present', 'late'));
  end if;

  alter table public.grades add column if not exists participation_score numeric(5,2);
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'grades' and column_name = 'absence_manual') then
    alter table public.grades add column absence_manual       boolean not null default false;
    alter table public.grades add column participation_manual boolean not null default false;
    -- درجات الغياب المكتوبة يدوياً قبل الترقية تبقى كما هي ولا يغيّرها الاحتساب التلقائي
    update public.grades set absence_manual = true where absence_score is not null;
  end if;
end $$;

alter table public.grades add column if not exists total_score numeric(7,2)
  generated always as (
    case when score is null and absence_score is null and participation_score is null then null
         else coalesce(score, 0) + coalesce(absence_score, 0) + coalesce(participation_score, 0) end
  ) stored;

create index if not exists idx_attendance_subject_date on public.attendance(subject_id, att_date);

-- ========== 4) إعدادات المؤسسة (معادلات الاحتساب) ==========
create table if not exists public.school_settings (
  id int primary key default 1 check (id = 1),
  absences_per_point     int          not null default 3 check (absences_per_point between 1 and 100),
  late_absence_weight    numeric(4,2) not null default 0 check (late_absence_weight between 0 and 1),
  excused_absence_weight numeric(4,2) not null default 0 check (excused_absence_weight between 0 and 1),
  activities_per_point   int          not null default 4 check (activities_per_point between 1 and 100),
  score_step             numeric(4,2) not null default 1 check (score_step in (0.25, 0.5, 1)),
  default_phone_country  text         not null default 'sa' check (default_phone_country ~ '^[a-z]{2}$'),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
insert into public.school_settings (id) values (1) on conflict do nothing;

-- ========== 5) الاحتساب التلقائي ==========
create or replace function public.calc_absence_score(p_absences numeric, p_max numeric, p_per_point int, p_step numeric)
returns numeric language sql immutable as $$
  select greatest(0, p_max - floor((p_absences / p_per_point) / p_step) * p_step)
$$;

create or replace function public.calc_participation_score(p_activities numeric, p_max numeric, p_per_point int, p_step numeric)
returns numeric language sql immutable as $$
  select least(p_max, floor((p_activities / p_per_point) / p_step) * p_step)
$$;

-- مجاميع كل طالب في كل مادة وترم. المصدر الوحيد لكل الأرقام التلقائية.
-- يتبع الطالب نفسه وليس الفصل، فلا يضيع رصيده عند النقل.
create or replace function public.attendance_totals(p_class bigint, p_subject bigint, p_term text)
returns table (
  student_id bigint, subject_id bigint, term_code text,
  sessions int, present int, absent int, late int, excused int,
  participations int, homework1 int, homework2 int,
  absence_auto numeric, participation_auto numeric
) language sql stable security definer set search_path = public as $$
  with agg as (
    select a.student_id, a.subject_id, t.code,
           count(*)::int                                      as sessions,
           (count(*) filter (where a.status = 'present'))::int as present,
           (count(*) filter (where a.status = 'absent'))::int  as absent,
           (count(*) filter (where a.status = 'late'))::int    as late,
           (count(*) filter (where a.status = 'excused'))::int as excused,
           (count(*) filter (where a.participated))::int       as participations,
           (count(*) filter (where a.homework1))::int          as homework1,
           (count(*) filter (where a.homework2))::int          as homework2
    from attendance a
    join academic_terms t on a.att_date between t.start_date and t.end_date
    join students s on s.id = a.student_id
    where a.subject_id is not null
      and (p_class   is null or s.class_id   = p_class)
      and (p_subject is null or a.subject_id = p_subject)
      and (p_term    is null or t.code       = p_term)
    group by a.student_id, a.subject_id, t.code
  )
  select g.student_id, g.subject_id, g.code, g.sessions, g.present, g.absent, g.late, g.excused,
         g.participations, g.homework1, g.homework2,
         calc_absence_score(g.absent + g.late * c.late_absence_weight + g.excused * c.excused_absence_weight,
                            coalesce(sb.absence_max_score, 0)::numeric, c.absences_per_point, c.score_step),
         calc_participation_score(g.participations + g.homework1 + g.homework2,
                                  sb.participation_max_score, c.activities_per_point, c.score_step)
  from agg g
  join subjects sb on sb.id = g.subject_id
  cross join (select * from school_settings where id = 1) c
$$;

-- يحدّث الدرجات غير المعدّلة يدوياً. null = الكل.
create or replace function public.recalc_grades(p_class bigint, p_subject bigint, p_term text)
returns int language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  update grades g set
    absence_score       = case when g.absence_manual       then g.absence_score       else t.absence_auto end,
    participation_score = case when g.participation_manual then g.participation_score else t.participation_auto end,
    updated_at = now()
  from attendance_totals(p_class, p_subject, p_term) t
  where g.student_id = t.student_id and g.subject_id = t.subject_id and g.term = t.term_code
    and ((not g.absence_manual       and g.absence_score       is distinct from t.absence_auto) or
         (not g.participation_manual and g.participation_score is distinct from t.participation_auto));
  get diagnostics v_count = row_count;

  -- نطاق محدد (مثلاً بعد مسح حصة): من لم يعد له أي رصد تُفرّغ درجته التلقائية
  if p_class is not null and p_subject is not null and p_term is not null then
    update grades g set
      absence_score       = case when g.absence_manual       then g.absence_score       end,
      participation_score = case when g.participation_manual then g.participation_score end
    where g.subject_id = p_subject and g.term = p_term
      and g.student_id in (select id from students where class_id = p_class)
      and not exists (select 1 from attendance_totals(p_class, p_subject, p_term) t where t.student_id = g.student_id)
      and ((not g.absence_manual and g.absence_score is not null) or
           (not g.participation_manual and g.participation_score is not null));
  end if;
  return v_count;
end; $$;

create or replace function public.on_settings_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform recalc_grades(null, null, null);
  return null;
end; $$;
drop trigger if exists trg_settings_changed on public.school_settings;
create trigger trg_settings_changed after update on public.school_settings
  for each row execute function public.on_settings_changed();

create or replace function public.on_subject_max_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform recalc_grades(null, new.id, null);
  return null;
end; $$;
drop trigger if exists trg_subject_max_changed on public.subjects;
create trigger trg_subject_max_changed after update on public.subjects
  for each row when (old.absence_max_score is distinct from new.absence_max_score
                  or old.participation_max_score is distinct from new.participation_max_score)
  execute function public.on_subject_max_changed();

create or replace function public.on_term_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform recalc_grades(null, null, new.code);
  return null;
end; $$;
drop trigger if exists trg_term_changed on public.academic_terms;
create trigger trg_term_changed after insert or update on public.academic_terms
  for each row execute function public.on_term_changed();

-- ========== 6) نقل الطلاب بين الفصول ==========
create table if not exists public.student_transfers (
  id bigint generated by default as identity primary key,
  student_id    bigint not null references public.students(id) on delete cascade,
  from_class_id bigint references public.classes(id) on delete set null,
  to_class_id   bigint references public.classes(id) on delete set null,
  transferred_by uuid references public.profiles(id) on delete set null,
  transferred_at timestamptz not null default now()
);
create index if not exists idx_transfers_student on public.student_transfers(student_id);

-- أي تغيير لفصل الطالب يُسجَّل، وتنتقل درجاته معه للفصل الجديد
create or replace function public.on_student_transferred()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into student_transfers (student_id, from_class_id, to_class_id, transferred_by)
  values (new.id, old.class_id, new.class_id, auth.uid());
  update grades set class_id = new.class_id where student_id = new.id;
  return null;
end; $$;
drop trigger if exists trg_student_transferred on public.students;
create trigger trg_student_transferred after update of class_id on public.students
  for each row when (old.class_id is distinct from new.class_id)
  execute function public.on_student_transferred();

-- ========== 7) دفتر الدرجات ==========
create or replace function public.get_class_gradebook(p_class_id bigint, p_subject_id bigint, p_term text)
returns table (
  student_id bigint, full_name text, score numeric,
  absence_score numeric, participation_score numeric, total_score numeric,
  absence_manual boolean, participation_manual boolean,
  absence_auto numeric, participation_auto numeric,
  sessions int, absent int, late int, activities int
) language plpgsql stable security definer set search_path = public as $$
begin
  if not can_access_class_subject(p_class_id, p_subject_id) then
    raise exception 'ليس لديك صلاحية لعرض درجات هذا الفصل في هذه المادة';
  end if;
  return query
  select s.id, s.full_name, g.score,
         case when coalesce(g.absence_manual, false)       then g.absence_score       else coalesce(t.absence_auto, g.absence_score) end,
         case when coalesce(g.participation_manual, false) then g.participation_score else coalesce(t.participation_auto, g.participation_score) end,
         g.total_score,
         coalesce(g.absence_manual, false), coalesce(g.participation_manual, false),
         t.absence_auto, t.participation_auto,
         coalesce(t.sessions, 0), coalesce(t.absent, 0), coalesce(t.late, 0),
         coalesce(t.participations + t.homework1 + t.homework2, 0)
  from students s
  left join grades g on g.student_id = s.id and g.subject_id = p_subject_id and g.term = p_term
  left join attendance_totals(p_class_id, p_subject_id, p_term) t on t.student_id = s.id
  where s.class_id = p_class_id and s.is_active
  order by s.full_name;
end; $$;

-- خانة الغياب/المشاركة الفارغة = احتساب تلقائي. القيمة المختلفة عن التلقائي = تعديل يدوي ثابت.
create or replace function public.save_grades_bulk(
  p_class_id bigint, p_subject_id bigint, p_term text, p_rows jsonb
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_subject subjects%rowtype;
  v_bad text;
begin
  if not can_access_class_subject(p_class_id, p_subject_id) then
    raise exception 'ليس لديك صلاحية لإدخال درجات هذه المادة لهذا الفصل';
  end if;
  select * into v_subject from subjects where id = p_subject_id;

  select s.full_name into v_bad
  from jsonb_array_elements(p_rows) r
  join students s on s.id = (r->>'student_id')::bigint
  where nullif(r->>'score', '')::numeric               not between 0 and v_subject.max_score
     or nullif(r->>'absence_score', '')::numeric       not between 0 and coalesce(v_subject.absence_max_score, 0)
     or nullif(r->>'participation_score', '')::numeric not between 0 and v_subject.participation_max_score
  limit 1;
  if v_bad is not null then
    raise exception 'توجد درجة خارج الحد المسموح للطالب: %', v_bad;
  end if;

  insert into grades as g (student_id, subject_id, class_id, teacher_id, term, score,
                           absence_score, participation_score, absence_manual, participation_manual)
  select y.student_id, p_subject_id, p_class_id, auth.uid(), p_term, y.score,
         case when y.abs_manual  then y.abs_value  else y.absence_auto end,
         case when y.part_manual then y.part_value else y.participation_auto end,
         y.abs_manual, y.part_manual
  from (
    select x.*, t.absence_auto, t.participation_auto,
           x.abs_value  is not null and (t.absence_auto is null
             or coalesce(x.abs_flag,  x.abs_value  is distinct from t.absence_auto))       as abs_manual,
           x.part_value is not null and (t.participation_auto is null
             or coalesce(x.part_flag, x.part_value is distinct from t.participation_auto)) as part_manual
    from (
      select s.id as student_id,
             nullif(r->>'score', '')::numeric               as score,
             nullif(r->>'absence_score', '')::numeric       as abs_value,
             nullif(r->>'participation_score', '')::numeric as part_value,
             (r->>'absence_manual')::boolean                as abs_flag,
             (r->>'participation_manual')::boolean          as part_flag
      from jsonb_array_elements(p_rows) r
      join students s on s.id = (r->>'student_id')::bigint and s.class_id = p_class_id
    ) x
    left join attendance_totals(p_class_id, p_subject_id, p_term) t on t.student_id = x.student_id
  ) y
  where y.score is not null or y.abs_value is not null or y.part_value is not null
     or y.absence_auto is not null
     or exists (select 1 from grades e
                where e.student_id = y.student_id and e.subject_id = p_subject_id and e.term = p_term)
  on conflict (student_id, subject_id, term) do update set
    score                = excluded.score,
    absence_score        = excluded.absence_score,
    participation_score  = excluded.participation_score,
    absence_manual       = excluded.absence_manual,
    participation_manual = excluded.participation_manual,
    teacher_id           = excluded.teacher_id,
    class_id             = excluded.class_id,
    updated_at           = now();
end; $$;

-- ========== 8) رصد الحضور ==========
-- حصص الأسبوع للفصل: المعلم يرى أن الحصة مشغولة بمادة أخرى بدون تفاصيل طلابها
create or replace function public.get_week_slots(p_class_id bigint, p_from date, p_to date)
returns table (
  att_date date, period_no smallint, subject_id bigint, subject_name text, teacher_name text,
  present int, absent int, late int, excused int, can_edit boolean
) language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_admin_or_employee() or teaches_class(p_class_id)) then
    raise exception 'ليس لديك صلاحية لعرض هذا الفصل';
  end if;
  return query
  select x.att_date, x.period_no, x.subject_id, sb.name, p.full_name,
         case when x.ok then x.present end, case when x.ok then x.absent end,
         case when x.ok then x.late end,    case when x.ok then x.excused end, x.ok
  from (
    select a.att_date, a.period_no, max(a.subject_id) as subject_id,
           (array_agg(a.teacher_id order by a.updated_at desc))[1] as teacher_id,
           (count(*) filter (where a.status = 'present'))::int as present,
           (count(*) filter (where a.status = 'absent'))::int  as absent,
           (count(*) filter (where a.status = 'late'))::int    as late,
           (count(*) filter (where a.status = 'excused'))::int as excused,
           (max(a.subject_id) is null or can_access_class_subject(p_class_id, max(a.subject_id))) as ok
    from attendance a
    where a.class_id = p_class_id and a.att_date between p_from and p_to
    group by a.att_date, a.period_no
  ) x
  left join subjects sb on sb.id = x.subject_id
  left join profiles p on p.id = x.teacher_id
  order by x.att_date, x.period_no;
end; $$;

create or replace function public.slot_taken_by_other(p_class_id bigint, p_date date, p_period int)
returns text language sql stable security definer set search_path = public as $$
  select sb.name from attendance a join subjects sb on sb.id = a.subject_id
  where a.class_id = p_class_id and a.att_date = p_date and a.period_no = p_period
    and not can_access_class_subject(p_class_id, a.subject_id)
  limit 1
$$;

-- حضور بوابة المدرسة (يملؤه نظام بصمة الوجه)
create table if not exists public.gate_attendance (
  student_id bigint not null references public.students(id) on delete cascade,
  att_date   date   not null,
  status     text   not null check (status in ('present', 'absent', 'late', 'excused')),
  check_in   time,
  updated_at timestamptz not null default now(),
  primary key (student_id, att_date)
);

create or replace function public.get_session_roll(p_class_id bigint, p_date date, p_period int)
returns table (
  student_id bigint, full_name text, status text,
  participated boolean, homework1 boolean, homework2 boolean, note text,
  recorded boolean, locked boolean, gate_status text
) language plpgsql stable security definer set search_path = public as $$
declare v_other text;
begin
  if not (is_admin_or_employee() or teaches_class(p_class_id)) then
    raise exception 'ليس لديك صلاحية لعرض هذا الفصل';
  end if;
  v_other := slot_taken_by_other(p_class_id, p_date, p_period);
  if v_other is not null then raise exception 'هذه الحصة مرصودة لمادة أخرى: %', v_other; end if;

  return query
  select s.id, s.full_name,
         case when a.class_id = p_class_id then a.status end,
         coalesce(a.participated, false), coalesce(a.homework1, false), coalesce(a.homework2, false),
         case when a.class_id = p_class_id then a.note end,
         coalesce(a.class_id = p_class_id, false),
         coalesce(a.class_id <> p_class_id, false),   -- كان في فصل آخر وقت هذه الحصة
         ga.status
  from students s
  left join attendance a on a.student_id = s.id and a.att_date = p_date and a.period_no = p_period
  left join gate_attendance ga on ga.student_id = s.id and ga.att_date = p_date
  where s.class_id = p_class_id and s.is_active
  order by s.full_name;
end; $$;

create or replace function public.save_attendance_bulk(p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_count int;
  v_other text;
  v_old_subjects bigint[];
  r record;
begin
  if v_uid is null then raise exception 'غير مسجل الدخول'; end if;

  for r in select distinct x.class_id, x.subject_id, x.att_date, x.period_no
           from jsonb_populate_recordset(null::attendance, p_rows) x loop
    if not can_access_class_subject(r.class_id, r.subject_id) then
      raise exception 'ليس لديك صلاحية لرصد هذه المادة لهذا الفصل';
    end if;
    if r.att_date > (now() at time zone 'Asia/Riyadh')::date then
      raise exception 'لا يمكن رصد يوم قادم';
    end if;
    v_other := slot_taken_by_other(r.class_id, r.att_date, r.period_no);
    if v_other is not null then raise exception 'هذه الحصة مرصودة لمادة أخرى: %', v_other; end if;
  end loop;

  select array_agg(distinct a.subject_id) into v_old_subjects
  from attendance a
  join (select distinct x.class_id, x.att_date, x.period_no
        from jsonb_populate_recordset(null::attendance, p_rows) x) k
    on a.class_id = k.class_id and a.att_date = k.att_date and a.period_no = k.period_no
  where a.subject_id is not null;

  insert into attendance as a
    (student_id, class_id, subject_id, teacher_id, att_date, att_date_hijri, period_no,
     status, participated, homework1, homework2, note)
  select x.student_id, x.class_id, x.subject_id, v_uid, x.att_date, x.att_date_hijri, x.period_no,
         x.status, coalesce(x.participated, false) and x.status in ('present', 'late'),
         coalesce(x.homework1, false), coalesce(x.homework2, false), nullif(trim(x.note), '')
  from jsonb_populate_recordset(null::attendance, p_rows) x
  join students s on s.id = x.student_id and s.class_id = x.class_id
  on conflict (student_id, att_date, period_no) do update set
    status = excluded.status, participated = excluded.participated,
    homework1 = excluded.homework1, homework2 = excluded.homework2, note = excluded.note,
    subject_id = excluded.subject_id, teacher_id = excluded.teacher_id,
    att_date_hijri = coalesce(excluded.att_date_hijri, a.att_date_hijri), updated_at = now()
  where a.class_id = excluded.class_id;   -- لا نلمس رصد الطالب في فصله السابق
  get diagnostics v_count = row_count;

  for r in
    select distinct x.class_id, sb.id as subject_id, t.code
    from jsonb_populate_recordset(null::attendance, p_rows) x
    join academic_terms t on x.att_date between t.start_date and t.end_date
    join subjects sb on sb.id = x.subject_id or sb.id = any (v_old_subjects)
  loop
    perform recalc_grades(r.class_id, r.subject_id, r.code);
  end loop;
  return v_count;
end; $$;

create or replace function public.clear_attendance_session(p_class_id text, p_date date, p_period int)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_class bigint := p_class_id::bigint;
  v_subjects bigint[];
  v_count int;
  r record;
begin
  if not (is_admin_or_employee() or teaches_class(v_class))
     or slot_taken_by_other(v_class, p_date, p_period) is not null then
    raise exception 'ليس لديك صلاحية لمسح هذه الحصة';
  end if;
  select array_agg(distinct subject_id) into v_subjects from attendance
  where class_id = v_class and att_date = p_date and period_no = p_period and subject_id is not null;

  delete from attendance where class_id = v_class and att_date = p_date and period_no = p_period;
  get diagnostics v_count = row_count;

  for r in select sb.id as subject_id, t.code from subjects sb, academic_terms t
           where sb.id = any (v_subjects) and p_date between t.start_date and t.end_date loop
    perform recalc_grades(v_class, r.subject_id, r.code);
  end loop;
  return v_count;
end; $$;

-- ========== 9) تقارير الحضور ==========
-- الطلاب الحاليون في الفصل مع سجلهم كاملاً (حتى ما رُصد قبل النقل). JSON لتفادي حد الـ 1000 صف.
create or replace function public.get_attendance_report(p_class_id bigint, p_from date, p_to date, p_subject_id bigint default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not can_access_class_subject(p_class_id, p_subject_id) then
    raise exception 'ليس لديك صلاحية لعرض تقرير هذا الفصل';
  end if;
  return jsonb_build_object(
    'students', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.full_name) order by s.full_name)
      from students s where s.class_id = p_class_id and s.is_active), '[]'),
    'days', coalesce((
      select jsonb_agg(to_jsonb(day_row)) from (
        select a.student_id as s, a.att_date as d, count(*) as n,
               count(*) filter (where a.status = 'present') as p,
               count(*) filter (where a.status = 'absent')  as a,
               count(*) filter (where a.status = 'late')    as l,
               count(*) filter (where a.status = 'excused') as e,
               count(*) filter (where a.participated)       as part,
               count(*) filter (where a.homework1)          as h1,
               count(*) filter (where a.homework2)          as h2
        from attendance a join students s on s.id = a.student_id
        where s.class_id = p_class_id and s.is_active and a.att_date between p_from and p_to
          and (p_subject_id is null or a.subject_id = p_subject_id)
        group by a.student_id, a.att_date) day_row), '[]'),
    -- تفصيل الحصص والبوابة لتقرير اليوم الواحد فقط
    'periods', case when p_from = p_to then coalesce((
      select jsonb_agg(jsonb_build_object('s', a.student_id, 'p', a.period_no, 'st', a.status,
               'subject', sb.name, 'note', a.note) order by a.period_no)
      from attendance a join students s on s.id = a.student_id left join subjects sb on sb.id = a.subject_id
      where s.class_id = p_class_id and s.is_active and a.att_date = p_from
        and (p_subject_id is null or a.subject_id = p_subject_id)), '[]') else '[]' end,
    'gate', case when p_from = p_to then coalesce((
      select jsonb_agg(jsonb_build_object('s', g.student_id, 'st', g.status, 't', to_char(g.check_in, 'HH24:MI')))
      from gate_attendance g join students s on s.id = g.student_id
      where s.class_id = p_class_id and g.att_date = p_from), '[]') else '[]' end
  );
end; $$;

-- ========== 10) التقييم الأسبوعي ==========
create table if not exists public.student_evaluations (
  id bigint generated by default as identity primary key,
  student_id bigint not null references public.students(id) on delete cascade,
  subject_id bigint not null references public.subjects(id) on delete cascade,
  class_id   bigint not null references public.classes(id)  on delete cascade,
  teacher_id uuid references public.profiles(id) on delete set null,
  week_start date not null check (extract(dow from week_start) = 0),
  understanding smallint check (understanding between 1 and 5),
  participation smallint check (participation between 1 and 5),
  behavior      smallint check (behavior      between 1 and 5),
  commitment    smallint check (commitment    between 1 and 5),
  comment text,
  overall numeric(3,2) generated always as (
    (coalesce(understanding, 0) + coalesce(participation, 0) + coalesce(behavior, 0) + coalesce(commitment, 0))::numeric
    / nullif(num_nonnulls(understanding, participation, behavior, commitment), 0)) stored,
  updated_at timestamptz not null default now(),
  unique (student_id, subject_id, week_start)
);

create or replace function public.get_week_evaluations(p_class_id bigint, p_subject_id bigint, p_week date)
returns table (
  student_id bigint, full_name text,
  understanding smallint, participation smallint, behavior smallint, commitment smallint, comment text,
  sessions int, absent int, late int, activities int
) language plpgsql stable security definer set search_path = public as $$
begin
  if not can_access_class_subject(p_class_id, p_subject_id) then
    raise exception 'ليس لديك صلاحية لتقييم هذا الفصل في هذه المادة';
  end if;
  return query
  select s.id, s.full_name, e.understanding, e.participation, e.behavior, e.commitment, e.comment,
         count(a.id)::int,
         (count(*) filter (where a.status = 'absent'))::int,
         (count(*) filter (where a.status = 'late'))::int,
         coalesce(sum(a.participated::int + a.homework1::int + a.homework2::int), 0)::int
  from students s
  left join student_evaluations e on e.student_id = s.id and e.subject_id = p_subject_id and e.week_start = p_week
  left join attendance a on a.student_id = s.id and a.subject_id = p_subject_id
                        and a.att_date between p_week and p_week + 6
  where s.class_id = p_class_id and s.is_active
  group by s.id, s.full_name, e.id
  order by s.full_name;
end; $$;

create or replace function public.save_evaluations_bulk(p_class_id bigint, p_subject_id bigint, p_week date, p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  if not can_access_class_subject(p_class_id, p_subject_id) then
    raise exception 'ليس لديك صلاحية لتقييم هذا الفصل في هذه المادة';
  end if;

  delete from student_evaluations e using jsonb_populate_recordset(null::student_evaluations, p_rows) x
  where e.student_id = x.student_id and e.subject_id = p_subject_id and e.week_start = p_week
    and e.student_id in (select id from students where class_id = p_class_id)
    and num_nonnulls(x.understanding, x.participation, x.behavior, x.commitment, nullif(trim(x.comment), '')) = 0;

  insert into student_evaluations (student_id, subject_id, class_id, teacher_id, week_start,
                                   understanding, participation, behavior, commitment, comment)
  select x.student_id, p_subject_id, p_class_id, auth.uid(), p_week,
         x.understanding, x.participation, x.behavior, x.commitment, nullif(trim(x.comment), '')
  from jsonb_populate_recordset(null::student_evaluations, p_rows) x
  join students s on s.id = x.student_id and s.class_id = p_class_id
  where num_nonnulls(x.understanding, x.participation, x.behavior, x.commitment, nullif(trim(x.comment), '')) > 0
  on conflict (student_id, subject_id, week_start) do update set
    understanding = excluded.understanding, participation = excluded.participation,
    behavior = excluded.behavior, commitment = excluded.commitment, comment = excluded.comment,
    class_id = excluded.class_id, teacher_id = excluded.teacher_id, updated_at = now();
  get diagnostics v_count = row_count;
  return v_count;
end; $$;

-- ========== 11) ملف الطالب السريع ==========
create or replace function public.get_student_summary(p_student_id bigint, p_subject_id bigint default null,
                                                      p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_student students%rowtype;
begin
  select * into v_student from students where id = p_student_id;
  if v_student.id is null or not can_access_class_subject(v_student.class_id, p_subject_id) then
    raise exception 'ليس لديك صلاحية لعرض هذا الطالب';
  end if;
  return (
    select jsonb_build_object(
      'name', v_student.full_name,
      'class_name', (select concat_ws(' / ', gl.name, c.name) from classes c
                     join grade_levels gl on gl.id = c.grade_level_id where c.id = v_student.class_id),
      'subject_name', (select name from subjects where id = p_subject_id),
      'sessions', count(*),
      'present', count(*) filter (where status = 'present'),
      'absent',  count(*) filter (where status = 'absent'),
      'late',    count(*) filter (where status = 'late'),
      'excused', count(*) filter (where status = 'excused'),
      'participations', count(*) filter (where participated),
      'homework1', count(*) filter (where homework1),
      'homework2', count(*) filter (where homework2),
      'absence_pct', round(100 * (count(*) filter (where status = 'absent')
          + count(*) filter (where status = 'late')    * max(cfg.late_absence_weight)
          + count(*) filter (where status = 'excused') * max(cfg.excused_absence_weight))
          / nullif(count(*), 0), 1),
      'notes', coalesce((
        select jsonb_agg(to_jsonb(n)) from (
          select n.att_date as date, n.note, sb.name as subject, p.full_name as teacher
          from attendance n left join subjects sb on sb.id = n.subject_id left join profiles p on p.id = n.teacher_id
          where n.student_id = p_student_id and n.note is not null
            and (p_subject_id is null or n.subject_id = p_subject_id)
            and (p_from is null or n.att_date >= p_from) and (p_to is null or n.att_date <= p_to)
          order by n.att_date desc, n.period_no desc limit 10) n), '[]'),
      'evaluations', coalesce((
        select jsonb_agg(to_jsonb(v)) from (
          select e.week_start, e.overall, e.comment, sb.name as subject
          from student_evaluations e join subjects sb on sb.id = e.subject_id
          where e.student_id = p_student_id and (p_subject_id is null or e.subject_id = p_subject_id)
            and (p_from is null or e.week_start >= p_from) and (p_to is null or e.week_start <= p_to)
          order by e.week_start desc limit 5) v), '[]'),
      'transfers', coalesce((
        select jsonb_agg(jsonb_build_object('date', tr.transferred_at::date, 'from', cf.name, 'to', ct.name)
                         order by tr.transferred_at desc)
        from student_transfers tr left join classes cf on cf.id = tr.from_class_id
        left join classes ct on ct.id = tr.to_class_id
        where tr.student_id = p_student_id), '[]')
    )
    from (select * from school_settings where id = 1) cfg
    left join attendance a on a.student_id = p_student_id
      and (p_subject_id is null or a.subject_id = p_subject_id)
      and (p_from is null or a.att_date >= p_from) and (p_to is null or a.att_date <= p_to)
    where a.id is not null
  );
end; $$;

-- ========== 12) سجل الأخطاء ==========
create table if not exists public.error_logs (
  id bigint generated by default as identity primary key,
  occurred_at timestamptz not null default now(),
  user_id   uuid default auth.uid() references public.profiles(id) on delete set null,
  user_name text,
  user_role text,
  severity  text not null default 'error' check (severity in ('error', 'warning')),
  page      text,
  file_name text,
  class_name text,
  function_name text,
  line_no   int,
  column_no int,
  exception_type text,
  message   text not null,
  stack     text,
  context   jsonb,
  user_agent text,
  resolved  boolean not null default false,
  check (length(message) <= 4000 and length(coalesce(stack, '')) <= 12000
         and length(coalesce(context::text, '')) <= 4000)
);
create index if not exists idx_error_logs_time on public.error_logs(occurred_at desc);

-- ========== 13) الربط مع نظام بصمة الوجه ==========
create table if not exists public.integration_keys (
  name text primary key,
  key_hash text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  last_result jsonb
);

-- ينشئ مفتاحاً جديداً ويعرضه مرة واحدة فقط (المخزَّن هو البصمة المشفرة)
create or replace function public.create_integration_key(p_name text)
returns text language plpgsql security definer set search_path = public as $$
declare v_key text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not is_admin() then raise exception 'هذه العملية لمدير النظام فقط'; end if;
  insert into integration_keys (name, key_hash) values (p_name, encode(sha256(convert_to(v_key, 'UTF8')), 'hex'))
  on conflict (name) do update set key_hash = excluded.key_hash, created_at = now(),
                                   last_used_at = null, last_result = null;
  return v_key;
end; $$;

-- p_rows = [{national_id, att_date, status, check_in}]
create or replace function public.ingest_gate_attendance(p_key text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_name text;
  v_saved int;
  v_result jsonb;
begin
  select name into v_name from integration_keys
  where key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex');
  if v_name is null then raise exception 'مفتاح الربط غير صحيح'; end if;

  insert into gate_attendance (student_id, att_date, status, check_in)
  select distinct on (s.id, (r->>'att_date')::date)
         s.id, (r->>'att_date')::date, r->>'status', nullif(r->>'check_in', '')::time
  from jsonb_array_elements(p_rows) r
  join students s on s.national_id = trim(r->>'national_id')
  order by s.id, (r->>'att_date')::date, (r->>'status' = 'absent'), nullif(r->>'check_in', '')::time
  on conflict (student_id, att_date) do update set
    status = excluded.status, check_in = excluded.check_in, updated_at = now();
  get diagnostics v_saved = row_count;

  select jsonb_build_object('received', jsonb_array_length(p_rows), 'saved', v_saved,
    'unmatched', coalesce(jsonb_agg(distinct trim(r->>'national_id')), '[]')) into v_result
  from jsonb_array_elements(p_rows) r
  where not exists (select 1 from students s where s.national_id = trim(r->>'national_id'));

  update integration_keys set last_used_at = now(),
    last_result = jsonb_build_object('received', v_result->'received', 'saved', v_result->'saved',
                                     'unmatched', jsonb_array_length(v_result->'unmatched'))
  where name = v_name;
  return v_result;
end; $$;

-- ========== 14) RLS ==========
do $$
declare t text; p record;
begin
  foreach t in array array['teacher_class_subjects', 'school_settings', 'student_transfers', 'gate_attendance',
                           'student_evaluations', 'error_logs', 'integration_keys'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  -- نعيد بناء سياسات هذه الجداول بالكامل حتى لا تبقى سياسة قديمة أوسع من المطلوب
  for p in select policyname, tablename from pg_policies
           where schemaname = 'public' and tablename in
             ('students', 'grades', 'attendance', 'teacher_class_subjects', 'school_settings', 'student_transfers',
              'gate_attendance', 'student_evaluations', 'error_logs', 'integration_keys') loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

-- المعلم: القراءة لفصوله فقط، والكتابة عن طريق الدوال أعلاه فقط
create policy "students read" on public.students for select using (is_admin_or_employee() or teaches_class(class_id));
create policy "students write" on public.students for all using (is_admin_or_employee()) with check (is_admin_or_employee());

create policy "grades read" on public.grades for select using (can_access_class_subject(class_id, subject_id));
create policy "grades write" on public.grades for all using (is_admin_or_employee()) with check (is_admin_or_employee());

create policy "attendance read" on public.attendance for select using (can_access_class_subject(class_id, subject_id));
create policy "attendance write" on public.attendance for all using (is_admin_or_employee()) with check (is_admin_or_employee());

create policy "tcs read" on public.teacher_class_subjects for select using (teacher_id = auth.uid() or is_admin_or_employee());
create policy "tcs write" on public.teacher_class_subjects for all using (is_admin_or_employee()) with check (is_admin_or_employee());

create policy "settings read" on public.school_settings for select using (auth.uid() is not null);
create policy "settings update" on public.school_settings for update using (is_admin()) with check (is_admin());

create policy "transfers read" on public.student_transfers for select using (is_admin_or_employee());
create policy "gate read" on public.gate_attendance for select using (is_admin_or_employee());
create policy "evaluations read" on public.student_evaluations for select using (can_access_class_subject(class_id, subject_id));

create policy "logs insert" on public.error_logs for insert with check (auth.uid() is not null and user_id = auth.uid());
create policy "logs read"   on public.error_logs for select using (is_admin());
create policy "logs update" on public.error_logs for update using (is_admin()) with check (is_admin());
create policy "logs delete" on public.error_logs for delete using (is_admin());

create policy "keys read" on public.integration_keys for select using (is_admin());

-- ========== 15) صلاحيات تنفيذ الدوال ==========
do $$
declare f text;
begin
  -- دوال داخلية: لا تُستدعى من المتصفح
  foreach f in array array[
    'attendance_totals(bigint,bigint,text)', 'recalc_grades(bigint,bigint,text)',
    'slot_taken_by_other(bigint,date,int)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  -- دوال للمستخدم المسجل فقط
  foreach f in array array[
    'set_teacher_classes(uuid,bigint,bigint[])', 'get_class_gradebook(bigint,bigint,text)',
    'save_grades_bulk(bigint,bigint,text,jsonb)', 'get_week_slots(bigint,date,date)',
    'get_session_roll(bigint,date,int)', 'save_attendance_bulk(jsonb)', 'clear_attendance_session(text,date,int)',
    'get_attendance_report(bigint,date,date,bigint)', 'get_week_evaluations(bigint,bigint,date)',
    'save_evaluations_bulk(bigint,bigint,date,jsonb)', 'get_student_summary(bigint,bigint,date,date)',
    'create_integration_key(text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
-- برنامج المزامنة يعمل بدون تسجيل دخول؛ المفتاح السري هو الحماية
grant execute on function public.ingest_gate_attendance(text, jsonb) to anon, authenticated;

commit;

-- تحديث كاش الـ API فوراً
notify pgrst, 'reload schema';
