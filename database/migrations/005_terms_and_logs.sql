-- ============================================================================
-- 005 — الترمات تُدار بالكامل من لوحة التحكم، وسجل الأخطاء للمطوّر فقط
-- شغّله مرة واحدة في Supabase SQL Editor بعد 004. إعادة تشغيله آمنة.
-- ============================================================================
reset role;   -- يرجع لمالك الجداول (postgres) لو المحرر مضبوط على دور آخر
begin;

-- ========== 1) سجل الأخطاء للمطوّر فقط ==========
delete from public.role_permissions where permission = 'logs';

-- كل مستخدم يسجّل أخطاءه (logs insert من 004)، والمطوّر وحده يقرأها ويديرها
drop policy if exists "logs manage" on public.error_logs;
create policy "logs manage" on public.error_logs for all
  using ((select is_developer())) with check ((select is_developer()));

-- ========== 2) الترمات ==========
-- الكود الداخلي (term1, term2, ...) يربط الترم بالدرجات: يُنشأ تلقائياً ولا يتغير، والاسم حر.
create or replace function public.guard_term()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_other text;
  v_grades int;
begin
  if tg_op = 'DELETE' then
    select count(*) into v_grades from grades where term = old.code;
    if v_grades > 0 then
      raise exception 'لا يمكن حذف "%" لأن فيه درجات مرصودة (العدد: %). يمكنك تعديل اسمه أو تواريخه.', old.name, v_grades;
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' and coalesce(new.code, '') = '' then
    select 'term' || coalesce(max(substring(code from '^term(\d+)$')::int), 0) + 1 into new.code
    from (select code from academic_terms union select term from grades) used;
  elsif tg_op = 'UPDATE' and new.code is distinct from old.code then
    raise exception 'كود الترم ثابت لأنه مرتبط بالدرجات';
  end if;

  -- التداخل يحسب نفس اليوم في ترمين
  if tg_op = 'INSERT' or (new.start_date, new.end_date) is distinct from (old.start_date, old.end_date) then
    select name into v_other from academic_terms
    where code <> new.code and start_date <= new.end_date and end_date >= new.start_date
    order by start_date limit 1;
    if v_other is not null then raise exception 'تواريخ الترم متداخلة مع "%"', v_other; end if;
  end if;
  return new;
end; $$;
drop trigger if exists trg_guard_term on public.academic_terms;
create trigger trg_guard_term before insert or update or delete on public.academic_terms
  for each row execute function public.guard_term();

commit;

notify pgrst, 'reload schema';
