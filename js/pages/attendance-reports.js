// attendance-reports.js — تقارير الحضور: يومي، أسبوعي، شهري، ترم، سنوي، فترة محددة
// العرض للجميع حسب الصلاحية؛ الطباعة وPDF وExcel للإدارة (مدير / موظف).

const DAY_STATUS = {
  present: { label: 'حاضر',       short: 'ح', badge: 'success' },
  absent:  { label: 'غائب',       short: 'غ', badge: 'danger' },
  late:    { label: 'متأخر',      short: 'م', badge: 'warning' },
  partial: { label: 'غياب جزئي',  short: 'ج', badge: 'partial' },
  excused: { label: 'بعذر',       short: 'ع', badge: 'info' }
};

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
    ['rep-day', 'rep-week', 'rep-month', 'rep-from', 'rep-to'].forEach(id => { $(id).onchange = () => this.load(); });
    $('rep-print').onclick = () => this.print();
    $('rep-export').onclick = () => this.exportExcel();
    ['rep-print', 'rep-export'].forEach(id => { $(id).hidden = !page.staff; });
    StudentCard.bind($('rep-area'), () => page.picker.subjectId);
    this.showControls();
  }

  isActive() { return document.querySelector('.tab-btn.active')?.dataset.tab === 'report'; }
  onSelectionChange() { this.report = null; if (this.isActive()) this.load(); }

  onTermChange() {
    const { weeks, weekIdx, terms } = this.page;
    $('rep-week').innerHTML = weeks.map((w, i) =>
      `<option value="${i}">الأسبوع ${w.index}: ${fmtShort(w.days[0])} – ${fmtShort(w.days[4])}</option>`).join('');
    $('rep-week').value = String(weekIdx);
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
    const hijriMonth = new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura', { month: 'long' });
    for (let d = new Date(parseISO(from).getFullYear(), parseISO(from).getMonth(), 1); toISO(d) <= to; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
      const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
      const hijri = [...new Set([hijriMonth.format(d), hijriMonth.format(last)])].join(' / ');
      out.push({ key: toISO(d).slice(0, 7), label: `${d.toLocaleDateString('ar-EG-u-nu-latn', { month: 'long', year: 'numeric' })} (${hijri})` });
    }
    return out;
  }

  static yearRange(terms) {
    return { from: terms[0].start_date, to: terms.map(t => t.end_date).sort().at(-1) };
  }

  showControls() {
    const type = $('rep-type').value;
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
    $('rep-stats').innerHTML = ''; $('rep-title').textContent = '';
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
      period, students,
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
    if (period.type === 'weekly') {
      return {
        head: ['الطالب', ...period.week.days.map(d => ({ text: DAY_NAMES[d.getDay()], sub: `${fmtShort(d)} | ${fmtHijriShort(d)}` })), ...totalHead],
        rows: students.map(s => [
          { text: s.name, id: s.id },
          ...period.week.days.map(d => {
            const day = s.days[toISO(d)];
            return day ? chip(day.status, day.status === 'partial' ? ` ${day.a}/${day.n}` : '') : none;
          }),
          ...totals(s)
        ])
      };
    }

    const weeks = period.type === 'term' ? this.page.weeks.filter(w => w.from <= todayISO()) : [];
    const missedIn = (s, w) => Object.values(s.days).reduce((sum, d) => sum + (d.d >= w.from && d.d <= w.to ? d.a : 0), 0);
    return {
      head: ['الطالب', ...totalHead.map(h => ({ text: h, sub: 'يوم' })), { text: 'حصص غياب', sub: 'من المرصود' }, 'نسبة الغياب', 'مشاركة', 'واجب 1', 'واجب 2',
        ...weeks.map(w => ({ text: `أ${w.index}`, sub: 'حصص' }))],
      rows: students.map(s => [
        { text: s.name, id: s.id }, ...totals(s), { text: `${s.missed} من ${s.n}` }, pct(s), s.part, s.h1, s.h2,
        ...weeks.map(w => missedIn(s, w) || none)
      ])
    };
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
      <tbody>${rows.map((r, i) => `<tr><td>${i + 1}</td>${r.map(cell).join('')}</tr>`).join('')}</tbody>
    </table>`;
  }

  stats() {
    const { students, recordedDays } = this.report;
    const sum = (k) => students.reduce((t, s) => t + s.sum[k], 0);
    return { recordedDays, absent: sum('absent'), late: sum('late'), partial: sum('partial'), present: sum('present') };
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
      card('is-danger', 'circle-xmark', s.absent, 'أيام غياب') + card('is-warning', 'clock', s.late, 'أيام تأخير');
    area.innerHTML = this.tableHtml({ interactive: true });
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
    safePrint(`
      <section class="report-sheet ${this.table().head.length > 18 ? 'is-dense' : ''}">
        <header class="report-head">
          <img src="Images/logo-Geel_Ebdaa_3.png" alt="">
          <div><h1>مدارس جيل الإبداع</h1><h2>تقرير الحضور والغياب ${esc(period.label)}</h2></div>
          <img src="Images/Logo_Minister_Education_Sudia_With_Vision.jpg" alt="">
        </header>
        <div class="report-meta">
          <span><b>الفصل:</b> ${esc(className)}</span><span><b>المادة:</b> ${esc(subject)}</span>
          <span><b>الفترة:</b> ${esc(this.dateRange())}</span><span><b>أيام مرصودة:</b> ${s.recordedDays}</span>
        </div>
        ${this.tableHtml({ interactive: false })}
        <footer class="report-foot">
          <span>طُبع في: ${esc(fmtBoth(new Date()))}</span><span>المسؤول: ................................</span><span>مدير المدرسة: ................................</span>
        </footer>
      </section>`, { title: this.fileName(), landscape: true, allowed: this.page.staff });
  }

  exportExcel() {
    if (!this.ready() || !this.page.staff) return;
    const { head, rows } = this.table();
    const { period, className, subject } = this.report;
    const text = (c) => (c !== null && typeof c === 'object' ? c.text : c);
    saveWorkbook(`${this.fileName()}.xlsx`, [{
      name: 'الحضور',
      rows: [
        [`تقرير الحضور والغياب ${period.label}`], [`الفصل: ${className}`], [`المادة: ${subject}`], [`الفترة: ${this.dateRange()}`], [],
        ['#', ...head.map(h => h.sub ? `${h.text} (${h.sub})` : h.text)],
        ...rows.map((r, i) => [i + 1, ...r.map(text)])
      ],
      widths: [5, 32, ...head.slice(1).map(() => 16)]
    }]);
    toast('تم التصدير', 'success');
  }
}
