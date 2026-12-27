// fees-reports.js — تقارير المصروفات: حسب المرحلة/الصف/الفصل، وحسب الدفعة، وحركة التحصيل بالشهر وطريقة السداد

class FeesReports {
  static GROUPS = {
    stage: { label: 'المرحلة', key: a => a.stage_id, name: a => a.stage_name },
    grade: { label: 'الصف',    key: a => a.grade_id, name: a => `${a.stage_name} / ${a.grade_name}` },
    class: { label: 'الفصل',   key: a => a.class_id, name: a => `${a.stage_name} / ${a.class_path}` }
  };

  constructor(page) {
    this.page = page;
    this.tables = {};
    $('frep-group').onchange = () => this.renderGroups();
    $('frep-stage').onchange = () => this.renderGroups();
    for (const id of ['frep-groups', 'frep-installments', 'frep-months']) {
      $(`${id}-export`).innerHTML = exportButtons();
      bindExport($(`${id}-export`), () => this.tables[id]);
    }
  }

  render(accounts, payments, installments) {
    this.accounts = accounts;
    fillSelect($('frep-stage'), [...new Map(accounts.map(a => [a.stage_id, { id: a.stage_id, name: a.stage_name }])).values()], { placeholder: 'كل المراحل', keep: true });
    this.renderGroups();
    this.renderInstallments(installments);
    this.renderMonths(payments.filter(p => !p.voided));
  }

  /** جدول بصف إجمالي، ونسخة منه للتصدير. columns = [{ label, value, html?, text? }] */
  table(id, title, columns, rows, totalRow, empty) {
    if (!rows.length) { this.tables[id] = null; $(id).innerHTML = emptyState('chart-column', empty); return; }
    const cells = (r, tag = 'td') => columns.map(c => `<${tag} class="${c.text ? '' : 'num'}">${c.html ? c.html(r) : c.text ? esc(c.value(r)) : money(c.value(r))}</${tag}>`).join('');
    $(id).innerHTML = `<table class="data-table"><thead><tr>${columns.map(c => `<th class="${c.text ? '' : 'num'}">${esc(c.label)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr>${cells(r)}</tr>`).join('')}</tbody><tfoot><tr>${cells(totalRow, 'th')}</tr></tfoot></table>`;
    this.tables[id] = { title: `${title} ${this.page.year.name}`, meta: [['العملة', this.page.currency]], head: columns.map(c => c.label),
      rows: [...rows, totalRow].map(r => columns.map(c => c.value(r))) };
  }

  static bar(percent) {
    return `<span class="fee-bar" title="${percent}%"><i style="width:${Math.min(100, percent)}%"></i></span> <b>${percent}%</b>`;
  }
  static percent(paid, net) { return net ? Math.round(paid / net * 1000) / 10 : 0; }

  renderGroups() {
    const group = FeesReports.GROUPS[$('frep-group').value];
    const list = this.accounts.filter(a => !$('frep-stage').value || String(a.stage_id) === $('frep-stage').value);
    const summary = (name, rows) => {
      const count = (...states) => rows.filter(a => states.includes(a.state)).length;
      const net = sumOf(rows, 'net'), paid = sumOf(rows, 'paid');
      return { name, students: rows.length, full: count('paid'), some: rows.filter(a => a.paid && a.remaining).length, none: rows.filter(a => !a.paid && a.remaining).length,
        discount: sumOf(rows, 'discount'), net, paid, remaining: sumOf(rows, 'remaining'), overdue: sumOf(rows, 'overdue'), percent: FeesReports.percent(paid, net) };
    };
    const groups = new Map();
    list.forEach(a => { const k = group.key(a); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(a); });
    const num = (key, label, cls) => ({ label, value: r => r[key], ...(cls && { html: r => `<span class="${r[key] ? cls : 'muted'}">${money(r[key])}</span>` }) });
    this.table('frep-groups', `المصروفات حسب ${group.label}`, [
      { label: group.label, value: r => r.name, text: true, html: r => `<b>${esc(r.name)}</b>` },
      num('students', 'الطلاب'), num('full', 'سددوا بالكامل'), num('some', 'سددوا جزءاً'), num('none', 'لم يسددوا'),
      num('discount', 'الخصومات'), num('net', 'المطلوب'), num('paid', 'المدفوع', 'txt-success'), num('remaining', 'المتبقي'), num('overdue', 'المتأخر', 'txt-danger'),
      { label: 'نسبة التحصيل', value: r => `${r.percent}%`, html: r => FeesReports.bar(r.percent) }
    ], [...groups.values()].map(rows => summary(group.name(rows[0]) || 'بدون فصل', rows)), summary('الإجمالي', list), 'لا توجد حسابات بعد');
  }

  /** المدفوع يغطي الدفعات بالترتيب — نفس حساب كشف الطالب في القاعدة */
  renderInstallments(installments) {
    const round = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
    let before = 0;
    const rows = installments.map(i => {
      const from = before; before += Number(i.percent);
      let required = 0, paid = 0;
      for (const a of this.accounts) {
        const start = round(a.net * from / 100), amount = round(a.net * before / 100) - start;
        required += amount;
        paid += Math.min(amount, Math.max(0, a.paid - start));
      }
      return { name: i.name, due: i.due_date, required: round(required), paid: round(paid), remaining: round(required - paid) };
    });
    const total = { name: 'الإجمالي', due: '', required: sumOf(rows, 'required'), paid: sumOf(rows, 'paid'), remaining: sumOf(rows, 'remaining') };
    this.table('frep-installments', 'تحصيل الدفعات', [
      { label: 'الدفعة', value: r => r.name, text: true, html: r => `<b>${esc(r.name)}</b>` },
      { label: 'تاريخ الاستحقاق', value: r => r.due, text: true, html: r => (r.due ? `${fmtBoth(parseISO(r.due))}${r.due < todayISO() && r.remaining ? ' <span class="badge badge-danger">حان موعدها</span>' : ''}` : '') },
      { label: 'المطلوب', value: r => r.required }, { label: 'المحصّل', value: r => r.paid }, { label: 'المتبقي', value: r => r.remaining },
      { label: 'نسبة التحصيل', value: r => `${FeesReports.percent(r.paid, r.required)}%`, html: r => FeesReports.bar(FeesReports.percent(r.paid, r.required)) }
    ], rows, total, 'لا توجد دفعات بعد');
  }

  renderMonths(payments) {
    const summary = (name, rows) => ({ name, count: rows.length, total: sumOf(rows, 'amount'),
      ...Object.fromEntries(Object.keys(PAY_METHODS).map(m => [m, sumOf(rows.filter(p => p.method === m), 'amount')])) });
    const months = [...new Set(payments.map(p => p.paid_on.slice(0, 7)))].sort();
    this.table('frep-months', 'حركة التحصيل الشهرية', [
      { label: 'الشهر', value: r => r.name, text: true, html: r => `<b>${esc(r.name)}</b>` },
      { label: 'عدد السندات', value: r => r.count },
      ...Object.entries(PAY_METHODS).map(([m, label]) => ({ label, value: r => r[m] })),
      { label: 'المجموع', value: r => r.total, html: r => `<b>${money(r.total)}</b>` }
    ], months.map(m => summary(parseISO(`${m}-01`).toLocaleDateString('ar-EG-u-nu-latn', { month: 'long', year: 'numeric' }), payments.filter(p => p.paid_on.startsWith(m)))),
    summary('الإجمالي', payments), 'لا توجد مدفوعات بعد');
  }
}
