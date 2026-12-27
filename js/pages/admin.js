// admin.js — لوحة التحكم: الهيكل الدراسي، المواد، الموظفون، الطلاب، الدرجات، الترمات
// ============================ ADMIN PAGE ============================
const adminState = { stages: [], grades: [], classes: [], subjects: [], staff: [], teachers: [], students: [] };

const adminPanels = {};   // لوحات مستقلة: الإعدادات وسجل الأخطاء
const adminTables = {};   // جداول العرض (DataTable)

async function initAdminPage() {
  if (!await openPage()) return;

  // كل تبويب يظهر لمن يملك صلاحيته فقط
  const tabs = [...document.querySelectorAll('.tab-btn')].filter(b => {
    const allowed = b.dataset.tab === 'logs' ? isDeveloper()
      : b.dataset.tab === 'staff-permissions' ? StaffPermissions.allowed() : !b.dataset.permission || can(b.dataset.permission);
    if (!allowed) b.remove();
    return allowed;
  });
  $('subject-final-max').closest('.form-group').hidden = !can('final');
  adminPanels.settings = new SettingsPanel();
  if (StaffPermissions.allowed()) adminPanels['staff-permissions'] = new StaffPermissions('staff-permissions');
  if (isDeveloper()) adminPanels.logs = new ErrorLogPanel();
  createAdminTables();
  bindTermsAdmin();
  await loadTermsAdmin();   // أسماء الترمات مطلوبة في عرض الدرجات أيضاً
  tabs.forEach(btn => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));

  const wanted = location.hash.slice(1);   // مثال: admin.html#logs
  switchTab((tabs.find(b => b.dataset.tab === wanted) || tabs[0]).dataset.tab);
  await loadAllAdminData();
  bindAdminForms();
  bindStaffForm();
  bindTeacherAssignments();
  bindStudentForm();
  bindGradesView();
  bindExcelImports();
}

function createAdminTables() {
  const rowButtons = (...list) => list.map(([fn, args, cls, iconName, label]) =>
    `<button type="button" class="btn btn-sm ${cls}" onclick="window.${fn}(${args.map(a => `'${a}'`).join()})">${icon(iconName)} ${label}</button>`).join('');
  const classOptions = () => adminState.classes.map(c => ({ id: c.id, name: classPath(c) }));
  const className = (id) => { const c = adminState.classes.find(x => x.id === id); return c ? classPath(c) : ''; };

  adminTables.students = new DataTable('students-list', {
    name: 'students', title: 'قائمة الطلاب', search: 'بحث في الطلاب', empty: ['user-graduate', 'لا طلاب بعد'],
    columns: [
      { label: 'رقم الطالب', value: s => s.id, screen: false },
      { label: 'الاسم', value: s => s.full_name, html: s => StudentCard.link(s.id, s.full_name) },
      { label: 'الفصل', value: s => className(s.class_id) },
      { label: 'رقم الهوية', value: s => s.national_id },
      { label: 'جوال الطالب', value: s => s.student_phone, html: s => Phone.html(s.student_phone) },
      { label: 'جوال ولي الأمر', value: s => s.guardian_phone, html: s => Phone.html(s.guardian_phone) }
    ],
    filters: [{ key: 'class', label: 'الفصل', options: classOptions, test: (s, id) => String(s.class_id) === id }],
    actions: s => rowButtons(['__transferStudent', [s.id], 'btn-secondary', 'right-left', 'نقل'],
      ['__editStudent', [s.id], 'btn-warning', 'pen', 'تعديل'], ['__delStudent', [s.id], 'btn-danger', 'trash-can', 'حذف'])
  });

  adminTables.subjects = new DataTable('subjects-list', {
    name: 'subjects', title: 'قائمة المواد', search: 'بحث في المواد', empty: ['book', 'لا مواد بعد'],
    columns: [
      { label: 'المادة', value: s => s.name, html: s => `<b>${esc(s.name)}</b>` },
      { label: 'درجة الاختبار', value: s => s.max_score, num: true },
      { label: 'درجة الغياب', value: s => s.absence_max_score ?? 0, num: true },
      { label: 'درجة المشاركة', value: s => s.participation_max_score, num: true },
      ...(can('final') ? [{ label: 'الاختبار النهائي', value: s => s.final_max_score, num: true }] : []),
      { label: 'مجموع الفترة', value: s => Number(s.max_score) + Number(s.absence_max_score ?? 0) + Number(s.participation_max_score), num: true }
    ],
    actions: s => rowButtons(['__editSubject', [s.id], 'btn-warning', 'pen', 'تعديل'], ['__delSubject', [s.id], 'btn-danger', 'trash-can', 'حذف'])
  });

  adminTables.staff = new AccountsTable('teachers-list', { name: 'staff', title: 'الموظفون والمدرسون', onChange: loadAllAdminData });

  const teacherName = (a) => a.profiles?.full_name || a.profiles?.email || '';
  const assignedNames = (a) => adminState.classes.filter(c => a.classIds.includes(c.id)).map(classPath);
  adminTables.assignments = new DataTable('assign-list', {
    name: 'assignments', title: 'إسناد المواد والفصول', search: 'بحث في الإسنادات', empty: ['link', 'لا إسنادات بعد'],
    columns: [
      { label: 'المدرس', value: teacherName, html: a => `<b>${esc(teacherName(a))}</b>` },
      { label: 'المادة', value: a => a.subjects?.name },
      { label: 'الفصول', value: a => assignedNames(a).join('، '),
        html: a => `<div class="chips">${assignedNames(a).map(n => `<span class="chip">${esc(n)}</span>`).join('')
          || `<span class="badge badge-warning">${icon('triangle-exclamation')} لم تُحدد فصول — لا يرى المدرس أي طلاب</span>`}</div>` }
    ],
    filters: [
      { key: 'subject', label: 'المادة', options: () => adminState.subjects, test: (a, id) => String(a.subject_id) === id },
      { key: 'class', label: 'الفصل', options: classOptions, test: (a, id) => a.classIds.includes(Number(id)) }
    ],
    actions: a => rowButtons(['__editAssign', [a.teacher_id, a.subject_id], 'btn-warning', 'pen', 'الفصول'],
      ['__delAssign', [a.teacher_id, a.subject_id], 'btn-danger', 'link-slash', 'فك'])
  });

  adminTables.grades = new DataTable('gv-list', {
    name: 'gv', title: 'الدرجات', search: 'بحث في الدرجات', empty: ['chart-column', 'لا توجد درجات مطابقة'],
    columns: [
      { label: 'الطالب', value: g => g.students?.full_name, html: g => `<b>${esc(g.students?.full_name || '')}</b>` },
      { label: 'الفصل', value: g => className(g.class_id) },
      { label: 'المادة', value: g => g.subjects?.name },
      { label: 'الترم', value: g => termLabel(g.term) },
      { label: 'الفترة', value: g => examLabel(g.exam) },
      { label: 'الاختبار', value: g => g.score, num: true },
      { label: 'الغياب', value: g => g.absence_score, num: true },
      { label: 'المشاركة', value: g => g.participation_score, num: true },
      { label: 'المجموع', value: g => g.total_score, html: g => `<b>${g.total_score ?? '—'}</b>`, num: true },
      { label: 'المدرس', value: g => g.profiles?.full_name || g.profiles?.email }
    ]
  });

  adminTables.terms = new DataTable('terms-list', {
    name: 'terms', title: 'الترمات الدراسية', empty: ['calendar-days', 'لا ترمات بعد'],
    columns: [
      { label: 'الترم', value: t => t.name, html: t => `<b>${esc(t.name)}</b>` },
      { label: 'البداية', value: t => fmtDates(t.start_date), html: t => dateCell(t.start_date) },
      { label: 'النهاية', value: t => fmtDates(t.end_date), html: t => dateCell(t.end_date) },
      { label: 'الأسابيع', value: t => termWeeks(t).length, num: true },
      { label: 'بداية الفترة الثانية', value: t => fmtDates(t.period2_start), html: t => (t.period2_start ? dateCell(t.period2_start) : '—') },
      { label: 'أيام الدراسة', value: t => termDays(t).map(d => DAY_NAMES[d]).join('، ') },
      { label: 'حصص/يوم', value: t => t.periods_per_day, num: true }
    ],
    actions: t => rowButtons(['__editTerm', [t.id], 'btn-warning', 'pen', 'تعديل'], ['__delTerm', [t.id], 'btn-danger', 'trash-can', 'حذف'])
  });

  // الشجرة نفسها ليست جدولاً، فنصدّرها كقائمة فصول
  $('tree-export').innerHTML = exportButtons();
  bindExport($('tree-export'), () => ({
    title: 'المراحل والصفوف والفصول', head: ['المرحلة', 'الصف', 'الفصل', 'عدد الطلاب'],
    rows: adminState.stages.flatMap(st => adminState.grades.filter(g => g.stage_id === st.id).flatMap(g =>
      adminState.classes.filter(c => c.grade_level_id === g.id).map(c =>
        [st.name, g.name, c.name, adminState.students.filter(s => s.class_id === c.id).length])))
  }));
}

function classPath(c) {
  const g = adminState.grades.find(x => String(x.id) === String(c.grade_level_id));
  const st = g && adminState.stages.find(x => String(x.id) === String(g.stage_id));
  return [st?.name, g?.name, c.name].filter(Boolean).join(' / ');
}

function switchTab(name) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.dataset.panel === name));
  if (name === 'grades') loadGradesView();
  if (name === 'terms') loadTermsAdmin();
  adminPanels[name]?.load();
}

function renderAdminStats() {
  const set = (id, v) => { if ($(id)) $(id).textContent = v; };
  set('st-classes', adminState.classes.length);
  set('st-students', adminState.students.length);
  set('st-teachers', adminState.teachers.length);
  set('st-subjects', adminState.subjects.length);
}

// -------- Terms (الترمات) --------
let _adminTerms = [];
let _editingTerm = null;   // الترم المفتوح للتعديل، أو null عند إضافة ترم جديد

async function loadTermsAdmin() {
  try {
    _adminTerms = await fetchTerms();
    adminTables.terms.setRows(_adminTerms);
  } catch (e) { adminTables.terms.message(errorHint(e)); }
}

/** يجهّز النموذج لإضافة ترم (بدون قيمة) أو لتعديل ترم موجود */
function openTermForm(term = null) {
  _editingTerm = term;
  $('term-form').reset();
  $('term-form-title').textContent = term ? `تعديل ${term.name}` : 'إضافة ترم';
  $('term-submit').innerHTML = term ? `${icon('floppy-disk')} حفظ التعديل` : `${icon('plus')} إضافة الترم`;
  $('term-cancel').hidden = !term;
  if (!term) return;
  $('term-name').value = term.name;
  $('term-start').value = term.start_date;
  $('term-end').value = term.end_date;
  $('term-weeks').value = termWeeks(term).length;
  $('term-periods').value = term.periods_per_day;
  if (term.period2_start) $('term-p1-weeks').value = periodOneWeeks(term);
}

/** عدد أسابيع الفترة الأولى */
const periodOneWeeks = (term) => termWeeks(term).filter(w => w.from < term.period2_start).length;

function bindTermsAdmin() {
  // الترم الجديد يأخذ أيام الدراسة من آخر ترم
  const formTerm = () => _editingTerm || { school_days: _adminTerms.at(-1)?.school_days };
  // عدد الأسابيع ↔ تاريخ النهاية: تعديل أحدهما يحسب الآخر
  const syncEnd = () => {
    const weeks = parseInt($('term-weeks').value);
    if ($('term-start').value && weeks > 0) $('term-end').value = termEndFromWeeks($('term-start').value, weeks, termDays(formTerm()));
  };
  $('term-weeks').addEventListener('input', syncEnd);
  $('term-start').addEventListener('change', syncEnd);
  $('term-end').addEventListener('change', () => {
    $('term-weeks').value = termWeeks({ ...formTerm(), start_date: $('term-start').value, end_date: $('term-end').value }).length || '';
  });
  $('term-cancel').onclick = () => openTermForm();
  $('term-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const row = {
      name: $('term-name').value.trim(),
      start_date: $('term-start').value,
      end_date: $('term-end').value,
      periods_per_day: parseInt($('term-periods').value) || 7
    };
    if (!row.name || !row.start_date || !row.end_date) return toast('أكمل بيانات الترم', 'warning');
    if (row.end_date < row.start_date) return toast('تاريخ النهاية قبل البداية!', 'warning');
    if (!_editingTerm) row.school_days = termDays(formTerm());
    const weeks = termWeeks({ ...formTerm(), ...row }), p1Weeks = parseInt($('term-p1-weeks').value);
    if (p1Weeks) {
      if (p1Weeks >= weeks.length) return toast(`أسابيع الفترة الأولى يجب أن تكون أقل من ${weeks.length}`, 'warning');
      row.period2_start = weeks[p1Weeks].start;
    } else row.period2_start = null;   // فارغة = نصف الترم، تحسبها القاعدة
    const moved = _editingTerm?.period2_start && _editingTerm.period2_start <= todayISO() && row.period2_start !== _editingTerm.period2_start;
    if (moved && !await confirmDialog('تغيير حدود الفترتين؟', 'سيُعاد احتساب الغياب والمشاركة في الفترتين لكل الطلاب، ما عدا ما عدّله المعلم يدوياً.', 'نعم، غيّرها')) return;
    const terms = _supabase.from('academic_terms');
    const { error } = await (_editingTerm ? terms.update(row).eq('id', _editingTerm.id).select('id').single() : terms.insert(row));
    if (error) return showError('تعذّر حفظ الترم', error);
    toast(_editingTerm ? 'تم تعديل الترم' : 'تمت إضافة الترم', 'success');
    openTermForm();
    loadTermsAdmin();
  });
}
window.__editTerm = (id) => {
  openTermForm(_adminTerms.find(t => String(t.id) === String(id)));
  $('term-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
  $('term-name').focus({ preventScroll: true });
};
window.__delTerm = async (id) => {
  const term = _adminTerms.find(t => String(t.id) === String(id));
  const ok = await confirmDialog(`حذف ${term.name}؟`, 'سجلات الحضور تبقى محفوظة، لكن أسابيع هذا الترم لن تظهر في صفحة الحضور. الترم الذي فيه درجات لا يُحذف.');
  if (!ok) return;
  const { error } = await _supabase.from('academic_terms').delete().eq('id', id);
  if (error) return showError('تعذّر حذف الترم', error);
  toast('تم حذف الترم', 'success');
  if (_editingTerm === term) openTermForm();
  loadTermsAdmin();
};

async function loadAllAdminData() {
  const [stages, grades, classes, subjects, profiles, students, settings] = await Promise.all([
    _supabase.from('stages').select('*').order('sort_order'),
    _supabase.from('grade_levels').select('*').order('sort_order'),
    _supabase.from('classes').select('*').order('name'),
    _supabase.from('subjects').select('*').order('name'),
    _supabase.from('profiles').select('*').order('full_name'),
    fetchAllRows(() => _supabase.from('students').select('*').order('full_name').order('id')),
    fetchSettings()
  ]);
  const failed = [stages, grades, classes, subjects, profiles].find(r => r.error);
  if (failed) throw failed.error;
  Phone.defaultCountry = settings.default_phone_country;
  adminState.stages   = stages.data   || [];
  adminState.grades   = grades.data   || [];
  adminState.classes  = classes.data  || [];
  adminState.subjects = subjects.data || [];
  adminState.staff    = (profiles.data || []).filter(p => p.role !== 'developer');
  adminState.teachers = adminState.staff.filter(p => p.role !== 'admin');
  adminState.students = students;

  renderStagesTree();
  adminTables.subjects.setRows(adminState.subjects);
  adminTables.staff.setRows(adminState.staff);
  adminTables.students.setRows(adminState.students);
  fillAdminSelects();
  renderAdminStats();
  await renderAssignments();
}

function fillAdminSelects() {
  // الموظف لا يمنح دور المدير
  if (Access.profile.role === 'employee') $('teacher-role').querySelector('[value=admin]')?.remove();
  const gradesWithPath = adminState.grades.map(g => {
    const s = adminState.stages.find(x => String(x.id) === String(g.stage_id));
    return { id: g.id, name: `${s ? s.name + ' / ' : ''}${g.name} (#${g.id})` };
  });
  fillSelect($('gl-stage'), gradesWithPath, { placeholder: 'اختر الصف' });
  fillSelect($('stage-select-for-grade'), adminState.stages, { placeholder: 'اختر المرحلة' });

  const classesWithPath = adminState.classes.map(c => {
    const g = adminState.grades.find(x => String(x.id) === String(c.grade_level_id));
    const s = g ? adminState.stages.find(x => String(x.id) === String(g.stage_id)) : null;
    return {
      id: c.id,
      name: `${s ? s.name + ' / ' : ''}${g ? g.name + ' / ' : ''}${c.name} (#${c.id})`
    };
  });
  fillSelect($('student-class'), classesWithPath, { placeholder: 'اختر الفصل' });

  fillSelect($('assign-subject'), adminState.subjects, { placeholder: 'اختر المادة' });
  fillSelect($('assign-teacher'),
    adminState.teachers.filter(AccountsTable.isOn).map(t => ({ id: t.id, name: t.full_name || t.email })),
    { placeholder: 'اختر المدرس' });

  fillSelect($('gv-class'), classesWithPath, { placeholder: 'كل الفصول' });
  fillSelect($('gv-subject'), adminState.subjects, { placeholder: 'كل المواد' });
}

// -------- Stages / Grades / Classes Tree --------
function renderStagesTree() {
  const root = $('stages-tree');
  if (!root) return;
  root.innerHTML = '';
  if (!adminState.stages.length) {
    root.innerHTML = '<p class="muted">لا توجد مراحل بعد.</p>'; return;
  }
  adminState.stages.forEach(st => {
    const grades = adminState.grades.filter(g => String(g.stage_id) === String(st.id));
    const div = document.createElement('div');
    div.className = 'tree-node';
    div.innerHTML = `
      <div class="tree-head">
        <strong>${esc(st.name)} <small class="muted">#${st.id}</small></strong>
        <div style="display:flex; gap:4px;">
          <button class="btn btn-sm btn-warning" onclick="window.__editStage('${st.id}')">تعديل</button>
          <button class="btn btn-sm btn-danger" data-del-stage="${st.id}">حذف</button>
        </div>
      </div>
      <div class="tree-children">
        ${grades.map(g => {
          const cls = adminState.classes.filter(c => String(c.grade_level_id) === String(g.id));
          return `
            <div class="tree-sub">
              <div class="tree-head">
                <span>${esc(g.name)} <small class="muted">#${g.id}</small></span>
                <div style="display:flex; gap:4px;">
                  <button class="btn btn-sm btn-warning" onclick="window.__editGrade('${g.id}')">تعديل</button>
                  <button class="btn btn-sm btn-danger" data-del-grade="${g.id}">حذف</button>
                </div>
              </div>
              <div class="chips">
                ${cls.map(c => `
                  <span class="chip">
                    ${esc(c.name)} <small style="opacity:.7;">#${c.id}</small>
                    <button class="chip-x" onclick="window.__editClass('${c.id}')" title="تعديل" style="color:#f59e0b;">${icon('pen')}</button>
                    <button class="chip-x" data-del-class="${c.id}" title="حذف">${icon('xmark')}</button>
                  </span>
                `).join('') || '<span class="muted">لا فصول</span>'}
              </div>
            </div>
          `;
        }).join('') || '<p class="muted">لا صفوف</p>'}
      </div>
    `;
    root.appendChild(div);
  });
  root.querySelectorAll('[data-del-stage]').forEach(b => b.onclick = () => delRow('stages', b.dataset.delStage, 'المرحلة'));
  root.querySelectorAll('[data-del-grade]').forEach(b => b.onclick = () => delRow('grade_levels', b.dataset.delGrade, 'الصف'));
  root.querySelectorAll('[data-del-class]').forEach(b => b.onclick = () => delRow('classes', b.dataset.delClass, 'الفصل'));
}

async function delRow(table, id, label = 'العنصر') {
  const ok = await confirmDialog(`حذف ${label}؟`, `سيتم حذف هذا الـ${label} وكل ما يتبعه. لا يمكن التراجع!`);
  if (!ok) return;
  loadingDialog('جاري الحذف...', '');
  const { error } = await _supabase.from(table).delete().eq('id', id);
  await closeDialog();
  if (error) {
    Swal2.fire({ icon: 'error', title: 'فشل الحذف', text: error.message, customClass: { popup: 'swal-rtl' } });
    return;
  }
  toast('تم الحذف بنجاح', 'success');
  await loadAllAdminData();
}

// -------- Admin Forms --------
function bindAdminForms() {
  $('stage-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('stage-name').value.trim();
    if (!name) return toast('اكتب اسم المرحلة', 'warning');
    const { error } = await _supabase.from('stages').insert({ name });
    if (error) return toast(error.message, 'error');
    $('stage-name').value = '';
    toast('تمت إضافة المرحلة', 'success');
    await loadAllAdminData();
  });

  $('grade-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const stage_id = $('stage-select-for-grade').value;
    const name = $('grade-name').value.trim();
    if (!stage_id || !name) return toast('اختر المرحلة واكتب اسم الصف', 'warning');
    const { error } = await _supabase.from('grade_levels').insert({ stage_id, name });
    if (error) return toast(error.message, 'error');
    $('grade-name').value = '';
    toast('تمت إضافة الصف', 'success');
    await loadAllAdminData();
  });

  $('class-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const grade_level_id = $('gl-stage').value;
    const name = $('class-name').value.trim();
    if (!grade_level_id || !name) return toast('اختر الصف واكتب اسم الفصل', 'warning');
    const { error } = await _supabase.from('classes').insert({ grade_level_id, name });
    if (error) return toast(error.message, 'error');
    $('class-name').value = '';
    toast('تمت إضافة الفصل', 'success');
    await loadAllAdminData();
  });

  $('subject-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('subject-name').value.trim();
    const max_score = parseFloat($('subject-max').value) || 100;
    const absence_max_score = parseFloat($('subject-absence-max').value) || 0;
    const participation_max_score = parseFloat($('subject-participation-max').value) || 0;
    if (!name) return toast('اكتب اسم المادة', 'warning');
    const final_max_score = (can('final') && parseFloat($('subject-final-max').value)) || max_score;
    const row = { name, max_score, absence_max_score, participation_max_score, final_max_score };
    const { error } = await _supabase.from('subjects').insert(row);
    if (error) return toast(error.message, 'error');
    $('subject-name').value = '';
    $('subject-max').value = 100;
    $('subject-absence-max').value = 5;
    $('subject-participation-max').value = 5;
    $('subject-final-max').value = 100;
    toast('تمت إضافة المادة', 'success');
    await loadAllAdminData();
  });
}

// -------- المواد --------
window.__delSubject = async (id) => { await delRow('subjects', id, 'المادة'); };

// -------- الموظفون والمدرسون --------
function bindStaffForm() {
  const form = $('teacher-form');
  const phone = Phone.attach($('teacher-phone'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const account = {
      full_name: $('teacher-name').value.trim(),
      email: $('teacher-email').value.trim(),
      password: $('teacher-password').value || 'ChangeMe@123',
      role: $('teacher-role').value
    };
    if (!account.full_name || !account.email) return toast('اكتب الاسم والإيميل', 'warning');
    if (!phone.isValid()) return toast('رقم الجوال غير صحيح للدولة المختارة', 'warning');
    loadingDialog('جاري إنشاء الحساب...', 'قد يأخذ ثانية');
    try {
      await createAccount({ ...account, phone: phone.value() });
      await closeDialog();
    } catch (err) {
      await closeDialog();
      return showError('فشل الإنشاء', err);
    }
    form.reset();
    phone.clear();
    showCredentials(account);
    await loadAllAdminData();
  });
}

// -------- إسناد المواد والفصول للمدرسين --------
let _assignments = [];

function bindTeacherAssignments() {
  $('assign-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const p_teacher = $('assign-teacher').value, p_subject = $('assign-subject').value;
    const p_class_ids = [...document.querySelectorAll('#assign-classes input:checked')].map(i => Number(i.value));
    if (!p_teacher || !p_subject) return toast('اختر المدرس والمادة', 'warning');
    if (!p_class_ids.length) return toast('حدد فصلاً واحداً على الأقل', 'warning');
    try {
      await callRpc('set_teacher_classes', { p_teacher, p_subject, p_class_ids });
      toast(`تم إسناد ${p_class_ids.length} فصل`, 'success');
      await renderAssignments();
    } catch (err) { showError('فشل الإسناد', err); }
  });
  ['assign-teacher', 'assign-subject'].forEach(id => $(id).addEventListener('change', renderAssignClasses));
}

function assignedClasses(teacherId, subjectId) {
  return _assignments.find(a => a.teacher_id === teacherId && String(a.subject_id) === String(subjectId))?.classIds || [];
}

/** خانات الفصول مجمّعة بالصف، مع تحديد المسند حالياً */
function renderAssignClasses() {
  const mine = new Set(assignedClasses($('assign-teacher').value, $('assign-subject').value));
  $('assign-classes').innerHTML = adminState.grades.map(g => {
    const list = adminState.classes.filter(c => String(c.grade_level_id) === String(g.id));
    if (!list.length) return '';
    const stage = adminState.stages.find(st => String(st.id) === String(g.stage_id));
    return `<fieldset class="class-group"><legend>${esc(stage?.name || '')} / ${esc(g.name)}</legend>
      ${list.map(c => `<label class="check-pill"><input type="checkbox" value="${c.id}" ${mine.has(c.id) ? 'checked' : ''}> ${esc(c.name)}</label>`).join('')}
    </fieldset>`;
  }).join('') || '<p class="muted">أضف الفصول أولاً.</p>';
}

async function renderAssignments() {
  const [subj, cls] = await Promise.all([
    _supabase.from('teacher_subjects').select('teacher_id, subject_id, profiles(full_name, email), subjects(name)'),
    _supabase.from('teacher_class_subjects').select('teacher_id, subject_id, class_id')
  ]);
  if (subj.error || cls.error) return adminTables.assignments.message(errorHint(subj.error || cls.error));
  _assignments = subj.data.map(a => ({
    ...a, classIds: cls.data.filter(c => c.teacher_id === a.teacher_id && c.subject_id === a.subject_id).map(c => c.class_id)
  }));
  renderAssignClasses();
  adminTables.assignments.setRows(_assignments);
}
window.__editAssign = (t, s) => {
  $('assign-teacher').value = t;
  $('assign-subject').value = s;
  renderAssignClasses();
  $('assign-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
};
window.__delAssign = async (t, s) => {
  const ok = await confirmDialog('فك الإسناد؟', 'سيتم فصل المدرس عن المادة وكل فصولها. الدرجات والحضور المسجل لا يتأثر.', 'نعم، افصل');
  if (!ok) return;
  const { error } = await _supabase.from('teacher_subjects').delete().eq('teacher_id', t).eq('subject_id', s);
  if (error) return showError('فشل فك الإسناد', error);
  toast('تم فك الإسناد', 'success');
  renderAssignments();
};

// -------- الطلاب --------
window.__delStudent = async (id) => { await delRow('students', id, 'الطالب'); };

function bindStudentForm() {
  const form = $('student-form');
  if (!form) return;
  const phones = { student_phone: Phone.attach($('student-phone')), guardian_phone: Phone.attach($('guardian-phone')) };
  StudentCard.bind($('students-list'), () => null);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const full_name = $('student-name').value.trim();
    const class_id = $('student-class').value;
    const national_id = $('student-nid').value.trim() || null;
    if (!full_name || !class_id) return toast('اكتب الاسم واختر الفصل', 'warning');
    if (!phones.student_phone.isValid()) return toast('جوال الطالب غير صحيح للدولة المختارة', 'warning');
    if (!phones.guardian_phone.isValid()) return toast('جوال ولي الأمر غير صحيح للدولة المختارة', 'warning');
    const { error } = await _supabase.from('students').insert({
      full_name, class_id, national_id, created_by: Access.profile.id,
      student_phone: phones.student_phone.value(), guardian_phone: phones.guardian_phone.value()
    });
    if (error) return showError('فشل إضافة الطالب', error);
    $('student-name').value = ''; $('student-nid').value = '';
    Object.values(phones).forEach(p => p.clear());
    toast('تمت إضافة الطالب', 'success');
    await loadAllAdminData();
  });
}

// -------- Grades View --------
function bindGradesView() {
  $('gv-load')?.addEventListener('click', loadGradesView);
}

async function loadGradesView() {
  const table = adminTables.grades;
  table.message(emptyState('spinner', 'جاري التحميل...'));
  try {
    table.setRows(await fetchAllRows(() => {
      let q = _supabase.from('grades')
        .select('id, class_id, score, absence_score, participation_score, total_score, term, exam, students(full_name), subjects(name), profiles(full_name, email)')
        .order('updated_at', { ascending: false }).order('id');
      if ($('gv-class').value) q = q.eq('class_id', $('gv-class').value);
      if ($('gv-subject').value) q = q.eq('subject_id', $('gv-subject').value);
      return q;
    }));
  } catch (e) { table.message(errorHint(e)); }
}

// ============================ EDIT ITEMS ============================
const editAdminItem = (options) => editItem({ ...options, onSaved: loadAllAdminData });

window.__editStage = async (id) => {
  const s = adminState.stages.find(x => String(x.id) === String(id));
  if (!s) return;
  await editAdminItem({
    table: 'stages', id, title: 'تعديل المرحلة',
    fields: [
      { key: 'name', label: 'اسم المرحلة', value: s.name },
      { key: 'sort_order', label: 'الترتيب', type: 'number', value: s.sort_order || 0 }
    ]
  });
};

window.__editGrade = async (id) => {
  const g = adminState.grades.find(x => String(x.id) === String(id));
  if (!g) return;
  await editAdminItem({
    table: 'grade_levels', id, title: 'تعديل الصف',
    fields: [
      { key: 'name', label: 'اسم الصف', value: g.name },
      { key: 'sort_order', label: 'الترتيب', type: 'number', value: g.sort_order || 0 }
    ]
  });
};

window.__editClass = async (id) => {
  const c = adminState.classes.find(x => String(x.id) === String(id));
  if (!c) return;
  await editAdminItem({
    table: 'classes', id, title: 'تعديل الفصل',
    fields: [{ key: 'name', label: 'اسم الفصل', value: c.name }]
  });
};

window.__editSubject = async (id) => {
  const s = adminState.subjects.find(x => String(x.id) === String(id));
  if (!s) return;
  await editAdminItem({
    table: 'subjects', id, title: 'تعديل المادة',
    fields: [
      { key: 'name', label: 'اسم المادة', value: s.name },
      { key: 'max_score', label: 'الدرجة القصوى للاختبار', type: 'number', value: s.max_score || 100 },
      { key: 'absence_max_score', label: 'الدرجة القصوى للغياب', type: 'number', value: s.absence_max_score ?? 5, min: 0 },
      { key: 'participation_max_score', label: 'الدرجة القصوى للمشاركة', type: 'number', value: s.participation_max_score, min: 0 },
      ...(can('final') ? [{ key: 'final_max_score', label: 'الدرجة القصوى للاختبار النهائي', type: 'number', value: s.final_max_score, min: 1 }] : [])
    ]
  });
};

window.__editStudent = async (id) => {
  const s = adminState.students.find(x => String(x.id) === String(id));
  if (!s) return;
  const classesOptions = adminState.classes.map(c => ({ value: c.id, label: `${classPath(c)} (#${c.id})` }));
  await editAdminItem({
    table: 'students', id, title: 'تعديل الطالب',
    fields: [
      { key: 'full_name', label: 'الاسم', value: s.full_name },
      { key: 'class_id', label: 'الفصل', type: 'select', value: s.class_id, options: classesOptions },
      { key: 'national_id', label: 'رقم الهوية', value: s.national_id || '' },
      { key: 'student_phone', label: 'جوال الطالب', type: 'tel', value: s.student_phone },
      { key: 'guardian_phone', label: 'جوال ولي الأمر', type: 'tel', value: s.guardian_phone }
    ]
  });
};

window.__transferStudent = async (id) => {
  const s = adminState.students.find(x => String(x.id) === String(id));
  const others = adminState.classes.filter(c => c.id !== s.class_id);
  if (!others.length) return toast('لا يوجد فصل آخر للنقل إليه', 'warning');
  const current = adminState.classes.find(c => c.id === s.class_id);
  const r = await Swal2.fire({
    title: `نقل ${s.full_name}`,
    html: `<p class="muted" style="margin-top:0;">من: ${esc(current ? classPath(current) : '')}</p>
      <p class="hint">تنتقل معه درجاته وسجل حضوره، ويظهر في تقارير الفصل الجديد، وتُحفظ حركة النقل في ملفه.</p>
      <div class="form-group"><label for="transfer-class">الفصل الجديد</label><select id="transfer-class" class="form-control"></select></div>`,
    didOpen: () => fillSelect($('transfer-class'), others.map(c => ({ id: c.id, name: classPath(c) })), { placeholder: 'اختر الفصل الجديد' }),
    preConfirm: () => $('transfer-class').value || (Swal2.showValidationMessage('اختر الفصل الجديد'), false),
    showCancelButton: true, confirmButtonText: `${icon('right-left')} نقل`, cancelButtonText: 'إلغاء',
    confirmButtonColor: BRAND, customClass: { popup: 'swal-rtl' }
  });
  if (!r.isConfirmed) return;
  const { error } = await _supabase.from('students').update({ class_id: r.value }).eq('id', id);
  if (error) return showError('فشل النقل', error);
  toast('تم نقل الطالب', 'success');
  await loadAllAdminData();
};
