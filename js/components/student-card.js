// student-card.js — نافذة ملف الطالب السريع: الحضور، المشاركات، الواجبات، الملاحظات، التقييمات

const StudentCard = {
  /** subjectId فارغ = كل المواد (للإدارة فقط). range = فترة تُعرض أولاً { label, from, to } */
  async open(studentId, subjectId = null, range = null) {
    try {
      StudentCard.terms ||= await fetchTerms();
    } catch (e) { return showError('تعذّر فتح ملف الطالب', e); }

    const now = currentTerm(StudentCard.terms);
    const ranges = [
      ...(range ? [range] : []),
      { label: 'منذ بداية الدراسة', from: StudentCard.terms[0]?.start_date, to: todayISO() },
      ...(now ? [{ label: now.name, from: now.start_date, to: now.end_date }] : []),
      ...termPeriods(now).filter(p => p.from <= todayISO())
    ];
    const weeks = termWeeks(now).filter(w => w.from <= todayISO());
    const WEEKS = ranges.length;   // آخر تبويب: من أسبوع إلى أسبوع
    if (weeks.length) ranges.push({ label: 'من أسبوع إلى أسبوع', from: weeks[0].from, to: weeks.at(-1).to });
    Swal2.fire({
      title: 'ملف الطالب', width: 680, showConfirmButton: false, showCloseButton: true,
      customClass: { popup: 'swal-rtl' },
      html: `
        <div class="tabs" style="margin-bottom:12px;">${ranges.map((r, i) =>
          `<button type="button" class="tab-btn" data-range="${i}">${esc(r.label)}</button>`).join('')}</div>
        <div class="grid-2" id="card-weeks" style="padding-top:8px;" hidden>
          <div class="form-group"><label for="card-week-from">من الأسبوع</label><select id="card-week-from" class="form-control">${weekOptions(weeks)}</select></div>
          <div class="form-group"><label for="card-week-to">إلى الأسبوع</label><select id="card-week-to" class="form-control">${weekOptions(weeks)}</select></div>
        </div>
        <div id="student-card-body"></div>`,
      didOpen: (popup) => {
        let token = 0;
        const weekFrom = popup.querySelector('#card-week-from'), weekTo = popup.querySelector('#card-week-to');
        weekTo.value = String(weeks.length - 1);
        [weekFrom, weekTo].forEach(el => {
          el.onchange = () => {
            const a = Number(weekFrom.value), b = Number(weekTo.value);
            if (a > b) (el === weekFrom ? weekTo : weekFrom).value = el.value;   // الطرف الآخر يتبع آخر اختيار
            Object.assign(ranges[WEEKS], { from: weeks[weekFrom.value].from, to: weeks[weekTo.value].to });
            show(WEEKS);
          };
        });
        const show = async (i) => {
          const mine = ++token;
          popup.querySelector('#card-weeks').hidden = i !== WEEKS;
          popup.querySelectorAll('[data-range]').forEach((b, bi) => b.classList.toggle('active', bi === i));
          const body = popup.querySelector('#student-card-body');
          body.innerHTML = emptyState('spinner', 'جاري التحميل...');
          try {
            const { from, to } = ranges[i];
            const [s, absences] = await Promise.all([
              callRpc('get_student_summary', { p_student_id: studentId, p_subject_id: subjectId || null, p_from: from, p_to: to }),
              StudentCard.absences(studentId, subjectId, from, to)
            ]);
            if (mine !== token) return;   // اختار فترة أخرى أثناء التحميل
            Swal2.getTitle().textContent = s.name;
            body.innerHTML = StudentCard.html(s, absences);
          } catch (e) { body.innerHTML = errorHint(e); }
        };
        popup.querySelectorAll('[data-range]').forEach((b, i) => { b.onclick = () => show(i); });
        show(0);
      }
    });
  },

  ABSENCE_LIMIT: 60,

  /** كل حصة لم يكن الطالب فيها "حاضر" مع سببها، الأحدث أولاً */
  async absences(studentId, subjectId, from, to) {
    let q = _supabase.from('attendance').select('att_date, period_no, status, note, subjects(name)')
      .eq('student_id', studentId).neq('status', 'present');
    if (subjectId) q = q.eq('subject_id', subjectId);
    if (from) q = q.gte('att_date', from);
    if (to) q = q.lte('att_date', to);
    const { data, error } = await q.order('att_date', { ascending: false }).order('period_no').limit(StudentCard.ABSENCE_LIMIT);
    if (error) throw error;
    return data;
  },

  absenceHtml(a, date) {
    const st = StudentCard.STATUS[a.status];
    const reason = a.note ? `${a.status === 'excused' ? '<b>العذر:</b> ' : ''}${esc(a.note)}`
      : a.status === 'excused' ? '<span class="muted">لم يُكتب سبب العذر</span>' : '';
    return `<li><div><span class="badge badge-${st.badge}">${st.label}</span> ${reason}</div>
      <small>${DAY_NAMES[parseISO(a.att_date).getDay()]} ${date(a.att_date)} • الحصة ${a.period_no} • ${esc(a.subjects?.name || 'بدون مادة')}</small></li>`;
  },

  STATUS: {
    absent:  { label: 'غائب', badge: 'danger' },
    late:    { label: 'متأخر', badge: 'warning' },
    excused: { label: 'بعذر', badge: 'info' }
  },

  html(s, absences) {
    const tile = (value, label, cls = '') => `<div class="mini-stat ${cls}"><b>${value}</b><span>${label}</span></div>`;
    const date = (iso) => `${fmtBoth(parseISO(iso))}`;
    const section = (title, items, empty) => `
      <h4 class="card-section">${title}</h4>
      ${items.length ? `<ul class="note-list">${items.join('')}</ul>` : `<p class="muted">${empty}</p>`}`;

    const notes = s.notes.map(n => `<li><div>${esc(n.note)}</div>
      <small>${DAY_NAMES[parseISO(n.date).getDay()]} ${date(n.date)} • ${esc(n.subject || 'بدون مادة')}${n.teacher ? ' • ' + esc(n.teacher) : ''}</small></li>`);
    const evals = s.evaluations.map(e => `<li><div>${e.overall ? `<span class="stars-text">${[1, 2, 3, 4, 5].map(n => icon('star', n > Math.round(e.overall) ? 'is-off' : '')).join('')}</span> ${Number(e.overall)}` : ''} ${esc(e.comment || '')}</div>
      <small>أسبوع ${date(e.week_start)} • ${esc(e.subject)}</small></li>`);

    return `
      <p class="muted" style="margin:0 0 10px;">${esc(s.class_name)} • ${esc(s.subject_name || 'كل المواد')} • ${s.sessions} حصة مرصودة</p>
      <div class="mini-stats">
        ${tile(s.present, 'حضور', 'ok')}
        ${tile(s.absent, 'غياب', 'bad')}
        ${tile(s.late, 'تأخير', 'warn')}
        ${s.excused ? tile(s.excused, 'بعذر') : ''}
        ${tile(`${s.absence_pct ?? 0}%`, 'نسبة الغياب', s.absence_pct >= 15 ? 'bad' : '')}
        ${tile(s.participations, 'مجموع المشاركات')}
        ${tile(s.homework1, 'واجب 1')}
        ${tile(s.homework2, 'واجب 2')}
        ${tile(s.homework1 + s.homework2, 'مجموع الواجبات')}
      </div>
      ${section(icon('calendar-xmark') + ' الغياب والتأخير والأعذار', absences.map(a => StudentCard.absenceHtml(a, date)), 'لا يوجد غياب أو تأخير في هذه الفترة.')}
      ${absences.length === StudentCard.ABSENCE_LIMIT ? `<p class="muted">المعروض آخر ${StudentCard.ABSENCE_LIMIT} حصة فقط.</p>` : ''}
      ${section(icon('note-sticky') + ' آخر الملاحظات', notes, 'لا توجد ملاحظات مسجلة.')}
      ${section(icon('star') + ' التقييمات الأسبوعية', evals, 'لا توجد تقييمات بعد.')}
      ${s.transfers.length ? section(icon('right-left') + ' حركة النقل', s.transfers.map(t =>
        `<li><div>${esc(t.from || '—')} ${icon('arrow-left', 'muted')} ${esc(t.to || '—')}</div><small>${date(t.date)}</small></li>`), '') : ''}`;
  },

  /** اسم الطالب كزر يفتح ملفه */
  link(id, name) { return `<button type="button" class="link-btn" data-student="${id}" title="عرض ملف الطالب">${esc(name)}</button>`; },

  /** يفعّل كل ما يحمل data-student (اسم أو صف كامل) داخل عنصر */
  bind(root, getSubjectId, getRange = () => null) {
    root.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-student]');
      if (btn) StudentCard.open(btn.dataset.student, getSubjectId(), getRange());
    });
  }
};
