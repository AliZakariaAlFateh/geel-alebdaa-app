-- ============================================================================
-- بيانات تجريبية لقاعدة التطوير فقط. كل الأسماء والأرقام وهمية.
-- يرفض العمل على أي قاعدة فيها طلاب، فلا يمكن أن يمس بيانات حقيقية.
-- يحتاج وجود الحسابات الأربعة أولاً (الخادم المحلي ينشئها تلقائياً):
--   admin@dev.test  employee@dev.test  teacher1@dev.test  teacher2@dev.test
-- ============================================================================
begin;

do $$
begin
  if exists (select 1 from public.students) then
    raise exception 'القاعدة فيها طلاب بالفعل — البيانات التجريبية لقاعدة تطوير فارغة فقط';
  end if;
  if (select count(*) from public.profiles
      where email in ('admin@dev.test', 'employee@dev.test', 'teacher1@dev.test', 'teacher2@dev.test')) < 4 then
    raise exception 'أنشئ حسابات dev.test الأربعة أولاً';
  end if;
end $$;

update public.profiles set is_active = true, phone = '+96655900000' || (length(email) % 10) where email like '%@dev.test';
update public.profiles set role = 'admin', is_owner = true, full_name = 'مدير التطوير' where email = 'admin@dev.test';
update public.profiles set role = 'employee', full_name = 'موظف التطوير' where email = 'employee@dev.test';
update public.profiles set full_name = 'أ. خالد التجريبي' where email = 'teacher1@dev.test';
update public.profiles set full_name = 'أ. سعيد التجريبي' where email = 'teacher2@dev.test';

insert into public.stages (name, sort_order) values ('المرحلة الابتدائية', 1), ('المرحلة المتوسطة', 2);
insert into public.grade_levels (stage_id, name, sort_order)
select s.id, g.name, g.ord
from (values ('المرحلة الابتدائية', 'الخامس الابتدائي', 1), ('المرحلة الابتدائية', 'السادس الابتدائي', 2),
             ('المرحلة المتوسطة', 'الأول المتوسط', 1), ('المرحلة المتوسطة', 'الثاني المتوسط', 2)) g(stage, name, ord)
join public.stages s on s.name = g.stage;
insert into public.classes (grade_level_id, name)
select g.id, 'فصل ' || n from public.grade_levels g cross join generate_series(1, 2) n order by g.id, n;

insert into public.subjects (name, max_score) values
  ('الرياضيات', 100), ('العلوم', 100), ('لغتي', 100), ('اللغة الإنجليزية', 50), ('المهارات الرقمية', 50);

-- 20 طالباً لكل فصل، بأرقام هوية تبدأ بـ 9 (غير مستخدمة فعلياً)
insert into public.students (full_name, class_id, national_id, student_phone, guardian_phone)
select (array['أحمد','محمد','عبدالله','يوسف','عمر','سلمان','فيصل','ناصر','تركي','بدر'])[1 + n % 10] || ' ' ||
       (array['سعد','إبراهيم','حسن','ماجد','صالح','طارق','وليد'])[1 + (n * 3 + c.id::int) % 7] || ' التجريبي ' || n,
       c.id, (9000000000 + c.id * 1000 + n)::text,
       case when n % 3 = 0 then '+96650' || lpad((c.id * 1000 + n)::text, 7, '0') end,
       '+96655' || lpad((c.id * 1000 + n)::text, 7, '0')
from public.classes c cross join generate_series(1, 20) n order by c.id, n;

-- كل مدرس بمادته وفصوله: يتشاركان الفصول الأربعة الأولى
insert into public.teacher_subjects (teacher_id, subject_id)
select p.id, s.id from public.profiles p join public.subjects s
  on (p.email, s.name) in (('teacher1@dev.test', 'الرياضيات'), ('teacher2@dev.test', 'العلوم'));
insert into public.teacher_class_subjects (teacher_id, class_id, subject_id)
select ts.teacher_id, c.id, ts.subject_id
from public.teacher_subjects ts cross join (select id from public.classes order by id limit 4) c;

-- الترم الأول بدأ قبل 6 أسابيع (يوم أحد) حتى تكون التقارير مليانة دائماً
delete from public.academic_terms;
insert into public.academic_terms (code, name, start_date, end_date, periods_per_day)
select t.code, t.name, sun + t.from_week * 7, sun + t.from_week * 7 + t.weeks * 7 - 3, 7
from (select current_date - extract(dow from current_date)::int as sun) d,
     (values ('term1', 'الترم الأول', -6, 13), ('term2', 'الترم الثاني', 9, 13), ('term3', 'الترم الثالث', 24, 13)) t(code, name, from_week, weeks);

insert into public.attendance (student_id, class_id, subject_id, teacher_id, att_date, period_no, status, participated, homework1, homework2, note)
select x.student_id, x.class_id, x.subject_id, x.teacher_id, x.day, x.period_no, x.status,
       x.status in ('present', 'late') and x.r % 3 <> 0, x.r % 2 = 0, x.r % 5 = 0,
       case when x.r = 41 then 'كثير الحركة أثناء الحصة' when x.r = 73 then 'مشاركة ممتازة' end
from (
  select st.id student_id, t.class_id, t.subject_id, t.teacher_id, d::date as day, z.r,
         1 + dense_rank() over (order by t.subject_id) as period_no,
         case when z.r < 7 then 'absent' when z.r < 13 then 'late' when z.r = 13 then 'excused' else 'present' end as status
  from public.teacher_class_subjects t
  join public.students st on st.class_id = t.class_id
  cross join generate_series((select start_date from public.academic_terms where code = 'term1'), current_date - 1, interval '1 day') d
  cross join lateral (select (st.id * 31 + t.subject_id * 17 + extract(doy from d)::int * 13) % 100 as r) z
  where extract(dow from d) between 0 and 4
) x;

insert into public.grades (student_id, subject_id, class_id, teacher_id, term, score)
select st.id, t.subject_id, t.class_id, t.teacher_id, 'term1', 60 + (st.id * 7 + t.subject_id * 11) % 41
from public.teacher_class_subjects t join public.students st on st.class_id = t.class_id;
-- درجات الفترة الثانية والنهائي لأول ترم، حتى تظهر الشهادة المجمّعة
insert into public.grades (student_id, subject_id, class_id, teacher_id, term, exam, score)
select g.student_id, g.subject_id, g.class_id, g.teacher_id, g.term, e.exam, 55 + (g.student_id * e.k + g.subject_id * 5) % 46
  from public.grades g cross join (values ('p2', 13), ('final', 17)) e(exam, k) where g.exam = 'p1';

select public.recalc_grades(null, null, null);

insert into public.student_evaluations (student_id, subject_id, class_id, teacher_id, week_start, understanding, participation, behavior, commitment)
select st.id, t.subject_id, t.class_id, t.teacher_id, current_date - extract(dow from current_date)::int - 7,
       3 + st.id % 3, 2 + st.id % 4, 3 + (st.id * 2) % 3, 1 + st.id % 5
from public.teacher_class_subjects t join public.students st on st.class_id = t.class_id;

-- المصروفات والواتساب مفعّلتان هنا للتجربة. سنة بأربع دفعات، ونصف الطلاب سددوا جزءاً أو الكل
update public.role_permissions set allowed = true where role = 'admin' and permission in ('fees', 'whatsapp');
update public.role_permissions set allowed = true where permission = 'final';
insert into public.school_years (name, start_date, end_date, is_current) values ('السنة التجريبية', current_date - 60, current_date + 240, true);
insert into public.fee_plans (year_id, grade_level_id, amount)
select y.id, g.id, 8000 + 1000 * row_number() over (order by g.id) from public.school_years y, public.grade_levels g;
insert into public.fee_installments (year_id, number, name, percent, due_date)
select y.id, i.n, i.name, 25, current_date + i.after
from public.school_years y, (values (1, 'الدفعة الأولى', -50), (2, 'الدفعة الثانية', 20), (3, 'الدفعة الثالثة', 90), (4, 'الدفعة الرابعة', 160)) i(n, name, after);
select public.sync_student_fees();
update public.student_fees set discount_amount = 500, discount_reason = 'خصم أخوة' where student_id % 9 = 0;
insert into public.fee_payments (student_fee_id, amount, paid_on, method, created_by)
select b.fee_id, case when b.student_id % 4 = 0 then b.net else round(b.net / 4) end, current_date - (b.student_id % 50)::int,
       (array['cash', 'card', 'transfer'])[1 + b.student_id % 3], (select id from public.profiles where email = 'employee@dev.test')
from public.fee_balances() b where b.student_id % 2 = 0;

commit;
