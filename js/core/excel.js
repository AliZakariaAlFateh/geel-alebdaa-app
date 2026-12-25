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

/** يبني ملف Excel من اليمين لليسار. sheets = [{ name, rows, widths }] */
function saveWorkbook(filename, sheets) {
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  sheets.forEach(({ name, rows, widths }) => {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = widths.map(wch => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, name);
  });
  XLSX.writeFile(wb, filename.replace(/[\\/:*?"<>|]/g, '-'));
}

/** notes (اختياري): شرح الأعمدة في ورقة ثانية */
function downloadTemplate(filename, headers, sampleRow, notes = null) {
  const sheets = [{ name: 'Template', rows: [headers, sampleRow], widths: headers.map(() => 22) }];
  if (notes) sheets.push({ name: 'تعليمات', rows: notes, widths: [22, 70] });
  saveWorkbook(filename, sheets);
  toast('تم تحميل القالب ✅', 'success');
}

function downloadIdReference(filename, headers, rows) {
  saveWorkbook(filename, [{ name: 'IDs', rows: [headers, ...rows], widths: headers.map(() => 25) }]);
  toast('تم تحميل مرجع الأرقام ✅', 'success');
}
