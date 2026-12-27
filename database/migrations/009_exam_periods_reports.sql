-- ============================================================================
-- 009 — فترتان لكل ترم + الاختبار النهائي، صور الشهادات والتقارير من الإعدادات، وعدد الزوار
-- شغّله مرة واحدة في Supabase SQL Editor بعد 008. إعادة تشغيله آمنة.
-- ============================================================================
reset role;   -- يرجع لمالك الجداول (postgres) لو المحرر مضبوط على دور آخر
begin;

do $$ begin
  if to_regclass('public.certificate_links') is null then
    raise exception 'شغّل ملف 008_fees_whatsapp.sql أولاً';
  end if;
end $$;

-- ############################ الفترات والنهائي ############################
-- grades.exam: p1 = الفترة الأولى، p2 = الفترة الثانية، final = الاختبار النهائي
-- الفترة الأولى من بداية الترم حتى اليوم السابق لـ period2_start، والثانية منه حتى نهاية الترم.

-- ========== 1) بداية الفترة الثانية في كل ترم ==========
alter table public.academic_terms add column if not exists period2_start date;

create or replace function public.default_period2_start(p_start date, p_end date)
returns date language sql immutable as $$
  -- منتصف الترم بأسابيع كاملة من بداية الترم
  select p_start + greatest(1, ((((p_end - p_start) / 7) + 2) / 2) * 7 - extract(dow from p_start)::int)
$$;

create or replace function public.set_term_periods()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.period2_start is null or new.period2_start <= new.start_date or new.period2_start > new.end_date then
    new.period2_start := default_period2_start(new.start_date, new.end_date);
  end if;
  return new;
end; $$;
drop trigger if exists trg_term_periods on public.academic_terms;
create trigger trg_term_periods before insert or update on public.academic_terms
  for each row execute function public.set_term_periods();

-- ========== 2) الدرجات ==========
alter table public.subjects add column if not exists final_max_score numeric(6,2);
update public.subjects set final_max_score = max_score where final_max_score is null;
alter table public.subjects alter column final_max_score set default 100;
alter table public.subjects alter column final_max_score set not null;
alter table public.subjects drop constraint if exists subjects_final_max_positive;
alter table public.subjects add constraint subjects_final_max_positive check (final_max_score > 0);

-- المطوّر يفتح الاختبار النهائي لكل دور من جدول الصلاحيات. مقفول في البداية،
-- إلا لو في القاعدة درجات "نهائي" مسجلة من قبل فلا نخفيها.
insert into public.role_permissions (role, permission, allowed)
select r, 'final', exists (select 1 from public.grades where term = 'final')
from unnest(array['admin', 'employee', 'teacher']) r
on conflict do nothing;

do $$
declare c record;
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'grades' and column_name = 'exam') then
    alter table public.grades add column exam text not null default 'p1' check (exam in ('p1', 'p2', 'final'));

    -- الترمات المنتهية: درجات الغياب والمشاركة فيها محسوبة على الترم كله، فتبقى كما طُبعت في شهاداتها
    update public.grades g set absence_manual       = g.absence_manual       or g.absence_score is not null,
                               participation_manual = g.participation_manual or g.participation_score is not null
    from public.academic_terms t where t.code = g.term and t.end_date < current_date;

    -- درجات "النهائي" القديمة لم تكن مرتبطة بترم: تتبع آخر ترم بدأ قبل تسجيلها
    update public.grades g set exam = 'final', term = coalesce(
        (select t.code from public.academic_terms t where t.start_date <= g.updated_at::date order by t.start_date desc limit 1),
        (select t.code from public.academic_terms t order by t.start_date limit 1), g.term)
    where g.term = 'final';

    for c in
      select con.conname from pg_constraint con
      where con.conrelid = 'public.grades'::regclass and con.contype = 'u'
        and (select array_agg(a.attname::text order by a.attname::text) from pg_attribute a
             where a.attrelid = con.conrelid and a.attnum = any (con.conkey)) = array['student_id', 'subject_id', 'term']
    loop
      execute format('alter table public.grades drop constraint %I', c.conname);
    end loop;
    alter table public.grades add constraint grades_student_subject_term_exam_key unique (student_id, subject_id, term, exam);
  end if;
end $$;

-- ========== 3) الاحتساب لكل فترة ==========
-- الغياب والمشاركة في كل فترة من حصصها فقط. النهائي درجة اختبار بدون غياب ومشاركة.
drop function if exists public.attendance_totals(bigint, bigint, text);
create function public.attendance_totals(p_class bigint, p_subject bigint, p_term text)
returns table (
  student_id bigint, subject_id bigint, term_code text, exam text,
  sessions int, present int, absent int, late int, excused int,
  participations int, homework1 int, homework2 int,
  absence_auto numeric, participation_auto numeric
) language sql stable security definer set search_path = public as $$
  with agg as (
    select a.student_id, a.subject_id, t.code, case when a.att_date < t.period2_start then 'p1' else 'p2' end as exam,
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
    group by 1, 2, 3, 4
  )
  select g.student_id, g.subject_id, g.code, g.exam, g.sessions, g.present, g.absent, g.late, g.excused,
         g.participations, g.homework1, g.homework2,
         calc_absence_score(g.absent + g.late * c.late_absence_weight + g.excused * c.excused_absence_weight,
                            coalesce(sb.absence_max_score, 0)::numeric, c.absences_per_point, c.score_step),
         calc_participation_score(g.participations + g.homework1 + g.homework2,
                                  sb.participation_max_score, c.activities_per_point, c.score_step)
  from agg g
  join subjects sb on sb.id = g.subject_id
  cross join (select * from school_settings where id = 1) c
$$;

-- يحدّث الدرجات غير المعدّلة يدوياً في الفترتين. null = الكل.
create or replace function public.recalc_grades(p_class bigint, p_subject bigint, p_term text)
returns int language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  update grades g set
    absence_score       = case when g.absence_manual       then g.absence_score       else t.absence_auto end,
    participation_score = case when g.participation_manual then g.participation_score else t.participation_auto end,
    updated_at = now()
  from attendance_totals(p_class, p_subject, p_term) t
  where g.student_id = t.student_id and g.subject_id = t.subject_id and g.term = t.term_code and g.exam = t.exam
    and ((not g.absence_manual       and g.absence_score       is distinct from t.absence_auto) or
         (not g.participation_manual and g.participation_score is distinct from t.participation_auto));
  get diagnostics v_count = row_count;

  -- ترم محدد (بعد مسح حصة أو نقل حدود الفترتين): من لم يعد له رصد في الفترة تُفرّغ درجته التلقائية
  if p_term is not null then
    with stale as (
      select g.id from grades g
      join students s on s.id = g.student_id
      left join attendance_totals(p_class, p_subject, p_term) t
        on t.student_id = g.student_id and t.subject_id = g.subject_id and t.exam = g.exam
      where g.term = p_term and g.exam <> 'final' and t.student_id is null
        and (p_class is null or s.class_id = p_class) and (p_subject is null or g.subject_id = p_subject)
        and ((not g.absence_manual and g.absence_score is not null) or
             (not g.participation_manual and g.participation_score is not null))
    )
    update grades g set
      absence_score       = case when g.absence_manual       then g.absence_score       end,
      participation_score = case when g.participation_manual then g.participation_score end
    from stale where stale.id = g.id;
  end if;
  return v_count;
end; $$;

-- يملأ بداية الفترة الثانية للترمات الموجودة، وتشغيل trg_term_changed يعيد احتساب درجات كل ترم
update public.academic_terms set period2_start = null where period2_start is null;

-- ========== 4) دفتر الدرجات ==========
create or replace function public.require_exam(p_exam text)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if p_exam is null or p_exam not in ('p1', 'p2', 'final') then raise exception 'اختر الفترة'; end if;
  if p_exam = 'final' then perform require_permission('final'); end if;
end; $$;

drop function if exists public.get_class_gradebook(bigint, bigint, text);
create or replace function public.get_class_gradebook(p_class_id bigint, p_subject_id bigint, p_term text, p_exam text default 'p1')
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
  perform require_exam(p_exam);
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
  left join grades g on g.student_id = s.id and g.subject_id = p_subject_id and g.term = p_term and g.exam = p_exam
  left join attendance_totals(p_class_id, p_subject_id, p_term) t on t.student_id = s.id and t.exam = p_exam
  where s.class_id = p_class_id and s.is_active
  order by s.full_name;
end; $$;

-- خانة الغياب/المشاركة الفارغة = احتساب تلقائي. القيمة المختلفة عن التلقائي = تعديل يدوي ثابت.
drop function if exists public.save_grades_bulk(bigint, bigint, text, jsonb);
create or replace function public.save_grades_bulk(
  p_class_id bigint, p_subject_id bigint, p_term text, p_rows jsonb, p_exam text default 'p1'
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_subject subjects%rowtype;
  v_bad text;
  v_final constant boolean := p_exam = 'final';
begin
  perform require_permission('grades');
  if not can_access_class_subject(p_class_id, p_subject_id) then
    raise exception 'ليس لديك صلاحية لإدخال درجات هذه المادة لهذا الفصل';
  end if;
  perform require_exam(p_exam);
  if not exists (select 1 from academic_terms where code = p_term) then raise exception 'الترم غير موجود'; end if;
  select * into v_subject from subjects where id = p_subject_id;

  select s.full_name into v_bad
  from jsonb_array_elements(p_rows) r
  join students s on s.id = (r->>'student_id')::bigint
  where nullif(r->>'score', '')::numeric not between 0 and case when v_final then v_subject.final_max_score else v_subject.max_score end
     or (not v_final and (nullif(r->>'absence_score', '')::numeric       not between 0 and coalesce(v_subject.absence_max_score, 0)
                       or nullif(r->>'participation_score', '')::numeric not between 0 and v_subject.participation_max_score))
  limit 1;
  if v_bad is not null then
    raise exception 'توجد درجة خارج الحد المسموح للطالب: %', v_bad;
  end if;

  insert into grades as g (student_id, subject_id, class_id, teacher_id, term, exam, score,
                           absence_score, participation_score, absence_manual, participation_manual)
  select y.student_id, p_subject_id, p_class_id, auth.uid(), p_term, p_exam, y.score,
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
             nullif(r->>'score', '')::numeric as score,
             case when not v_final then nullif(r->>'absence_score', '')::numeric end       as abs_value,
             case when not v_final then nullif(r->>'participation_score', '')::numeric end as part_value,
             (r->>'absence_manual')::boolean                as abs_flag,
             (r->>'participation_manual')::boolean          as part_flag
      from jsonb_array_elements(p_rows) r
      join students s on s.id = (r->>'student_id')::bigint and s.class_id = p_class_id
    ) x
    left join attendance_totals(p_class_id, p_subject_id, p_term) t on t.student_id = x.student_id and t.exam = p_exam
  ) y
  where y.score is not null or y.abs_value is not null or y.part_value is not null
     or y.absence_auto is not null
     or exists (select 1 from grades e
                where e.student_id = y.student_id and e.subject_id = p_subject_id and e.term = p_term and e.exam = p_exam)
  on conflict (student_id, subject_id, term, exam) do update set
    score                = excluded.score,
    absence_score        = excluded.absence_score,
    participation_score  = excluded.participation_score,
    absence_manual       = excluded.absence_manual,
    participation_manual = excluded.participation_manual,
    teacher_id           = excluded.teacher_id,
    class_id             = excluded.class_id,
    updated_at           = now();
end; $$;

-- ========== 5) رقم الهوية في كشف التحضير ==========
do $$
declare v_def text;
  v_old constant text := '''name'', s.full_name)';
  v_new constant text := '''name'', s.full_name, ''nid'', s.national_id)';
begin
  select pg_get_functiondef(p.oid) into strict v_def from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname = 'get_attendance_report';
  if position(v_new in v_def) = 0 then
    if position(v_old in v_def) = 0 then raise exception 'تعذّر تحديث الدالة get_attendance_report'; end if;
    execute replace(v_def, v_old, v_new);
  end if;
end $$;

-- ############################ الشهادات ############################
alter table public.certificate_links add column if not exists exam text not null default '';   -- فارغ = الترم كاملاً
alter table public.certificate_links drop constraint if exists certificate_links_exam_check;
alter table public.certificate_links add constraint certificate_links_exam_check check (exam in ('', 'p1', 'p2', 'final'));
alter table public.certificate_links drop constraint if exists certificate_links_student_id_term_key;
alter table public.certificate_links drop constraint if exists certificate_links_student_term_exam_key;
alter table public.certificate_links add constraint certificate_links_student_term_exam_key unique (student_id, term, exam);

drop function if exists public.get_certificate_links(bigint[], text);
create or replace function public.get_certificate_links(p_student_ids bigint[], p_term text, p_exam text default '')
returns table (student_id bigint, token uuid, sent_at timestamptz)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform require_permission('whatsapp');
  perform require_permission('certificates');
  if not is_admin_or_employee() then raise exception 'ليس لديك صلاحية لهذه العملية'; end if;
  return query
  insert into certificate_links as l (student_id, term, exam, created_by)
  select s.id, coalesce(p_term, ''), coalesce(p_exam, ''), auth.uid() from students s where s.id = any (p_student_ids)
  on conflict (student_id, term, exam) do update set
    expires_at = excluded.expires_at,
    -- رابط انتهت مدته لا يعود للعمل: يُستبدل برابط جديد
    token = case when l.expires_at < now() then gen_random_uuid() else l.token end
  returning l.student_id, l.token, l.sent_at;
end; $$;

-- لولي الأمر بدون تسجيل دخول. null = رابط غير صالح أو منتهٍ أو الميزة مقفولة. النهائي يظهر لو المطوّر فتحه للمدير
create or replace function public.get_shared_certificate(p_token uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'terms', (select coalesce(jsonb_object_agg(code, name), '{}') from academic_terms),
    'grades', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', g.id, 'student_id', g.student_id, 'term', g.term, 'exam', g.exam,
        'score', g.score, 'absence_score', g.absence_score, 'participation_score', g.participation_score,
        'subjects', jsonb_build_object('name', sb.name, 'max_score', sb.max_score, 'absence_max_score', sb.absence_max_score,
                                       'participation_max_score', sb.participation_max_score, 'final_max_score', sb.final_max_score),
        'students', jsonb_build_object('full_name', s.full_name, 'classes', jsonb_build_object('name', c.name,
          'grade_levels', jsonb_build_object('name', gl.name, 'stages', jsonb_build_object('name', st.name))))) order by g.term, g.id), '[]')
      from grades g join subjects sb on sb.id = g.subject_id
      where g.student_id = l.student_id and (l.term = '' or g.term = l.term) and (l.exam = '' or g.exam = l.exam)
        and (g.exam <> 'final' or exists (select 1 from role_permissions where role = 'admin' and permission = 'final' and allowed))))
  from certificate_links l join students s on s.id = l.student_id
  join classes c on c.id = s.class_id join grade_levels gl on gl.id = c.grade_level_id join stages st on st.id = gl.stage_id
  where l.token = p_token and l.expires_at > now()
    and (select is_active from platform_settings where id = 1)
    and exists (select 1 from role_permissions where role = 'admin' and permission = 'whatsapp' and allowed)
$$;

-- ############################ صور المؤسسة ############################
-- كل صورة ثابتة في التقارير والشهادات صار لها مكان هنا. image فارغة = الصورة الأصلية للموقع.
alter table public.branding add column if not exists principal_name text not null default 'مهنّد بن محمد بستناق'
  check (length(principal_name) <= 100);

create table if not exists public.branding_images (
  slot       text primary key check (slot in ('ministry', 'accreditation', 'stamp', 'signature')),
  image      text check (image is null or is_image_data(image, 400000)),
  hidden     boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.branding_images (slot)
values ('ministry'), ('accreditation'), ('stamp'), ('signature') on conflict do nothing;
alter table public.branding_images enable row level security;
drop policy if exists "branding images read"   on public.branding_images;
drop policy if exists "branding images update" on public.branding_images;
create policy "branding images read"   on public.branding_images for select using (true);   -- ولي الأمر يرى الشهادة بدون حساب
create policy "branding images update" on public.branding_images for update
  using ((select is_admin())) with check ((select is_admin()));
grant select on public.branding_images to anon, authenticated;
grant update on public.branding_images to authenticated;

-- ############################ عدد الزوار ############################
-- صف لكل زائر في اليوم والصفحة. الزائر رقم عشوائي محفوظ في متصفحه: لا اسم ولا IP.
create table if not exists public.site_visits (
  day     date not null,
  visitor uuid not null,
  page    text not null,
  hits    int  not null default 1,
  primary key (day, visitor, page)
);
alter table public.site_visits enable row level security;   -- بدون سياسات: الوصول من الدوال فقط

create or replace function public.track_visit(p_visitor uuid, p_page text)
returns void language plpgsql security definer set search_path = public as $$
declare v_day constant date := (now() at time zone 'Asia/Riyadh')::date;
begin
  if p_visitor is null or p_page is null or p_page not in ('login', 'developer', 'dashboard', 'attendance', 'evaluations', 'followup',
                                         'fees', 'admin', 'certificates', 'shared-certificate') then return; end if;
  update site_visits set hits = least(hits + 1, 100000) where day = v_day and visitor = p_visitor and page = p_page;
  if found then return; end if;
  -- الدالة مفتوحة بدون تسجيل دخول، فلا نسمح لأحد أن يملأ القاعدة
  if (select count(*) from site_visits where day = v_day) >= 20000 then return; end if;
  insert into site_visits (day, visitor, page) values (v_day, p_visitor, p_page)
  on conflict (day, visitor, page) do update set hits = site_visits.hits + 1;
end; $$;

create or replace function public.get_visit_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_day constant date := (now() at time zone 'Asia/Riyadh')::date;
begin
  if not is_developer() then raise exception 'هذه العملية للمطوّر فقط'; end if;
  return (select jsonb_build_object(
    'today', count(distinct visitor) filter (where day = v_day),
    'week',  count(distinct visitor) filter (where day > v_day - 7),
    'month', count(distinct visitor) filter (where day > v_day - 30),
    'total', count(distinct visitor),
    'views', coalesce(sum(hits), 0),
    'days',  coalesce((select jsonb_agg(to_jsonb(d) order by d.day desc) from (
               select day, count(distinct visitor) as visitors, sum(hits) as views from site_visits
               where day > v_day - 30 group by day) d), '[]'),
    'pages', coalesce((select jsonb_agg(to_jsonb(p) order by p.views desc) from (
               select page, count(distinct visitor) as visitors, sum(hits) as views from site_visits
               where day > v_day - 30 group by page) p), '[]'))
  from site_visits);
end; $$;

-- ############################ صلاحيات التنفيذ ############################
do $$
declare f text;
begin
  foreach f in array array['attendance_totals(bigint,bigint,text)', 'recalc_grades(bigint,bigint,text)', 'require_exam(text)'] loop   -- داخلية
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['get_class_gradebook(bigint,bigint,text,text)', 'save_grades_bulk(bigint,bigint,text,jsonb,text)',
                           'get_certificate_links(bigint[],text,text)', 'get_visit_stats()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
grant execute on function public.track_visit(uuid, text) to anon, authenticated;

commit;

notify pgrst, 'reload schema';
