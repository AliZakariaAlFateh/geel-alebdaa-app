// excel.js — قراءة وكتابة ملفات Excel
function readExcelFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target.result);
        const wb = XLSX.read(data, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        // أرقام الجوالات الطويلة تظهر في Excel بصيغة 9.66E+11 — نرجعها لأرقامها الكاملة
        Object.values(ws).forEach(c => { if (c?.t === 'n' && /E\+/i.test(c.w || '')) c.w = String(c.v); });
        resolve(XLSX.utils.sheet_to_json(ws, { defval: '', raw: false }));
      } catch (err) { reject(err); }
    };
    reader.onerror = reject;
    reader.readAsArrayBuffer(file);
  });
}

/** ألوان الحالات في الخلايا، بالحرف أو بالاسم */
const CELL_TONES = {
  'ح': 'success', 'حاضر': 'success', 'غ': 'danger', 'غائب': 'danger', 'ت': 'warning', 'متأخر': 'warning',
  'ع': 'info', 'بعذر': 'info', 'ج': 'partial', 'غياب جزئي': 'partial'
};
const TONE_COLORS = {
  success: ['E8F7EE', '0C7A3C'], danger: ['FDDCDC', 'B4282D'], warning: ['FDF0CF', '8A5A00'], info: ['DCE9FE', '1D5FC4'], partial: ['F3E8FF', '6B21A8']
};

/** تنسيق ورقة تقرير: عنوان، رأس ملون، صفوف متبادلة، وألوان الحالات. head = [أول صف، آخر صف] في رأس الجدول */
function styleSheet(ws, [first, last]) {
  const line = { style: 'thin', color: { rgb: 'D5DEE0' } };
  const border = { top: line, bottom: line, left: line, right: line };
  Object.keys(ws).filter(k => k[0] !== '!').forEach(ref => {
    const { r } = XLSX.utils.decode_cell(ref), cell = ws[ref];
    const base = { font: { name: 'Tahoma', sz: 10 }, alignment: { vertical: 'center', readingOrder: 2, horizontal: typeof cell.v === 'number' ? 'center' : undefined } };
    if (r === 0) cell.s = { ...base, font: { name: 'Tahoma', sz: 14, bold: true, color: { rgb: '0F5E5C' } } };
    else if (r < first) cell.s = base;
    else if (r <= last) cell.s = { border, fill: { fgColor: { rgb: r === first ? '127572' : '17918E' } }, font: { name: 'Tahoma', sz: 10, bold: true, color: { rgb: 'FFFFFF' } },
      alignment: { horizontal: 'center', vertical: 'center', wrapText: true, readingOrder: 2 } };
    else {
      const tone = TONE_COLORS[CELL_TONES[cell.v]];
      const fill = tone?.[0] || ((r - last) % 2 ? 'FFFFFF' : 'F2FAF9');
      cell.s = { ...base, border, fill: { fgColor: { rgb: fill } } };
      if (tone) { cell.s.font = { ...base.font, bold: true, color: { rgb: tone[1] } }; cell.s.alignment = { ...base.alignment, horizontal: 'center' }; }
    }
  });
}

/** يبني ملف Excel من اليمين لليسار. sheets = [{ name, rows, widths, head?: صفوف الرأس (تلوين), merges? }] */
function saveWorkbook(filename, sheets) {
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  sheets.forEach(({ name, rows, widths, head, merges }) => {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = widths.map(wch => ({ wch }));
    if (merges) ws['!merges'] = merges;
    if (head) styleSheet(ws, head);
    XLSX.utils.book_append_sheet(wb, ws, name);
  });
  XLSX.writeFile(wb, filename.replace(/[\\/:*?"<>|]/g, '-'));
}

/** notes (اختياري): شرح الأعمدة في ورقة ثانية */
function downloadTemplate(filename, headers, sampleRow, notes = null) {
  const sheets = [{ name: 'Template', rows: [headers, sampleRow], widths: headers.map(() => 22) }];
  if (notes) sheets.push({ name: 'تعليمات', rows: notes, widths: [22, 70] });
  saveWorkbook(filename, sheets);
  toast('تم تحميل القالب', 'success');
}

function downloadIdReference(filename, headers, rows) {
  saveWorkbook(filename, [{ name: 'IDs', rows: [headers, ...rows], widths: headers.map(() => 25) }]);
  toast('تم تحميل مرجع الأرقام', 'success');
}
