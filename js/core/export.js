// export.js — تصدير أي جدول إلى Excel أو PDF (الطباعة ← حفظ بصيغة PDF) بشكل موحد
// table = { title, meta: [[عنوان, قيمة]], head: [نص], rows: [[قيمة]] }

const cleanFileName = (name) => name.replace(/[\\/:*?"<>|]/g, '-');

function exportExcel({ title, meta = [], head, rows }) {
  if (!can('export')) return toast('غير مصرح بالتصدير', 'error');
  if (!rows.length) return toast('لا توجد بيانات للتصدير', 'warning');
  const width = (i) => Math.min(45, Math.max(10, ...[head[i], ...rows.slice(0, 200).map(r => r[i])].map(v => String(v ?? '').length + 3)));
  saveWorkbook(`${title} ${todayISO()}.xlsx`, [{
    name: cleanFileName(title).slice(0, 31),
    rows: [[`${Brand.name} — ${title}`], ...meta.map(([k, v]) => [`${k}: ${v}`]), [], ['#', ...head], ...rows.map((r, i) => [i + 1, ...r.map(v => v ?? '')])],
    widths: [6, ...head.map((_, i) => width(i))],
    head: [meta.length + 2, meta.length + 2]
  }]);
  toast(`تم تصدير ${rows.length} صف`, 'success');
}

async function exportPdf({ title, meta = [], head, rows }) {
  if (!can('export')) return toast('غير مصرح بالتصدير', 'error');
  if (!rows.length) return toast('لا توجد بيانات للتصدير', 'warning');
  // <bdi> يحفظ اتجاه أرقام الجوال والبريد داخل النص العربي
  const table = `<table class="data-table report-table">
    <thead><tr><th>#</th>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r, i) => `<tr><td>${i + 1}</td>${r.map(v => `<td>${CELL_TONES[v] ? `<span class="badge badge-${CELL_TONES[v]}">${esc(v)}</span>` : `<bdi>${esc(v ?? '')}</bdi>`}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  await safePrint(reportSheet({ title, meta: [...meta, ['العدد', rows.length]], table }),
    { title: `${title} ${todayISO()}`, landscape: head.length > 6, margin: '10mm', allowed: true });
}

/** ورقة تقرير رسمية بشعار المدرسة والوزارة */
function reportSheet({ title, meta, table, dense = false }) {
  return `
    <section class="report-sheet ${dense ? 'is-dense' : ''}">
      <header class="report-head">
        <img src="${esc(Brand.logo)}" alt="شعار المؤسسة">
        <div><h1>${esc(Brand.name)}</h1><h2>${esc(title)}</h2></div>
        ${Brand.image('ministry')}
      </header>
      <div class="report-meta">${meta.map(([k, v]) => `<span><b>${esc(k)}</b>${esc(v)}</span>`).join('')}</div>
      ${table}
      <footer class="report-foot">
        <span>طُبع في: ${esc(fmtBoth(new Date()))}</span><span>المسؤول: ................................</span><span>المدير: ${esc(Brand.principalName) || '................................'}</span>
      </footer>
    </section>`;
}

const exportButtons = () => (can('export') ? `
  <button type="button" class="btn btn-secondary btn-sm" data-export="excel" title="تصدير كل النتائج المعروضة بعد التصفية">${icon('file-excel')} Excel</button>
  <button type="button" class="btn btn-secondary btn-sm" data-export="pdf" title="طباعة أو حفظ بصيغة PDF">${icon('file-pdf')} PDF</button>` : '');

/** يربط أزرار التصدير داخل عنصر. getTable ترجع الجدول وقت الضغط */
function bindExport(root, getTable) {
  root.addEventListener('click', (e) => {
    const kind = e.target.closest('[data-export]')?.dataset.export;
    if (!kind) return;
    const table = getTable();
    if (table) (kind === 'excel' ? exportExcel : exportPdf)(table);
  });
}
