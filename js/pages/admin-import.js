// admin-import.js — استيراد البيانات من Excel مع المعاينة والتعديل قبل الحفظ
// ============================ IMPORT PREVIEW ============================
const IMPORT_PHONES = { students: ['student_phone', 'guardian_phone'], teachers: ['phone'] };   // أعمدة الجوال لكل نوع
let _importPreview = { type: null, rows: [] };

function openImportPreview(type, rows) {
  _importPreview.type = type;
  _importPreview.rows = rows.map(r => ({ data: { ...r } }));
  if (IMPORT_PHONES[type]) _importPreview.rows.forEach(r => { r.data.phone_country = Phone.toCountry(r.data.phone_country); });
  renderImportPreview();
  const modal = $('import-modal');
  if (modal) modal.style.display = 'flex';
}

function closeImportModal() {
  const modal = $('import-modal');
  if (modal) modal.style.display = 'none';
  _importPreview = { type: null, rows: [] };
}
window.closeImportModal = closeImportModal;

const IMPORT_LABELS = {
  stages: 'المراحل', grades: 'الصفوف', classes: 'الفصول',
  subjects: 'المواد', teachers: 'الموظفين والمدرسين', students: 'الطلاب'
};
const IMPORT_ENTITY = {
  stages: 'مرحلة', grades: 'صف', classes: 'فصل',
  subjects: 'مادة', teachers: 'حساب', students: 'طالب'
};

const importCountryColumn = () => ({ key: 'phone_country', label: 'دولة الجوال', type: 'select-fixed',
  options: Phone.commonCountries.concat(Phone.commonCountries.includes(Phone.defaultCountry) ? [] : Phone.defaultCountry)
    .map(c => ({ value: c, label: Phone.countryName(c) })) });

function getImportColumns(type) {
  switch (type) {
    case 'stages':
      return [
        { key: 'name', label: 'اسم المرحلة', type: 'text' },
        { key: 'sort_order', label: 'الترتيب', type: 'number' }
      ];
    case 'grades':
      return [
        { key: 'stage_id', label: 'المرحلة', type: 'select', source: 'stages',
          getLabel: (s) => `${s.name} (#${s.id})` },
        { key: 'name', label: 'اسم الصف', type: 'text' },
        { key: 'sort_order', label: 'الترتيب', type: 'number' }
      ];
    case 'classes':
      return [
        { key: 'grade_level_id', label: 'الصف', type: 'select', source: 'grades',
          getLabel: (g) => {
            const s = adminState.stages.find(x => String(x.id) === String(g.stage_id));
            return `${s ? s.name + ' / ' : ''}${g.name} (#${g.id})`;
          }},
        { key: 'name', label: 'اسم الفصل', type: 'text' }
      ];
    case 'subjects':
      return [
        { key: 'name', label: 'اسم المادة', type: 'text' },
        { key: 'max_score', label: 'الدرجة القصوى للاختبار', type: 'number' },
        { key: 'absence_max_score', label: 'الدرجة القصوى للغياب', type: 'number' },
        { key: 'participation_max_score', label: 'الدرجة القصوى للمشاركة', type: 'number' },
        ...(can('final') ? [{ key: 'final_max_score', label: 'الدرجة القصوى للنهائي', type: 'number' }] : [])
      ];
    case 'teachers':
      return [
        { key: 'full_name', label: 'الاسم', type: 'text' },
        { key: 'email', label: 'البريد', type: 'text' },
        { key: 'password', label: 'كلمة المرور', type: 'text' },
        { key: 'role', label: 'الدور', type: 'select-fixed',
          options: [
            { value: 'teacher', label: 'مدرس' },
            { value: 'employee', label: 'موظف' },
            { value: 'admin', label: 'مدير' }
          ]},
        importCountryColumn(),
        { key: 'phone', label: 'الجوال', type: 'phone' }
      ];
    case 'students':
      return [
        { key: 'full_name', label: 'اسم الطالب', type: 'text' },
        { key: 'class_id', label: 'الفصل', type: 'select', source: 'classes',
          getLabel: (c) => {
            const g = adminState.grades.find(x => String(x.id) === String(c.grade_level_id));
            const s = g ? adminState.stages.find(x => String(x.id) === String(g.stage_id)) : null;
            return `${s ? s.name + ' / ' : ''}${g ? g.name + ' / ' : ''}${c.name} (#${c.id})`;
          }},
        { key: 'national_id', label: 'رقم الهوية', type: 'text' },
        importCountryColumn(),
        { key: 'student_phone', label: 'جوال الطالب', type: 'phone' },
        { key: 'guardian_phone', label: 'جوال ولي الأمر', type: 'phone' }
      ];
  }
  return [];
}

function renderImportPreview() {
  const t = _importPreview.type;
  const rows = _importPreview.rows;
  if (!t) return;

  $('import-modal-title').textContent = `معاينة استيراد ${IMPORT_LABELS[t]} (${rows.length} صف)`;

  const cols = getImportColumns(t);
  const thead = $('import-modal-thead');
  const tbody = $('import-modal-tbody');

  thead.innerHTML = '<tr>' + cols.map(c => `<th>${c.label}</th>`).join('') + '<th>حذف</th></tr>';
  tbody.innerHTML = rows.map((row, i) => renderImportRow(t, row, i, cols)).join('');

  bindPreviewEvents();
}

function renderImportRow(type, row, i, cols) {
  const cells = cols.map(col => {
    const val = row.data[col.key] ?? '';
    if (col.type === 'text') {
      return `<td><input type="text" class="form-control input-sm" data-row="${i}" data-key="${col.key}" value="${esc(val)}"></td>`;
    }
    if (col.type === 'phone') {
      const bad = !Phone.parse(val, row.data.phone_country).ok;
      return `<td><input type="tel" dir="ltr" class="form-control input-sm ${bad ? 'input-error' : ''}" data-row="${i}" data-key="${col.key}" value="${esc(val)}"
        placeholder="${esc(Phone.guide(row.data.phone_country).example)}"></td>`;
    }
    if (col.type === 'number') {
      return `<td><input type="number" class="form-control input-sm" data-row="${i}" data-key="${col.key}" value="${esc(val)}"></td>`;
    }
    if (col.type === 'select-fixed') {
      const opts = col.options.map(o =>
        `<option value="${esc(o.value)}" ${String(val) === String(o.value) ? 'selected' : ''}>${esc(o.label)}</option>`
      ).join('');
      return `<td><select class="form-control input-sm" data-row="${i}" data-key="${col.key}">
        <option value="">— اختر —</option>${opts}</select></td>`;
    }
    if (col.type === 'select') {
      const source = adminState[col.source] || [];
      const hasMatch = source.some(s => String(s.id) === String(val));
      const opts = source.map(s =>
        `<option value="${s.id}" ${String(val) === String(s.id) ? 'selected' : ''}>${esc(col.getLabel(s))}</option>`
      ).join('');
      const invalidMark = (val && !hasMatch) ? `#${val} غير موجود — ` : '';
      return `<td><select class="form-control input-sm ${val && !hasMatch ? 'input-error' : ''}" data-row="${i}" data-key="${col.key}">
        <option value="">${invalidMark}— اختر —</option>${opts}</select></td>`;
    }
    return '<td></td>';
  }).join('');

  return `<tr data-row="${i}">${cells}<td>
    <button class="btn btn-sm btn-danger" onclick="window.__removeImportRow(${i})" title="حذف هذا الصف">${icon('xmark')}</button>
  </td></tr>`;
}

window.__removeImportRow = (i) => {
  _importPreview.rows.splice(i, 1);
  renderImportPreview();
};

/** يلوّن أرقام الصف الخاطئة حسب الدولة المختارة */
function markRowPhones(rowIdx) {
  const { data } = _importPreview.rows[rowIdx];
  IMPORT_PHONES[_importPreview.type].forEach(k => {
    const input = document.querySelector(`#import-modal-tbody [data-row="${rowIdx}"][data-key="${k}"]`);
    input.classList.toggle('input-error', !Phone.parse(data[k], data.phone_country).ok);
    input.placeholder = Phone.guide(data.phone_country).example;
  });
}

function bindPreviewEvents() {
  document.querySelectorAll('#import-modal-tbody input, #import-modal-tbody select').forEach(el => {
    el.addEventListener('input', (e) => {
      const rowIdx = parseInt(e.target.dataset.row);
      const key = e.target.dataset.key;
      _importPreview.rows[rowIdx].data[key] = e.target.value;
      if (IMPORT_PHONES[_importPreview.type]?.includes(key)) markRowPhones(rowIdx);
    });
    el.addEventListener('change', (e) => {
      const rowIdx = parseInt(e.target.dataset.row);
      const key = e.target.dataset.key;
      _importPreview.rows[rowIdx].data[key] = e.target.value;
      if (e.target.tagName === 'SELECT' && e.target.value) {
        e.target.classList.remove('input-error');
      }
      if (key === 'phone_country') markRowPhones(rowIdx);
    });
  });
}

async function confirmImport() {
  const type = _importPreview.type;
  const rows = _importPreview.rows.map(r => r.data);
  if (!rows.length) return toast('لا توجد صفوف للحفظ', 'warning');
  if (IMPORT_PHONES[type]) {
    const bad = rows.filter(r => IMPORT_PHONES[type].some(k => !Phone.parse(r[k], r.phone_country).ok)).length;
    if (bad) {
      document.querySelector('#import-modal-tbody .input-error')?.scrollIntoView({ block: 'center' });
      return toast(`${bad} صف به رقم جوال غير صحيح — صحّح الخانات الحمراء أو امسحها`, 'warning', 5000);
    }
  }

  loadingDialog('جاري حفظ البيانات...');
  try {
    const res = await performImport(type, rows);
    await closeDialog();
    closeImportModal();
    await showImportResult(res.inserted, res.skipped, res.errors, IMPORT_ENTITY[type]);
    await loadAllAdminData();
  } catch (e) {
    await closeDialog();
    showError('فشل الحفظ', e);
  }
}
window.confirmImport = confirmImport;

async function performImport(type, rows) {
  switch (type) {
    case 'stages':   return await importStages(rows);
    case 'grades':   return await importGradeLevels(rows);
    case 'classes':  return await importClasses(rows);
    case 'subjects': return await importSubjects(rows);
    case 'teachers': return await importTeachers(rows);
    case 'students': return await importStudents(rows);
  }
  return { inserted: 0, skipped: 0, errors: ['نوع غير معروف'] };
}

// ---- Import functions ----
async function importStages(rows) {
  const existingNames = new Set(adminState.stages.map(s => s.name.trim()));
  const toInsert = []; const errors = [];
  rows.forEach((r, i) => {
    const name = String(r.name || '').trim();
    if (!name) { errors.push(`صف ${i + 1}: الاسم فارغ`); return; }
    if (existingNames.has(name)) return;
    toInsert.push({ name, sort_order: parseInt(r.sort_order) || 0 });
  });
  if (!toInsert.length) return { inserted: 0, skipped: rows.length, errors };
  const { error } = await _supabase.from('stages').insert(toInsert);
  if (error) throw error;
  return { inserted: toInsert.length, skipped: rows.length - toInsert.length, errors };
}

async function importGradeLevels(rows) {
  const validStageIds = new Set(adminState.stages.map(s => String(s.id)));
  const existingKeys = new Set(adminState.grades.map(g => `${g.stage_id}::${g.name.trim()}`));
  const toInsert = []; const errors = [];
  rows.forEach((r, i) => {
    const stage_id = String(r.stage_id || '').trim();
    const name = String(r.name || '').trim();
    if (!stage_id || !name) { errors.push(`صف ${i + 1}: بيانات ناقصة`); return; }
    if (!validStageIds.has(stage_id)) { errors.push(`صف ${i + 1}: المرحلة #${stage_id} غير موجودة`); return; }
    if (existingKeys.has(`${stage_id}::${name}`)) return;
    toInsert.push({ stage_id: parseInt(stage_id), name, sort_order: parseInt(r.sort_order) || 0 });
  });
  if (!toInsert.length) return { inserted: 0, skipped: rows.length, errors };
  const { error } = await _supabase.from('grade_levels').insert(toInsert);
  if (error) throw error;
  return { inserted: toInsert.length, skipped: rows.length - toInsert.length, errors };
}

async function importClasses(rows) {
  const validGradeIds = new Set(adminState.grades.map(g => String(g.id)));
  const existingKeys = new Set(adminState.classes.map(c => `${c.grade_level_id}::${c.name.trim()}`));
  const toInsert = []; const errors = [];
  rows.forEach((r, i) => {
    const grade_level_id = String(r.grade_level_id || '').trim();
    const name = String(r.name || '').trim();
    if (!grade_level_id || !name) { errors.push(`صف ${i + 1}: بيانات ناقصة`); return; }
    if (!validGradeIds.has(grade_level_id)) { errors.push(`صف ${i + 1}: الصف #${grade_level_id} غير موجود`); return; }
    if (existingKeys.has(`${grade_level_id}::${name}`)) return;
    toInsert.push({ grade_level_id: parseInt(grade_level_id), name });
  });
  if (!toInsert.length) return { inserted: 0, skipped: rows.length, errors };
  const { error } = await _supabase.from('classes').insert(toInsert);
  if (error) throw error;
  return { inserted: toInsert.length, skipped: rows.length - toInsert.length, errors };
}

async function importSubjects(rows) {
  const existingNames = new Set(adminState.subjects.map(s => s.name.trim()));
  const toInsert = []; const errors = [];
  rows.forEach((r, i) => {
    const name = String(r.name || '').trim();
    if (!name) { errors.push(`صف ${i + 1}: الاسم فارغ`); return; }
    if (existingNames.has(name)) return;
    toInsert.push({
      name,
      max_score: parseFloat(r.max_score) || 100,
      absence_max_score: parseFloat(r.absence_max_score) || 0,
      // القوالب القديمة ليس بها عمود المشاركة
      participation_max_score: Number.isNaN(parseFloat(r.participation_max_score)) ? 5 : parseFloat(r.participation_max_score),
      final_max_score: parseFloat(r.final_max_score) || parseFloat(r.max_score) || 100
    });
  });
  if (!toInsert.length) return { inserted: 0, skipped: rows.length, errors };
  const { error } = await _supabase.from('subjects').insert(toInsert);
  if (error) throw error;
  return { inserted: toInsert.length, skipped: rows.length - toInsert.length, errors };
}

async function importTeachers(rows) {
  let inserted = 0, skipped = 0;
  const errors = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const full_name = String(r.full_name || '').trim();
    const email = String(r.email || '').trim();
    const password = String(r.password || '').trim() || 'ChangeMe@123';
    const role = (String(r.role || '').trim() || 'teacher').toLowerCase();
    if (!full_name || !email) { errors.push(`صف ${i + 1}: اسم أو بريد ناقص`); skipped++; continue; }
    if (!['admin','employee','teacher'].includes(role)) { errors.push(`صف ${i + 1}: دور غير صحيح`); skipped++; continue; }

    try {
      await createAccount({ full_name, email, password, role, phone: Phone.parse(r.phone, r.phone_country).e164 });
    } catch (err) {
      Logger.capture(err);
      errors.push(`صف ${i + 1}: ${err.message}`); skipped++; continue;
    }
    inserted++;
    await new Promise(r => setTimeout(r, 250));
  }
  return { inserted, skipped, errors };
}

async function importStudents(rows) {
  const validClassIds = new Set(adminState.classes.map(c => String(c.id)));
  const toInsert = []; const errors = [];
  rows.forEach((r, i) => {
    const full_name = String(r.full_name || '').trim();
    const class_id = String(r.class_id || '').trim();
    if (!full_name) { errors.push(`صف ${i + 1}: الاسم ناقص`); return; }
    if (!class_id) { errors.push(`صف ${i + 1}: رقم الفصل ناقص`); return; }
    if (!validClassIds.has(class_id)) { errors.push(`صف ${i + 1}: الفصل #${class_id} غير موجود`); return; }
    toInsert.push({
      full_name,
      class_id: parseInt(class_id),
      national_id: String(r.national_id || '').trim() || null,
      ...Object.fromEntries(IMPORT_PHONES.students.map(k => [k, Phone.parse(r[k], r.phone_country).e164])),
      created_by: Access.profile.id
    });
  });
  if (!toInsert.length) return { inserted: 0, skipped: rows.length, errors };
  const { error } = await _supabase.from('students').insert(toInsert);
  if (error) throw error;
  return { inserted: toInsert.length, skipped: rows.length - toInsert.length, errors };
}

// ============================ EXCEL IMPORTS UI ============================
function bindExcelImports() {
  $('stages-template-btn')?.addEventListener('click', () => {
    downloadTemplate('قالب_المراحل.xlsx', ['name', 'sort_order'], ['المرحلة المتوسطة', 1]);
  });
  $('stages-import-btn')?.addEventListener('click', async () => {
    const f = $('stages-excel').files[0];
    if (!f) return toast('اختر ملف Excel أولاً', 'warning');
    try {
      const rows = await readExcelFile(f);
      if (!rows.length) return toast('الملف فارغ', 'warning');
      openImportPreview('stages', rows);
    } catch (e) { showError('تعذّر قراءة الملف', e); }
  });

  $('grades-template-btn')?.addEventListener('click', () => {
    downloadTemplate('قالب_الصفوف.xlsx', ['stage_id', 'name', 'sort_order'], [1, 'الصف الأول المتوسط', 1]);
  });
  $('grades-idref-btn')?.addEventListener('click', () => {
    const data = [['stage_id', 'stage_name']];
    adminState.stages.forEach(s => data.push([s.id, s.name]));
    downloadIdReference('مرجع_ارقام_المراحل.xlsx', data[0], data.slice(1));
  });
  $('grades-import-btn')?.addEventListener('click', async () => {
    const f = $('grades-excel').files[0];
    if (!f) return toast('اختر ملف Excel أولاً', 'warning');
    try {
      const rows = await readExcelFile(f);
      if (!rows.length) return toast('الملف فارغ', 'warning');
      openImportPreview('grades', rows);
    } catch (e) { showError('تعذّر قراءة الملف', e); }
  });

  $('classes-template-btn')?.addEventListener('click', () => {
    downloadTemplate('قالب_الفصول.xlsx', ['grade_level_id', 'name'], [1, 'فصل 1']);
  });
  $('classes-idref-btn')?.addEventListener('click', () => {
    const data = [['grade_level_id', 'stage_name', 'grade_name']];
    adminState.grades.forEach(g => {
      const s = adminState.stages.find(x => String(x.id) === String(g.stage_id));
      data.push([g.id, s?.name || '', g.name]);
    });
    downloadIdReference('مرجع_ارقام_الصفوف.xlsx', data[0], data.slice(1));
  });
  $('classes-import-btn')?.addEventListener('click', async () => {
    const f = $('classes-excel').files[0];
    if (!f) return toast('اختر ملف Excel أولاً', 'warning');
    try {
      const rows = await readExcelFile(f);
      if (!rows.length) return toast('الملف فارغ', 'warning');
      openImportPreview('classes', rows);
    } catch (e) { showError('تعذّر قراءة الملف', e); }
  });

  $('subjects-template-btn')?.addEventListener('click', () => {
    downloadTemplate('قالب_المواد.xlsx',
      ['name', 'max_score', 'absence_max_score', 'participation_max_score', ...(can('final') ? ['final_max_score'] : [])],
      ['رياضيات', 100, 5, 5, ...(can('final') ? [100] : [])]);
  });
  $('subjects-import-btn')?.addEventListener('click', async () => {
    const f = $('subjects-excel').files[0];
    if (!f) return toast('اختر ملف Excel أولاً', 'warning');
    try {
      const rows = await readExcelFile(f);
      if (!rows.length) return toast('الملف فارغ', 'warning');
      openImportPreview('subjects', rows);
    } catch (e) { showError('تعذّر قراءة الملف', e); }
  });

  $('teachers-template-btn')?.addEventListener('click', () => {
    downloadTemplate('قالب_المدرسين.xlsx', ['full_name', 'email', 'password', 'role', 'phone_country', 'phone'],
      ['أ. محمد أحمد', 'mohammed@school.com', 'Teacher@123', 'teacher', Phone.defaultCountry.toUpperCase(), '0501234567'],
      [
        ['العمود', 'الشرح'],
        ['full_name', 'الاسم الكامل (مطلوب)'],
        ['email', 'البريد الإلكتروني لتسجيل الدخول (مطلوب)'],
        ['password', 'كلمة المرور المؤقتة'],
        ['role', 'teacher = مدرس، employee = موظف، admin = مدير'],
        ['phone_country', `كود دولة الجوال (اختياري — الافتراضي ${Phone.countryName(Phone.defaultCountry)})`],
        ['phone', 'رقم الجوال (اختياري) — محلي 0501234567 أو دولي +966501234567']
      ]);
  });
  $('teachers-import-btn')?.addEventListener('click', async () => {
    const f = $('teachers-excel').files[0];
    if (!f) return toast('اختر ملف Excel أولاً', 'warning');
    try {
      const rows = await readExcelFile(f);
      if (!rows.length) return toast('الملف فارغ', 'warning');
      openImportPreview('teachers', rows);
    } catch (e) { showError('تعذّر قراءة الملف', e); }
  });

  $('students-template-btn')?.addEventListener('click', () => {
    downloadTemplate('قالب_الطلاب.xlsx',
      ['class_id', 'full_name', 'national_id', 'phone_country', 'student_phone', 'guardian_phone'],
      [adminState.classes[0]?.id ?? 1, 'عبدالله سعد الغامدي', '1234567890', Phone.defaultCountry.toUpperCase(), '0501234567', '0551234567'],
      [
        ['العمود', 'الشرح'],
        ['class_id', 'رقم الفصل — من زر "مرجع أرقام الفصول"'],
        ['full_name', 'الاسم الكامل (مطلوب)'],
        ['national_id', 'رقم الهوية (اختياري، ومطلوب للربط مع نظام البصمة)'],
        ['phone_country', `كود دولة الجوال (اختياري — الافتراضي ${Phone.countryName(Phone.defaultCountry)})`],
        ['student_phone', 'جوال الطالب (اختياري) — محلي 0501234567 أو دولي +966501234567'],
        ['guardian_phone', 'جوال ولي الأمر (اختياري) — بنفس الصيغة'],
        [], ['كود الدولة', 'الدولة'],
        ...Phone.commonCountries.map(c => [c.toUpperCase(), Phone.countryName(c)])
      ]);
  });
  $('students-idref-btn')?.addEventListener('click', () => {
    const data = [['class_id', 'stage_name', 'grade_name', 'class_name']];
    adminState.classes.forEach(c => {
      const g = adminState.grades.find(x => String(x.id) === String(c.grade_level_id));
      const s = g ? adminState.stages.find(x => String(x.id) === String(g.stage_id)) : null;
      data.push([c.id, s?.name || '', g?.name || '', c.name]);
    });
    downloadIdReference('مرجع_ارقام_الفصول.xlsx', data[0], data.slice(1));
  });
  $('students-import-btn')?.addEventListener('click', async () => {
    const f = $('students-excel').files[0];
    if (!f) return toast('اختر ملف Excel أولاً', 'warning');
    try {
      const rows = await readExcelFile(f);
      if (!rows.length) return toast('الملف فارغ', 'warning');
      openImportPreview('students', rows);
    } catch (e) { showError('تعذّر قراءة الملف', e); }
  });
}
