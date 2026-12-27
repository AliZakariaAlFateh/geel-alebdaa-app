// followup.js — متابعة المعلمين: من رصد الغياب والمشاركة في فصوله ومن لم يرصد
// للمدير، ولمن يمنحه المدير الصلاحية من الموظفين (وكيل، مشرف...). للعرض فقط.

const FOLLOWUP_STATES = {
  done:             { name: 'رصد الغياب والمشاركة',    badge: 'success' },
  no_participation: { name: 'رصد الغياب بدون مشاركة', badge: 'warning' },
  staff:            { name: 'رصدت الإدارة بدلاً منه',  badge: 'info' },
  none:             { name: 'لم يرصد',                 badge: 'danger' },
  unassigned:       { name: 'بدون فصول مسندة',         badge: 'partial' }
};

function followupState(r) {
  if (!r.class_id) return 'unassigned';
  if (r.sessions) return r.with_participation ? 'done' : 'no_participation';
  return r.by_others ? 'staff' : 'none';
}

class FollowupPage {
  constructor() { this.token = 0; this.rows = []; }

  async init() {
    if (!await openPage()) return;
    this.terms = await fetchTerms();
    this.term = currentTerm(this.terms);
    this.canOpen = can('attendance') || can('attendance_view');   // فتح جدول المعلم نفسه
    const today = todayISO();
    ['fu-from', 'fu-to'].forEach(id => { $(id).value = today; $(id).max = today; $(id).onchange = () => this.load(); });
    $('fu-range').onchange = () => this.load();
    this.fillWeeks();
    $('fu-week').onchange = () => this.load();
    $('fu-term').onchange = () => this.loadWeeks();
    $('fu-weeks').addEventListener('click', (e) => { const b = e.target.closest('[data-week]'); if (b) this.openWeek(b.dataset.week); });

    const unique = (id, name) => () => [...new Map(this.rows.filter(r => r[id]).map(r => [r[id], { id: r[id], name: r[name] }])).values()]
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    const count = (n, total) => (total ? `<b class="${n ? 'txt-success' : 'txt-danger'}">${n}</b> <span class="muted">من ${total}</span>` : '<span class="muted">—</span>');
    this.table = new DataTable('fu-table', {
      name: 'fu', title: 'متابعة المعلمين', search: 'بحث بالمعلم أو الفصل أو المادة', pageSize: 25,
      empty: ['user-check', 'لا يوجد معلمون مفعّلون بعد'],
      columns: [
        { label: 'المعلم', value: r => r.teacher_name, html: r => `<b>${esc(r.teacher_name)}</b>` },
        { label: 'الفصل', value: r => r.class_name || null },
        { label: 'المادة', value: r => r.subject_name },
        { label: 'الحالة', value: r => FOLLOWUP_STATES[r.state].name,
          html: r => `<span class="badge badge-${FOLLOWUP_STATES[r.state].badge}">${FOLLOWUP_STATES[r.state].name}</span>` },
        { label: 'الحصص', value: r => r.sessions, num: true },
        { label: 'فيها مشاركة', value: r => r.with_participation, html: r => count(r.with_participation, r.sessions), num: true },
        { label: 'فيها واجب', value: r => r.with_homework, html: r => count(r.with_homework, r.sessions), num: true },
        { label: 'من الإدارة', value: r => r.by_others, num: true },
        { label: 'آخر رصد له', value: r => r.last_date,
          html: r => (r.last_date ? `${DAY_NAMES[parseISO(r.last_date).getDay()]} ${fmtShort(parseISO(r.last_date))}<small class="muted row-sub">${fmtHijriShort(parseISO(r.last_date))}</small>`
            : '<span class="muted">لم يرصد من قبل</span>') }
      ],
      filters: [
        { key: 'teacher', label: 'المعلم', options: unique('teacher_id', 'teacher_name'), test: (r, v) => r.teacher_id === v },
        { key: 'class', label: 'الفصل', options: unique('class_id', 'class_name'), test: (r, v) => String(r.class_id) === v },
        { key: 'state', label: 'الحالة', options: () => Object.entries(FOLLOWUP_STATES).map(([id, s]) => ({ id, name: s.name })), test: (r, v) => r.state === v }
      ],
      actions: r => (r.sessions || r.by_others
        ? `<button type="button" class="btn btn-sm btn-secondary" data-row="${this.rows.indexOf(r)}">${icon('list')} عرض</button>` : '')
        + (this.canOpen && r.class_id ? `<a class="btn btn-sm btn-ghost" href="${this.sheetUrl(r, r.last_date && r.last_date >= this.period.from ? r.last_date : this.period.to)}">${icon('calendar-days')} الجدول</a>` : '')
    });
    $('fu-table').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-row]');
      if (btn) this.showSessions(this.rows[btn.dataset.row]);
    });
    if (StaffPermissions.allowed()) {
      $('fu-access').hidden = false;
      new StaffPermissions('fu-access-list', ['followup', 'attendance_view']).load();
    }
    await Promise.all([this.load(), this.loadWeeks()]);
  }

  /** جدول الأسبوع لهذا الفصل والمادة كما يراه المعلم */
  sheetUrl(r, date, period = '') {
    return `attendance.html?${new URLSearchParams({ class: r.class_id, subject: r.subject_id, date, ...(period && { period }) })}`;
  }

  // ---------------- الأسابيع ----------------
  /** أسابيع كل الترمات التي بدأت، الأحدث أولاً */
  fillWeeks() {
    const today = todayISO();
    this.weeks = this.terms.flatMap(t => termWeeks(t).filter(w => w.start <= today).map(w => ({ ...w, term: t, id: `${t.id}-${w.index}` }))).reverse();
    fillSelect($('fu-week'), this.weeks.map(w => ({ id: w.id, name: `${w.term.name} — الأسبوع ${w.index}: ${fmtShort(w.days[0])} – ${fmtShort(w.days.at(-1))}` })), { placeholder: 'اختر الأسبوع' });
    $('fu-week').value = this.weeks[0]?.id ?? '';
    const started = this.terms.filter(t => this.weeks.some(w => w.term === t));
    fillSelect($('fu-term'), started, { placeholder: 'اختر الترم' });
    $('fu-term').value = started.includes(this.term) ? this.term.id : started.at(-1)?.id ?? '';
  }

  openWeek(id) {
    $('fu-range').value = 'pick_week';
    $('fu-week').value = id;
    this.load();
    $('fu-range').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async loadWeeks() {
    const root = $('fu-weeks');
    const weeks = this.weeks.filter(w => String(w.term.id) === $('fu-term').value).reverse();
    if (!weeks.length) { root.innerHTML = emptyState('calendar-days', 'لم يبدأ أي ترم بعد'); return; }
    const period = { p_from: weeks[0].start, p_to: [toISO(addDays(parseISO(weeks.at(-1).start), 6)), todayISO()].sort()[0] };
    try {
      const [rows, cells] = await Promise.all([callRpc('get_teacher_followup', period), callRpc('get_followup_weeks', period)]);
      const count = new Map(cells.map(c => [`${c.teacher_id}|${c.class_id}|${c.subject_id}|${c.week_no}`, c]));
      const cellOf = (r, i) => count.get(`${r.teacher_id}|${r.class_id}|${r.subject_id}|${i}`);
      const assigned = rows.filter(r => r.class_id);
      const missed = (r) => weeks.filter((_, i) => !cellOf(r, i)).length;
      new DataTable('fu-weeks', {
        name: 'fuw', title: `رصد المعلمين أسبوعاً بأسبوع - ${weeks[0].term.name}`, search: 'بحث بالمعلم أو الفصل أو المادة', empty: ['user-check', 'لا يوجد معلمون بفصول مسندة'],
        columns: [
          { label: 'المعلم', value: r => r.teacher_name, html: r => `<b>${esc(r.teacher_name)}</b>` },
          { label: 'الفصل والمادة', value: r => `${r.class_name} - ${r.subject_name}`, html: r => `${esc(r.class_name)}<small class="muted row-sub">${esc(r.subject_name)}</small>` },
          { label: 'أسابيع بلا رصد', value: missed, num: true, html: r => `<b class="${missed(r) ? 'txt-danger' : 'txt-success'}">${missed(r)}</b>` },
          ...weeks.map((w, i) => ({
            label: `أ${w.index}`, num: true, value: r => cellOf(r, i)?.sessions ?? 0,
            html: r => {
              const c = cellOf(r, i);
              return `<button type="button" class="week-cell ${!c ? 'is-none' : c.with_participation ? 'is-done' : 'is-part'}" data-week="${w.id}"
                title="الأسبوع ${w.index}: ${c ? `${c.sessions} حصة، ${c.with_participation} فيها مشاركة` : 'لم يرصد'}">${c?.sessions ?? 0}</button>`;
            }
          }))
        ]
      }).setRows(assigned);
    } catch (e) { root.innerHTML = errorHint(e); }
  }

  /** الفترة المختارة { from, to } أو null */
  range() {
    const now = new Date(), today = todayISO();
    const start = weekStart(now, termDays(this.term));   // أيام الإجازة تتبع الأسبوع المنتهي
    switch ($('fu-range').value) {
      case 'today':     return { from: today, to: today };
      case 'week':      return { from: toISO(start), to: today };
      case 'last_week': return { from: toISO(addDays(start, -7)), to: toISO(addDays(start, -1)) };
      case 'pick_week': {
        const w = this.weeks.find(x => x.id === $('fu-week').value);
        return w ? { from: w.start, to: [toISO(addDays(parseISO(w.start), 6)), today].sort()[0] } : null;
      }
      case 'month':     return { from: `${today.slice(0, 8)}01`, to: today };
      case 'term':      return this.term && { from: this.term.start_date, to: this.term.end_date < today ? this.term.end_date : today };
      default: {
        const from = $('fu-from').value, to = $('fu-to').value;
        if (from && to && from > to) toast('تاريخ البداية بعد النهاية', 'warning');
        return from && to && from <= to ? { from, to } : null;
      }
    }
  }

  async load() {
    document.querySelectorAll('[data-custom]').forEach(el => { el.hidden = $('fu-range').value !== 'custom'; });
    document.querySelector('[data-pick-week]').hidden = $('fu-range').value !== 'pick_week';
    this.period = this.range();
    this.rows = [];
    $('fu-stats').innerHTML = '';
    $('fu-title').textContent = '';
    if (!this.period) return this.table.message(emptyState('calendar-days', 'اختر فترة صحيحة لعرض المتابعة'));

    const token = ++this.token;
    this.table.message(emptyState('spinner', 'جاري التحميل...'));
    try {
      const rows = await callRpc('get_teacher_followup', { p_from: this.period.from, p_to: this.period.to });
      if (token !== this.token) return;
      this.rows = rows.map(r => ({ ...r, state: followupState(r) }));
    } catch (e) {
      if (token === this.token) this.table.message(errorHint(e));
      return;
    }
    const a = parseISO(this.period.from), b = parseISO(this.period.to);
    $('fu-title').textContent = this.period.from === this.period.to
      ? `${DAY_NAMES[a.getDay()]} ${fmtBoth(a)}` : `${fmtHijri(a)} – ${fmtHijri(b)}  |  ${fmtGregorian(a)} – ${fmtGregorian(b)}`;
    this.table.config.title = `متابعة المعلمين ${this.period.from} – ${this.period.to}`;
    this.renderStats();
    this.table.setRows(this.rows);
  }

  /** كل معلم يُعد مرة واحدة: كل فصوله، بعضها، أو لا شيء */
  renderStats() {
    const byTeacher = Map.groupBy
      ? Map.groupBy(this.rows.filter(r => r.class_id), r => r.teacher_id)
      : this.rows.filter(r => r.class_id).reduce((m, r) => m.set(r.teacher_id, [...(m.get(r.teacher_id) || []), r]), new Map());
    const teachers = [...byTeacher.values()];
    const all = teachers.filter(t => t.every(r => r.sessions)).length;
    const none = teachers.filter(t => t.every(r => !r.sessions)).length;
    const noPart = teachers.filter(t => t.some(r => r.sessions) && t.every(r => !r.with_participation)).length;
    const card = (cls, iconName, value, label) =>
      `<div class="stat ${cls}"><div class="stat-icon">${icon(iconName)}</div><div><div class="stat-value">${value}</div><div class="stat-label">${label}</div></div></div>`;
    $('fu-stats').innerHTML =
      card('is-success', 'circle-check', all, 'معلم رصد كل فصوله') + card('', 'clipboard-check', teachers.length - all - none, 'معلم رصد بعض فصوله') +
      card('is-danger', 'circle-xmark', none, 'معلم لم يرصد') + card('is-warning', 'hand', noPart, 'معلم رصد بدون أي مشاركة');
  }

  // ---------------- حصص فصل ومادة ----------------
  async showSessions(r) {
    let sessions;
    try {
      sessions = await callRpc('get_followup_sessions', {
        p_from: this.period.from, p_to: this.period.to, p_class_id: r.class_id, p_subject_id: r.subject_id
      });
    } catch (e) { return showError('تعذّر عرض الحصص', e); }
    const mark = (n) => (n ? `<b class="txt-success">${n} طالب</b>` : '<span class="txt-danger">لا يوجد</span>');
    Swal2.fire({
      title: `${esc(r.class_name)} — ${esc(r.subject_name)}`, width: 860, showConfirmButton: false, showCloseButton: true, customClass: { popup: 'swal-rtl' },
      html: `<div class="table-scroll"><table class="data-table">
        <thead><tr><th>اليوم</th><th class="num">الحصة</th><th class="num">حاضر</th><th class="num">غائب</th><th class="num">متأخر</th><th class="num">بعذر</th>
          <th class="num">المشاركة</th><th class="num">الواجب</th><th>رصدها</th>${this.canOpen ? '<th></th>' : ''}</tr></thead>
        <tbody>${sessions.map(s => `<tr>
          <td>${DAY_NAMES[parseISO(s.att_date).getDay()]} ${fmtShort(parseISO(s.att_date))}<small class="muted row-sub">${fmtHijriShort(parseISO(s.att_date))}</small></td>
          <td class="num">${s.period_no}</td><td class="num">${s.present}</td><td class="num">${s.absent}</td><td class="num">${s.late}</td><td class="num">${s.excused}</td>
          <td class="num">${mark(s.participated)}</td><td class="num">${mark(s.homework)}</td>
          <td>${esc(s.teacher_name || '—')}</td>
          ${this.canOpen ? `<td><a class="btn btn-sm btn-ghost" href="${this.sheetUrl(r, s.att_date, s.period_no)}">${icon('eye')} فتح</a></td>` : ''}</tr>`).join('')}</tbody></table></div>`
    });
  }
}
