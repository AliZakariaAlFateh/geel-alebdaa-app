// student-card.js — نافذة ملف الطالب السريع: الحضور، المشاركات، الواجبات، الملاحظات، التقييمات

const StudentCard = {
  /** subjectId فارغ = كل المواد (للإدارة فقط) */
  async open(studentId, subjectId = null) {
    try {
      StudentCard.terms ||= await fetchTerms();
    } catch (e) { return showError('تعذّر فتح ملف الطالب', e); }

    const now = currentTerm(StudentCard.terms);
    const ranges = [
      { label: 'منذ بداية الدراسة', from: StudentCard.terms[0]?.start_date, to: todayISO() },
      ...(now ? [{ label: now.name, from: now.start_date, to: now.end_date }] : [])
    ];
    Swal2.fire({
      title: 'ملف الطالب', width: 680, showConfirmButton: false, showCloseButton: true,
      customClass: { popup: 'swal-rtl' },
      html: `
        <div class="tabs" style="margin-bottom:12px;">${ranges.map((r, i) =>
          `<button type="button" class="tab-btn" data-range="${i}">${esc(r.label)}</button>`).join('')}</div>
        <div id="student-card-body"></div>`,
      didOpen: (popup) => {
        const show = async (i) => {
          popup.querySelectorAll('[data-range]').forEach((b, bi) => b.classList.toggle('active', bi === i));
          const body = popup.querySelector('#student-card-body');
          body.innerHTML = emptyState('spinner', 'جاري التحميل...');
          try {
            const s = await callRpc('get_student_summary', {
              p_student_id: studentId, p_subject_id: subjectId || null, p_from: ranges[i].from, p_to: ranges[i].to
            });
            Swal2.getTitle().textContent = s.name;
            body.innerHTML = StudentCard.html(s);
          } catch (e) { body.innerHTML = errorHint(e); }
        };
        popup.querySelectorAll('[data-range]').forEach((b, i) => { b.onclick = () => show(i); });
        show(0);
      }
    });
  },

  html(s) {
    const tile = (value, label, cls = '') => `<div class="mini-stat ${cls}"><b>${value}</b><span>${label}</span></div>`;
    const date = (iso) => `${fmtHijriShort(parseISO(iso))} — ${fmtShort(parseISO(iso))}`;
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
        ${tile(s.participations, 'مشاركة')}
        ${tile(s.homework1, 'واجب 1')}
        ${tile(s.homework2, 'واجب 2')}
      </div>
      ${section(icon('note-sticky') + ' آخر الملاحظات', notes, 'لا توجد ملاحظات مسجلة.')}
      ${section(icon('star') + ' التقييمات الأسبوعية', evals, 'لا توجد تقييمات بعد.')}
      ${s.transfers.length ? section(icon('right-left') + ' حركة النقل', s.transfers.map(t =>
        `<li><div>${esc(t.from || '—')} ${icon('arrow-left', 'muted')} ${esc(t.to || '—')}</div><small>${date(t.date)}</small></li>`), '') : ''}`;
  },

  /** اسم الطالب كزر يفتح ملفه */
  link(id, name) { return `<button type="button" class="link-btn" data-student="${id}" title="عرض ملف الطالب">${esc(name)}</button>`; },

  /** يفعّل كل أزرار الأسماء داخل عنصر */
  bind(root, getSubjectId) {
    root.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-student]');
      if (btn) StudentCard.open(btn.dataset.student, getSubjectId());
    });
  }
};
