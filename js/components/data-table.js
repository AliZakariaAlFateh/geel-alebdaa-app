// data-table.js — جدول موحد: بحث + تصفية بالقوائم + صفحات + تصدير Excel و PDF
//
// new DataTable('students-list', {
//   name: 'students', title: 'قائمة الطلاب', empty: ['user-graduate', 'لا طلاب بعد'],
//   columns: [{ label, value: row => نص, html?: row => HTML, num?, export?: false, screen?: false }],
//   filters: [{ key, label, options: () => [{ id, name }], test: (row, id) => bool }],
//   search: 'بحث في الطلاب', actions?: row => HTML, summary?: rows => [HTML] إجماليات كل الصفوف بعد التصفية
// }).setRows(rows)

class DataTable {
  static PAGE_SIZES = [10, 25, 50, 100];

  constructor(rootId, config) {
    this.root = $(rootId);
    this.config = { filters: [], pageSize: 10, ...config };
    this.rows = [];
    this.page = 1;
    this.size = this.config.pageSize;
    const { name, search, filters } = this.config;
    this.root.classList.add('dt');
    this.root.innerHTML = `
      <div class="dt-bar">
        ${search ? `<div class="form-group has-icon search-field"><label for="${name}-search">${esc(search)}</label>
          ${icon('magnifying-glass', 'field-icon')}<input type="search" id="${name}-search" class="form-control" placeholder=" "></div>` : ''}
        ${filters.map(f => `<div class="form-group dt-filter"><label for="${name}-f-${f.key}">${esc(f.label)}</label>
          <select id="${name}-f-${f.key}" class="form-control"></select></div>`).join('')}
        <div class="dt-export">${exportButtons()}</div>
      </div>
      <div class="table-scroll dt-body"></div>
      <div class="dt-foot"></div>`;
    this.body = this.root.querySelector('.dt-body');
    this.foot = this.root.querySelector('.dt-foot');
    this.searchInput = $(`${name}-search`);
    this.searchInput?.addEventListener('input', () => this.goTo(1));
    this.filterInputs = filters.map(f => $(`${name}-f-${f.key}`));
    this.filterInputs.forEach(el => { el.onchange = () => this.goTo(1); });
    this.foot.addEventListener('click', (e) => { const b = e.target.closest('[data-page]'); if (b) this.goTo(Number(b.dataset.page)); });
    this.foot.addEventListener('change', (e) => { if (e.target.matches('.dt-size')) { this.size = Number(e.target.value); this.goTo(1); } });
    bindExport(this.root.querySelector('.dt-export'), () => this.exportTable());
  }

  /** يحدّث البيانات مع بقاء البحث والتصفية والصفحة كما هي */
  setRows(rows) {
    this.rows = rows;
    const { columns, filters } = this.config;
    this.keys = new Map(rows.map(r => [r, normalizeText(columns.filter(c => c.screen !== false).map(c => c.value(r) ?? '').join(' '))]));
    filters.forEach((f, i) => fillSelect(this.filterInputs[i], f.options(), { placeholder: 'الكل', keep: true }));
    this.render();
    return this;
  }

  message(html) { this.body.innerHTML = html; this.foot.innerHTML = ''; }

  goTo(page) { this.page = page; this.render(); this.body.scrollTop = 0; }

  filtered() {
    const words = normalizeText(this.searchInput?.value).split(' ').filter(Boolean);
    const active = this.config.filters.map((f, i) => [f, this.filterInputs[i].value]).filter(([, v]) => v);
    return this.rows.filter(r => words.every(w => this.keys.get(r).includes(w)) && active.every(([f, v]) => f.test(r, v)));
  }

  render() {
    const { columns, actions, empty } = this.config;
    if (!this.rows.length) return this.message(emptyState(...empty));
    const list = this.filtered();
    if (!list.length) return this.message(emptyState('magnifying-glass', 'لا نتائج مطابقة'));

    const pages = Math.ceil(list.length / this.size);
    this.page = Math.min(this.page, pages);
    const from = (this.page - 1) * this.size;
    const shown = columns.filter(c => c.screen !== false);
    const cell = (c, r) => (c.html ? c.html(r) : esc(c.value(r) ?? '—'));
    this.body.innerHTML = `<table class="data-table">
      <thead><tr><th class="num">#</th>${shown.map(c => `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`).join('')}${actions ? '<th>إجراء</th>' : ''}</tr></thead>
      <tbody>${list.slice(from, from + this.size).map((r, i) => `<tr class="${this.config.rowClass?.(r) || ''}"><td class="num muted">${from + i + 1}</td>
        ${shown.map(c => `<td class="${c.num ? 'num' : ''}">${cell(c, r)}</td>`).join('')}${actions ? `<td><div class="row-actions">${actions(r)}</div></td>` : ''}</tr>`).join('')}</tbody>
    </table>`;
    const { summary } = this.config;
    this.foot.innerHTML = (summary ? `<div class="dt-summary">${summary(list).map(s => `<span>${s}</span>`).join('')}</div>` : '') + this.footHtml(from, list.length, pages);
  }

  footHtml(from, total, pages) {
    const btn = (page, label, { off = false, title = '' } = {}) =>
      `<button type="button" class="page-btn ${page === this.page && !title ? 'active' : ''}" data-page="${page}" ${off ? 'disabled' : ''}
        ${title ? `aria-label="${title}" title="${title}"` : ''} ${page === this.page && !title ? 'aria-current="page"' : ''}>${label}</button>`;
    // 1 … 4 [5] 6 … 20
    const near = [...new Set([1, this.page - 1, this.page, this.page + 1, pages])].filter(p => p >= 1 && p <= pages).sort((a, b) => a - b);
    const numbers = near.map((p, i) => (i && p - near[i - 1] > 1 ? '<span class="page-gap">…</span>' : '') + btn(p, p)).join('');
    return `
      <span class="muted">عرض ${from + 1}–${Math.min(from + this.size, total)} من ${total}</span>
      ${pages > 1 ? `<nav class="pages" aria-label="الصفحات">
        ${btn(this.page - 1, icon('chevron-right'), { off: this.page === 1, title: 'السابق' })}${numbers}
        ${btn(this.page + 1, icon('chevron-left'), { off: this.page === pages, title: 'التالي' })}</nav>` : ''}
      <label class="dt-size-label">صفوف الصفحة
        <select class="form-control input-sm dt-size">${DataTable.PAGE_SIZES.map(n => `<option ${n === this.size ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`;
  }

  /** كل الصفوف بعد التصفية (وليس الصفحة الظاهرة فقط) */
  exportTable() {
    const { title, columns, filters } = this.config;
    const cols = columns.filter(c => c.export !== false);
    const meta = filters.map((f, i) => [f.label, this.filterInputs[i].selectedOptions[0]?.text || '']).filter((_, i) => this.filterInputs[i].value);
    if (this.searchInput?.value.trim()) meta.push(['بحث', this.searchInput.value.trim()]);
    const list = this.filtered();
    this.config.summary?.(list).forEach(html => { const [k, v] = html.replace(/<[^>]+>/g, '').split(': '); meta.push([k, v]); });
    return { title, meta, head: cols.map(c => c.label), rows: list.map(r => cols.map(c => c.value(r))) };
  }
}
