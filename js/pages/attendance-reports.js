// attendance-reports.js — تقارير الحضور: يومي، أسبوعي، شهري، ترم، سنوي، فترة محددة
// لكل تقرير (غير اليومي) شكلان: مختصر بالمجاميع، وتفصيلي يوم بيوم بالحروف مثل كشف التحضير الورقي.
// العرض للجميع حسب الصلاحية؛ الطباعة وPDF وExcel لمن يملك صلاحية التصدير.

const DAY_STATUS = {
  present: { label: 'حاضر',       short: 'ح', badge: 'success' },
  absent:  { label: 'غائب',       short: 'غ', badge: 'danger' },
  late:    { label: 'متأخر',      short: 'ت', badge: 'warning' },
  partial: { label: 'غياب جزئي',  short: 'ج', badge: 'partial' },
  excused: { label: 'بعذر',       short: 'ع', badge: 'info' }
};

const MARK_LEGEND = [
  ...Object.entries({ present: 'حاضر', absent: 'غائب', late: 'متأخر', excused: 'غائب بعذر', partial: 'غاب عن بعض حصص اليوم' }),
  ['none', 'لم يُرصد']
];
const markOf = (status) => DAY_STATUS[status]?.short || '–';

/** حالة اليوم من مجموع حصصه: غائب = غاب عن كل الحصص المرصودة، جزئي = غاب عن بعضها */
function dayStatus(d) {
  if (d.a === d.n) return 'absent';
  if (d.a > 0) return 'partial';
  if (d.e === d.n) return 'excused';
  return d.l > 0 ? 'late' : 'present';
}

class AttendanceReports {
  constructor(page) {
    this.page = page;
    this.token = 0;
    this.report = null;
    const today = todayISO();
    $('rep-day').value = today; $('rep-day').max = today;
    $('rep-from').value = today; $('rep-to').value = today;
    $('rep-type').onchange = () => { this.showControls(); this.load(); };
    ['rep-view', 'rep-week-from', 'rep-week-to', 'rep-day', 'rep-week', 'rep-month', 'rep-from', 'rep-to'].forEach(id => { $(id).onchange = () => this.load(); });
    $('rep-print').onclick = () => this.print();
    $('rep-export').onclick = () => this.exportExcel();
    ['rep-print', 'rep-export'].forEach(id => { $(id).hidden = !can('export'); });
    StudentCard.bind($('rep-area'), () => page.picker.subjectId, () => this.cardRange());
    this.showControls();
  }

  isActive() { return document.querySelector('.tab-btn.active')?.dataset.tab === 'report'; }
  onSelectionChange() { this.report = null; if (this.isActive()) this.load(); }

  onTermChange() {
    const { weeks, weekIdx, terms } = this.page;
    const options = weekOptions(weeks);
    ['rep-week', 'rep-week-from', 'rep-week-to'].forEach(id => { $(id).innerHTML = options; });
    $('rep-week').value = $('rep-week-to').value = String(weekIdx);
    $('rep-month').innerHTML = AttendanceReports.months(terms).map(m => `<option value="${m.key}">${esc(m.label)}</option>`).join('');
    const thisMonth = todayISO().slice(0, 7);
    if ([...$('rep-month').options].some(o => o.value === thisMonth)) $('rep-month').value = thisMonth;
    this.onSelectionChange();
  }

  /** شهور العام الدراسي بالميلادي مع ما يقابلها بالهجري */
  static months(terms) {
    if (!terms.length) return [];
    const { from, to } = AttendanceReports.yearRange(terms);
    const out = [];
    for (let d = new Date(parseISO(from).getFullYear(), parseISO(from).getMonth(), 1); toISO(d) <= to; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
      const key = toISO(d).slice(0, 7);
      out.push({ key, label: monthLabel(key) });
    }
    return out;
  }

  static yearRange(terms) {
    return { from: terms[0].start_date, to: terms.map(t => t.end_date).sort().at(-1) };
  }

  showControls() {
    const type = $('rep-type').value;
    $('rep-view-group').hidden = type === 'daily';
    document.querySelectorAll('[data-rep-for]').forEach(el => { el.hidden = el.dataset.repFor !== type; });
  }

  /** الفترة المختارة { type, from, to, label, week } أو null */
  period() {
    const { term, terms, weeks } = this.page;
    const type = $('rep-type').value;
    if (type === 'daily') {
      const iso = $('rep-day').value;
      return iso && { type, from: iso, to: iso, label: `اليومي — ${DAY_NAMES[parseISO(iso).getDay()]}` };
    }
    if (type === 'weekly') {
      const week = weeks[Number($('rep-week').value)];
      return week && { type, from: week.from, to: week.to, week, label: `الأسبوعي — الأسبوع ${week.index} (${term.name})` };
    }
    if (type === 'weeks') {
      const a = weeks[Number($('rep-week-from').value)], b = weeks[Number($('rep-week-to').value)];
      if (a && b && a.index > b.index) { toast('أسبوع البداية بعد أسبوع النهاية', 'warning'); return null; }
      return a && b && { type, from: a.from, to: b.to, label: a === b ? `الأسبوع ${a.index} (${term.name})` : `من الأسبوع ${a.index} إلى الأسبوع ${b.index} (${term.name})` };
    }
    if (type === 'p1' || type === 'p2') {
      const part = termPeriods(term).find(p => p.exam === type);
      return part && { type, from: part.from, to: part.to, label: `${part.label} (${term.name})` };
    }
    if (type === 'monthly') {
      const [y, m] = $('rep-month').value.split('-').map(Number);
      return y && { type, from: toISO(new Date(y, m - 1, 1)), to: toISO(new Date(y, m, 0)), label: `الشهري — ${$('rep-month').selectedOptions[0].text}` };
    }
    if (type === 'term') return term && { type, from: term.start_date, to: term.end_date, label: `الفصلي — ${term.name}` };
    if (type === 'yearly') return terms.length && { type, ...AttendanceReports.yearRange(terms), label: 'السنوي' };
    const from = $('rep-from').value, to = $('rep-to').value;
    if (from && to && from > to) { toast('تاريخ البداية بعد النهاية', 'warning'); return null; }
    return from && to && { type, from, to, label: 'لفترة محددة' };
  }

  async load() {
    const { picker, staff } = this.page;
    const area = $('rep-area');
    const period = this.period();
    this.report = null;
    $('rep-stats').innerHTML = ''; $('rep-title').textContent = ''; $('rep-legend').innerHTML = '';
    if (!picker.classId || !period) { area.innerHTML = emptyState('chart-line', 'اختر الفصل والفترة لعرض التقرير'); return; }
    if (!staff && !picker.subjectId) { area.innerHTML = emptyState('book', 'اختر المادة لعرض التقرير'); return; }

    const token = ++this.token;
    area.innerHTML = emptyState('spinner', 'جاري تجهيز التقرير...');
    try {
      const [data, settings] = await Promise.all([
        callRpc('get_attendance_report', {
          p_class_id: picker.classId, p_from: period.from, p_to: period.to, p_subject_id: picker.subjectId || null
        }),
        fetchSettings()
      ]);
      if (token !== this.token) return;
      this.report = this.build(period, data, settings);
    } catch (e) {
      if (token === this.token) area.innerHTML = errorHint(e);
      return;
    }
    this.render();
  }

  // ---------------- تجهيز البيانات ----------------
  build(period, data, cfg) {
    const students = data.students.map(s => ({
      ...s, days: {}, periods: {}, gate: null,
      sum: { present: 0, absent: 0, late: 0, partial: 0, excused: 0 },
      n: 0, missed: 0, lateN: 0, excusedN: 0, part: 0, h1: 0, h2: 0
    }));
    const byId = new Map(students.map(s => [s.id, s]));
    data.days.forEach(d => {
      const s = byId.get(d.s);
      const status = dayStatus(d);
      s.days[d.d] = { ...d, status };
      s.sum[status]++;
      s.n += d.n; s.missed += d.a; s.lateN += d.l; s.excusedN += d.e;
      s.part += d.part; s.h1 += d.h1; s.h2 += d.h2;
    });
    data.periods.forEach(p => { byId.get(p.s).periods[p.p] = p; });
    data.gate.forEach(g => { const s = byId.get(g.s); if (s) s.gate = g; });
    // نفس أوزان الإعدادات المستخدمة في درجة الغياب
    students.forEach(s => {
      const missed = s.missed + s.lateN * cfg.late_absence_weight + s.excusedN * cfg.excused_absence_weight;
      s.absencePct = s.n ? Math.round(missed / s.n * 1000) / 10 : null;
    });
    return {
      period, students, detail: period.type !== 'daily' && $('rep-view').value === 'detail',
      className: this.page.picker.className,
      subject: this.page.picker.subject?.name || 'كل المواد',
      recordedDays: new Set(data.days.map(d => d.d)).size
    };
  }

  /** الجدول كبيانات خام: مصدر واحد للشاشة والطباعة وExcel. العنوان { text, sub } والخلية نص/رقم أو { text, html } */
  table() {
    const { head, rows } = this.buildTable();
    return { head: head.map(h => (typeof h === 'string' ? { text: h, sub: '' } : h)), rows };
  }

  buildTable() {
    const { period, students } = this.report;
    const chip = (key, extra = '') => ({
      text: DAY_STATUS[key].label + extra,
      html: `<span class="badge badge-${DAY_STATUS[key].badge}">${DAY_STATUS[key].label}${extra}</span>`
    });
    const none = { text: '', html: '<span class="muted">—</span>' };
    const pct = (s) => s.absencePct === null ? none : {
      text: s.absencePct,
      html: `<b class="${s.absencePct >= 25 ? 'txt-danger' : s.absencePct >= 10 ? 'txt-warning' : 'txt-success'}">${s.absencePct}%</b>`
    };

    if (period.type === 'daily') {
      const cols = [...new Set(students.flatMap(s => Object.keys(s.periods)))].map(Number).sort((a, b) => a - b);
      const subjectOf = (p) => students.map(s => s.periods[p]?.subject).find(Boolean) || '';
      const hasGate = students.some(s => s.gate);
      return {
        head: ['الطالب', ...cols.map(p => ({ text: `الحصة ${p}`, sub: subjectOf(p) })), ...(hasGate ? ['البوابة'] : []), 'حالة اليوم', 'ملاحظات'],
        rows: students.map(s => [
          { text: s.name, id: s.id },
          ...cols.map(p => s.periods[p] ? chip(s.periods[p].st) : none),
          ...(hasGate ? [s.gate ? chip(s.gate.st, s.gate.t ? ` ${s.gate.t}` : '') : none] : []),
          s.days[period.from] ? chip(s.days[period.from].status) : none,
          Object.values(s.periods).map(p => p.note).filter(Boolean).join(' • ')
        ])
      };
    }

    const totals = (s) => [s.sum.present, s.sum.absent, s.sum.late, s.sum.partial, s.sum.excused];
    const totalHead = ['حضور', 'غياب', 'تأخير', 'غياب جزئي', 'بعذر'];
    const work = (s) => [s.part, s.h1, s.h2, { text: s.h1 + s.h2, html: `<b>${s.h1 + s.h2}</b>` }];
    const workHead = [{ text: 'المشاركات', sub: 'المجموع' }, 'واجب 1', 'واجب 2', { text: 'الواجبات', sub: '1 + 2' }];
    if (period.type === 'weekly') {
      // أيام الدراسة + أي يوم فيه رصد قديم قبل تغيير أيام الدراسة
      const days = [...new Set([...period.week.days.map(toISO), ...students.flatMap(s => Object.keys(s.days))])].sort();
      return {
        head: ['الطالب', ...days.map(parseISO).map(d => ({ text: DAY_NAMES[d.getDay()], sub: `${fmtShort(d)} | ${fmtHijriShort(d)}` })), ...totalHead, ...workHead],
        rows: students.map(s => [
          { text: s.name, id: s.id },
          ...days.map(d => {
            const day = s.days[d];
            return day ? chip(day.status, day.status === 'partial' ? ` ${day.a}/${day.n}` : '') : none;
          }),
          ...totals(s), ...work(s)
        ])
      };
    }

    const weeks = ['term', 'weeks', 'p1', 'p2'].includes(period.type)
      ? this.page.weeks.filter(w => w.from <= todayISO() && w.to >= period.from && w.from <= period.to) : [];
    const missedIn = (s, w) => Object.values(s.days).reduce((sum, d) => sum + (d.d >= w.from && d.d <= w.to ? d.a : 0), 0);
    return {
      head: ['الطالب', ...totalHead.map(h => ({ text: h, sub: 'يوم' })), { text: 'حصص غياب', sub: 'من المرصود' }, 'نسبة الغياب', ...workHead,
        ...weeks.map(w => ({ text: `أ${w.index}`, sub: 'حصص' }))],
      rows: students.map(s => [
        { text: s.name, id: s.id }, ...totals(s), { text: `${s.missed} من ${s.n}` }, pct(s), ...work(s),
        ...weeks.map(w => missedIn(s, w) || none)
      ])
    };
  }

  // ---------------- التقرير التفصيلي ----------------
  /** أسابيع الفترة وأيامها: أيام الدراسة حتى نهاية الأسبوع الحالي + أي يوم فيه رصد فعلي */
  detailWeeks() {
    const { period, students } = this.report;
    const recorded = new Set(students.flatMap(s => Object.keys(s.days)));
    const known = this.page.terms.flatMap(t => termWeeks(t).map(w => ({ ...w, term: t })));
    const now = todayISO();
    const out = known.filter(w => w.to >= period.from && w.from <= period.to && (w.start <= now || period.type === 'weekly')).map(w => {
      const end = toISO(addDays(parseISO(w.start), 6));
      const extra = [...recorded].filter(d => d >= w.start && d <= end);
      const days = [...new Set([...w.days.map(toISO), ...extra])].filter(d => d >= period.from && d <= period.to).sort();
      return { label: `الأسبوع ${w.index}`, term: w.term.name, days };
    }).filter(w => w.days.length);
    const covered = new Set(out.flatMap(w => w.days));
    const rest = [...recorded].filter(d => !covered.has(d)).sort();
    if (rest.length) out.push({ label: 'أيام خارج الأسابيع', term: '', days: rest });
    return out;
  }

  static TOTALS = [
    ['ح', 'أيام الحضور', s => s.sum.present], ['غ', 'أيام الغياب', s => s.sum.absent], ['ت', 'أيام التأخير', s => s.sum.late],
    ['ع', 'أيام بعذر', s => s.sum.excused], ['ج', 'أيام الغياب الجزئي', s => s.sum.partial],
    ['مشاركات', 'مجموع المشاركات', s => s.part], ['واجبات', 'واجب 1 + واجب 2', s => s.h1 + s.h2],
    ['الغياب %', 'نسبة الغياب', s => (s.absencePct === null ? '–' : `${s.absencePct}%`)]
  ];

  /** weeks = كل الأسابيع على الشاشة، وجزء منها لكل ورقة عند الطباعة */
  detailHtml(weeks, { interactive = false, totals = true } = {}) {
    const { students } = this.report;
    const T = totals ? AttendanceReports.TOTALS : [];
    const range = (days, fmt) => (days.length > 1 ? `${fmt(parseISO(days[0]))} – ${fmt(parseISO(days.at(-1)))}` : fmt(parseISO(days[0])));
    const day = (iso, i) => {
      const d = parseISO(iso);
      return `<th class="num ${i ? '' : 'wk-first'}">${DAY_NAMES[d.getDay()].slice(2)}<small>${d.getDate()}/${d.getMonth() + 1}</small><small>${hijriISO(d).split('-').slice(1).reverse().map(Number).join('/')}</small></th>`;
    };
    const mark = (s, iso, i) => {
      const status = s.days[iso]?.status;
      return `<td class="num mark ${i ? '' : 'wk-first'}"><span class="mark-${status || 'none'}">${markOf(status)}</span></td>`;
    };
    const missing = (iso) => students.filter(s => s.days[iso]?.status === 'absent').length;
    return `<table class="data-table roll-sheet">
      <thead>
        <tr><th rowspan="2" class="num">م</th><th rowspan="2" class="sticky-name">اسم الطالب</th>${students[0].nid === undefined ? '' : '<th rowspan="2" class="num">هوية الطالب</th>'}
          ${weeks.map(w => `<th class="num wk-first wk-head" colspan="${w.days.length}">${esc(w.label)}<small>${esc(range(w.days, fmtShort))}</small><small>${esc(range(w.days, fmtHijriShort))}</small></th>`).join('')}
          ${T.length ? `<th class="num wk-first wk-head" colspan="${T.length}">الإجمالي</th>` : ''}</tr>
        <tr>${weeks.map(w => w.days.map(day).join('')).join('')}${T.map(([h, title], i) => `<th class="num ${i ? '' : 'wk-first'}" title="${title}">${h}</th>`).join('')}</tr>
      </thead>
      <tbody>${students.map((s, n) => `<tr${interactive ? ` class="row-link" data-student="${s.id}"` : ''}><td class="num">${n + 1}</td>
        <td class="sticky-name">${interactive ? StudentCard.link(s.id, s.name) : `<b>${esc(s.name)}</b>`}</td>${s.nid === undefined ? '' : `<td class="num">${esc(s.nid || '—')}</td>`}
        ${weeks.map(w => w.days.map((d, i) => mark(s, d, i)).join('')).join('')}
        ${T.map(([, , get], i) => `<td class="num total ${i ? '' : 'wk-first'}">${get(s)}</td>`).join('')}</tr>`).join('')}</tbody>
      <tfoot><tr><th></th><th class="sticky-name">عدد الغائبين</th>${students[0].nid === undefined ? '' : '<th></th>'}
        ${weeks.map(w => w.days.map((d, i) => `<th class="num ${i ? '' : 'wk-first'}">${missing(d) || ''}</th>`).join('')).join('')}${T.map((_, i) => `<th class="${i ? '' : 'wk-first'}"></th>`).join('')}</tr></tfoot>
    </table>`;
  }

  static legendHtml() {
    return `<div class="mark-legend"><b>دليل الحروف:</b>${MARK_LEGEND.map(([key, label]) => `<span class="mark"><span class="mark-${key}">${markOf(key)}</span> ${label}</span>`).join('')}</div>`;
  }

  /** كل ورقة 4 أسابيع كحد أقصى حتى تبقى الحروف مقروءة، والإجمالي في آخر ورقة */
  detailSheets(meta) {
    const weeks = this.detailWeeks(), PER_SHEET = 4, sheets = [];
    for (let i = 0; i < weeks.length; i += PER_SHEET) sheets.push(weeks.slice(i, i + PER_SHEET));
    return sheets.map((part, i) => reportSheet({
      title: `كشف الحضور والغياب التفصيلي — ${this.report.period.label}`,
      meta: [...meta, ...(sheets.length > 1 ? [['الورقة', `${i + 1} من ${sheets.length}`]] : [])],
      table: this.detailHtml(part, { totals: i === sheets.length - 1 }) + AttendanceReports.legendHtml()
    })).join('');
  }

  exportDetail(top) {
    const { students } = this.report;
    const weeks = this.detailWeeks(), T = AttendanceReports.TOTALS, r = top.length, merges = [];
    const info = ['م', 'اسم الطالب', 'هوية الطالب'];
    const row1 = [...info], row2 = info.map(() => '');
    info.forEach((_, c) => merges.push({ s: { r, c }, e: { r: r + 1, c } }));
    const group = (label, cols) => {
      if (cols.length > 1) merges.push({ s: { r, c: row1.length }, e: { r, c: row1.length + cols.length - 1 } });
      row1.push(label, ...cols.slice(1).map(() => '')); row2.push(...cols);
    };
    weeks.forEach(w => group(w.label, w.days.map(d => `${DAY_NAMES[parseISO(d).getDay()].slice(2)}\n${fmtShort(parseISO(d))}\n${fmtHijriShort(parseISO(d))}`)));
    group('الإجمالي', T.map(([, title]) => title));
    saveWorkbook(`${this.fileName()} تفصيلي.xlsx`, [{
      name: 'كشف التحضير', widths: [5, 30, 14, ...row2.slice(3).map(() => 11)], head: [r, r + 1], merges,
      rows: [...top, row1, row2, ...students.map((s, i) => [i + 1, s.name, s.nid || '', ...weeks.flatMap(w => w.days.map(d => markOf(s.days[d]?.status))), ...T.map(([, , get]) => get(s))]),
        [], ['دليل الحروف'], ...MARK_LEGEND.map(([key, label]) => [markOf(key), label])]
    }]);
    toast('تم التصدير', 'success');
  }

  // ---------------- الفترة ----------------
  /** ملف الطالب يفتح على نفس فترة التقرير */
  cardRange() {
    const { from, to } = this.report.period;
    return { label: 'فترة التقرير', from, to };
  }

  dateRange() {
    const { from, to } = this.report.period;
    const a = parseISO(from), b = parseISO(to);
    return from === to ? fmtBoth(a) : `${fmtHijri(a)} – ${fmtHijri(b)}  |  ${fmtGregorian(a)} – ${fmtGregorian(b)}`;
  }

  // ---------------- العرض ----------------
  tableHtml({ interactive }) {
    const { head, rows } = this.table();
    const cell = (c) => {
      if (c === null || typeof c !== 'object') return `<td class="${typeof c === 'number' ? 'num' : ''}">${esc(c)}</td>`;
      if (c.id) return `<td>${interactive ? StudentCard.link(c.id, c.text) : esc(c.text)}</td>`;
      return `<td class="num">${c.html || esc(c.text)}</td>`;
    };
    return `<table class="data-table report-table">
      <thead><tr><th>#</th>${head.map((h, i) => `<th class="${i ? 'num' : ''}">${esc(h.text)}${h.sub ? `<small>${esc(h.sub)}</small>` : ''}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((r, i) => `<tr${interactive ? ` class="row-link" data-student="${r[0].id}"` : ''}><td>${i + 1}</td>${r.map(cell).join('')}</tr>`).join('')}</tbody>
    </table>`;
  }

  stats() {
    const { students, recordedDays } = this.report;
    const sum = (k) => students.reduce((t, s) => t + s.sum[k], 0);
    const all = (get) => students.reduce((t, s) => t + get(s), 0);
    return { recordedDays, part: all(s => s.part), homework: all(s => s.h1 + s.h2), absent: sum('absent'), late: sum('late'), partial: sum('partial'), present: sum('present') };
  }

  render() {
    const { period, students, recordedDays } = this.report;
    const area = $('rep-area');
    $('rep-title').textContent = `تقرير الحضور ${period.label} • ${this.report.subject} • ${this.dateRange()}`;
    if (!students.length) { area.innerHTML = emptyState('users-slash', 'لا يوجد طلاب في هذا الفصل'); return; }
    if (!recordedDays) { area.innerHTML = emptyState('inbox', 'لا يوجد رصد حضور في هذه الفترة'); return; }

    const s = this.stats();
    const card = (cls, iconName, value, label) =>
      `<div class="stat ${cls}"><div class="stat-icon">${icon(iconName)}</div><div><div class="stat-value">${value}</div><div class="stat-label">${label}</div></div></div>`;
    $('rep-stats').innerHTML =
      card('', 'calendar-days', s.recordedDays, 'أيام مرصودة') + card('is-success', 'circle-check', s.present, 'أيام حضور (كل الطلاب)') +
      card('is-danger', 'circle-xmark', s.absent, 'أيام غياب') + card('is-warning', 'clock', s.late, 'أيام تأخير') +
      card('is-info', 'hand', s.part, 'مجموع المشاركات') + card('is-info', 'book-open', s.homework, 'واجبات محلولة (1 + 2)');
    area.innerHTML = this.report.detail ? this.detailHtml(this.detailWeeks(), { interactive: true }) : this.tableHtml({ interactive: true });
    $('rep-legend').innerHTML = this.report.detail ? AttendanceReports.legendHtml() : '';
  }

  fileName() { return `تقرير حضور ${this.report.className} ${this.report.period.label} ${this.report.period.from}`; }
  ready() {
    if (this.report?.recordedDays && this.report.students.length) return true;
    toast('لا توجد بيانات في التقرير', 'warning');
    return false;
  }

  print() {
    if (!this.ready()) return;
    const { period, className, subject } = this.report;
    const s = this.stats();
    const meta = [['الفصل', className], ['المادة', subject], ['التاريخ', this.dateRange()], ['أيام مرصودة', s.recordedDays], ['المشاركات', s.part], ['الواجبات المحلولة', s.homework]];
    safePrint(this.report.detail ? this.detailSheets(meta) : reportSheet({
      title: `تقرير الحضور والغياب ${period.label}`, meta,
      table: this.tableHtml({ interactive: false }), dense: this.table().head.length > 18
    }), { title: this.fileName(), landscape: true, allowed: can('export') });
  }

  exportExcel() {
    if (!this.ready() || !can('export')) return;
    const { head, rows } = this.table();
    const { period, className, subject } = this.report;
    const top = [[`${Brand.name} — تقرير الحضور والغياب ${period.label}`], [`الفصل: ${className}`], [`المادة: ${subject}`], [`التاريخ: ${this.dateRange()}`], []];
    if (this.report.detail) return this.exportDetail(top);
    const text = (c) => (c !== null && typeof c === 'object' ? c.text : c);
    saveWorkbook(`${this.fileName()}.xlsx`, [{
      name: 'الحضور',
      rows: [
        ...top,
        ['#', ...head.map(h => h.sub ? `${h.text} (${h.sub})` : h.text)],
        ...rows.map((r, i) => [i + 1, ...r.map(text)])
      ],
      head: [top.length, top.length],
      widths: [5, 32, ...head.slice(1).map(() => 16)]
    }]);
    toast('تم التصدير', 'success');
  }
}
