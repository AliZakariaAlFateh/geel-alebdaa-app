// admin.js — لوحة التحكم: الهيكل الدراسي، المواد، المدرسون، الطلاب، الدرجات، الترمات
// ============================ ADMIN PAGE ============================
const adminState = { stages: [], grades: [], classes: [], subjects: [], teachers: [], students: [] };

const adminPanels = {};   // لوحات مستقلة: الإعدادات وسجل الأخطاء

async function initAdminPage() {
  const profile = await requireRole(['admin','employee']);
  if (!profile) return;
  setupShell(profile);

  window._isAdmin = profile.role === 'admin';
  adminPanels.settings = new SettingsPanel(profile);
  if (window._isAdmin) adminPanels.logs = new ErrorLogPanel();
  else document.querySelector('[data-tab="logs"]').remove();

  $('students-search')?.addEventListener('input', renderStudentsList);
  bindTermsAdmin();

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  switchTab('classes');
  await loadAllAdminData();
  bindAdminForms();
  bindTeacherCreation();
  bindTeacherAssignments();
  bindStudentForm();
  bindGradesView();
  bindExcelImports();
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
async function loadTermsAdmin() {
  const root = $('terms-list');
  if (!root) return;
  const { data, error } = await _supabase.from('academic_terms').select('*').order('start_date');
  if (error) {
    root.innerHTML = errorHint(error);
    return;
  }
  _adminTerms = data || [];
  if (!_adminTerms.length) { root.innerHTML = emptyState('calendar-days', 'لا ترمات بعد'); return; }
  root.innerHTML = `
    <table class="data-table">
      <thead><tr><th>الكود</th><th>الاسم</th><th>البداية</th><th>النهاية</th><th class="num">الأسابيع</th><th class="num">حصص/يوم</th><th>إجراء</th></tr></thead>
      <tbody>${_adminTerms.map(t => `
        <tr>
          <td><span class="badge badge-primary">${esc(t.code)}</span></td>
          <td>${esc(t.name)}</td>
          <td>${esc(t.start_date)}</td>
          <td>${esc(t.end_date)}</td>
          <td class="num">${termWeeks(t).length}</td>
          <td class="num">${t.periods_per_day}</td>
          <td style="white-space:nowrap;">
            <button class="btn btn-sm btn-warning" onclick="window.__editTerm('${t.id}')">تعديل</button>
            <button class="btn btn-sm btn-danger" onclick="window.__delTerm('${t.id}')">حذف</button>
          </td>
        </tr>`).join('')}
      </tbody>
    </table>`;
}

function bindTermsAdmin() {
  const form = $('term-form');
  if (!form) return;
  // عدد الأسابيع ↔ تاريخ النهاية: تعديل أحدهما يحسب الآخر
  const syncEnd = () => {
    const weeks = parseInt($('term-weeks').value);
    if ($('term-start').value && weeks > 0) $('term-end').value = termEndFromWeeks($('term-start').value, weeks);
  };
  $('term-weeks').addEventListener('input', syncEnd);
  $('term-start').addEventListener('change', syncEnd);
  $('term-end').addEventListener('change', () => {
    $('term-weeks').value = termWeeks({ start_date: $('term-start').value, end_date: $('term-end').value }).length || '';
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const row = {
      code: $('term-code').value,
      name: $('term-name').value.trim(),
      start_date: $('term-start').value,
      end_date: $('term-end').value,
      periods_per_day: parseInt($('term-periods').value) || 7
    };
    if (!row.name || !row.start_date || !row.end_date) return toast('أكمل بيانات الترم', 'warning');
    if (row.end_date < row.start_date) return toast('تاريخ النهاية قبل البداية!', 'warning');
    const { error } = await _supabase.from('academic_terms').upsert(row, { onConflict: 'code' });
    if (error) return toast(error.message, 'error');
    toast('تم حفظ الترم', 'success');
    form.reset(); $('term-periods').value = 7;
    loadTermsAdmin();
  });
}
window.__editTerm = (id) => {
  const t = _adminTerms.find(x => String(x.id) === String(id));
  if (!t) return;
  $('term-code').value = t.code;
  $('term-name').value = t.name;
  $('term-start').value = t.start_date;
  $('term-end').value = t.end_date;
  $('term-weeks').value = termWeeks(t).length;
  $('term-periods').value = t.periods_per_day;
  $('term-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
  toast('عدّل البيانات ثم اضغط حفظ', 'info', 2000);
};
window.__delTerm = async (id) => {
  const ok = await confirmDialog('حذف الترم؟', 'سجلات الحضور لن تُحذف، لكن الترم لن يظهر في صفحة الحضور.');
  if (!ok) return;
  const { error } = await _supabase.from('academic_terms').delete().eq('id', id);
  if (error) return toast(error.message, 'error');
  toast('تم الحذف', 'success');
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
  adminState.teachers = (profiles.data || []).filter(p => p.role === 'teacher' || p.role === 'employee');
  adminState.students = students;

  renderStagesTree();
  renderSubjectsList();
  renderTeachersList();
  renderStudentsList();
  fillAdminSelects();
  renderAdminStats();
  await renderAssignments();
}

function fillAdminSelects() {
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
    adminState.teachers.map(t => ({ id: t.id, name: t.full_name || t.email })),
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
    const { error } = await _supabase.from('subjects').insert({ name, max_score, absence_max_score, participation_max_score });
    if (error) return toast(error.message, 'error');
    $('subject-name').value = '';
    $('subject-max').value = 100;
    $('subject-absence-max').value = 5;
    $('subject-participation-max').value = 5;
    toast('تمت إضافة المادة', 'success');
    await loadAllAdminData();
  });
}

// -------- Subjects List --------
function renderSubjectsList() {
  const root = $('subjects-list');
  if (!root) return;
  if (!adminState.subjects.length) { root.innerHTML = '<p class="muted">لا مواد بعد.</p>'; return; }
  root.innerHTML = adminState.subjects.map(s => `
    <div class="row-item">
      <span>${esc(s.name)} <small class="muted">(اختبار: ${s.max_score} / غياب: ${s.absence_max_score ?? 0} / مشاركة: ${s.participation_max_score}) #${s.id}</small></span>
      <div style="display:flex; gap:4px;">
        <button class="btn btn-sm btn-warning" onclick="window.__editSubject('${s.id}')">تعديل</button>
        <button class="btn btn-sm btn-danger" onclick="window.__delSubject('${s.id}')">حذف</button>
      </div>
    </div>
  `).join('');
}
window.__delSubject = async (id) => { await delRow('subjects', id, 'المادة'); };

// -------- Teachers List --------
function renderTeachersList() {
  const root = $('teachers-list');
  if (!root) return;
  if (!adminState.teachers.length) { root.innerHTML = '<p class="muted">لا مدرسين بعد.</p>'; return; }
  root.innerHTML = adminState.teachers.map(t => `
    <div class="row-item">
      <span>${esc(t.full_name)} <small class="muted">${esc(t.email || '')} — ${esc(t.role)}</small></span>
      <div style="display:flex; gap:4px;">
        <button class="btn btn-sm btn-warning" onclick="window.__editTeacher('${t.id}')">تعديل</button>
        <button class="btn btn-sm btn-danger" onclick="window.__delTeacher('${t.id}')">حذف</button>
      </div>
    </div>
  `).join('');
}
window.__delTeacher = async (id) => {
  const ok = await confirmDialog('حذف المدرس؟', 'سيتم حذفه من النظام (لن يُحذف من Auth). متأكد؟', 'نعم، احذف');
  if (!ok) return;
  loadingDialog('جاري الحذف...', '');
  const { error } = await _supabase.from('profiles').delete().eq('id', id);
  await closeDialog();
  if (error) return showError('فشل الحذف', error);
  toast('تم الحذف', 'success');
  await loadAllAdminData();
};

/** ينشئ حساباً ثم يحدد دوره. كل حساب يبدأ "مدرس" والإدارة وحدها ترفع الدور. */
async function createAccount({ full_name, email, password, role }) {
  const { data, error } = await _signupClient.auth.signUp({ email, password, options: { data: { full_name } } });
  if (error) throw error;
  if (!data.user) throw new Error('فشل إنشاء الحساب');
  if (role !== 'teacher') {
    const { error: roleErr } = await _supabase.from('profiles').update({ role }).eq('id', data.user.id).select('id').single();
    if (roleErr) throw new Error(`تم إنشاء الحساب كمدرس، وتعذّر تغيير الدور: ${roleErr.message}`);
  }
}

function bindTeacherCreation() {
  const form = $('teacher-form');
  if (!form) return;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const full_name = $('teacher-name').value.trim();
    const email = $('teacher-email').value.trim();
    const password = $('teacher-password').value || 'ChangeMe@123';
    const role = $('teacher-role').value || 'teacher';
    if (!full_name || !email) return toast('اكتب الاسم والإيميل', 'warning');

    loadingDialog('جاري إنشاء الحساب...', 'قد يأخذ ثانية');
    try {
      await createAccount({ full_name, email, password, role });
      await closeDialog();
    } catch (err) {
      await closeDialog();
      return showError('فشل الإنشاء', err);
    }

    Swal2.fire({
      icon: 'success',
      title: 'تم إنشاء الحساب',
      html: `<div style="text-align:right;">
        <p><b>الاسم:</b> ${esc(full_name)}</p>
        <p><b>الإيميل:</b> ${esc(email)}</p>
        <p><b>كلمة المرور:</b> <code>${esc(password)}</code></p>
      </div>`,
      confirmButtonText: 'تم',
      customClass: { popup: 'swal-rtl' }
    });
    form.reset();
    $('teacher-password').value = '';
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
  const root = $('assign-list');
  const [subj, cls] = await Promise.all([
    _supabase.from('teacher_subjects').select('teacher_id, subject_id, profiles(full_name, email), subjects(name)'),
    _supabase.from('teacher_class_subjects').select('teacher_id, subject_id, class_id')
  ]);
  if (subj.error || cls.error) { root.innerHTML = errorHint(subj.error || cls.error); return; }
  _assignments = subj.data.map(a => ({
    ...a, classIds: cls.data.filter(c => c.teacher_id === a.teacher_id && c.subject_id === a.subject_id).map(c => c.class_id)
  }));
  renderAssignClasses();
  if (!_assignments.length) { root.innerHTML = emptyState('link', 'لا إسنادات بعد'); return; }
  root.innerHTML = `
    <table class="data-table">
      <thead><tr><th>المدرس</th><th>المادة</th><th>الفصول</th><th>إجراء</th></tr></thead>
      <tbody>${_assignments.map(a => `
        <tr>
          <td>${esc(a.profiles?.full_name || a.profiles?.email || '')}</td>
          <td>${esc(a.subjects?.name || '')}</td>
          <td><div class="chips">${adminState.classes.filter(c => a.classIds.includes(c.id)).map(c => `<span class="chip">${esc(classPath(c))}</span>`).join('')
            || `<span class="badge badge-warning">${icon('triangle-exclamation')} لم تُحدد فصول — لا يرى المدرس أي طلاب</span>`}</div></td>
          <td style="white-space:nowrap;">
            <button class="btn btn-sm btn-warning" onclick="window.__editAssign('${a.teacher_id}','${a.subject_id}')">الفصول</button>
            <button class="btn btn-sm btn-danger" onclick="window.__delAssign('${a.teacher_id}','${a.subject_id}')">فك</button>
          </td>
        </tr>`).join('')}</tbody>
    </table>`;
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

// -------- Students List --------
function renderStudentsList() {
  const root = $('students-list');
  if (!root) return;
  if (!adminState.students.length) { root.innerHTML = emptyState('user-graduate', 'لا طلاب بعد'); return; }
  const classMap = Object.fromEntries(adminState.classes.map(c => [String(c.id), c]));
  const q = ($('students-search')?.value || '').trim();
  const list = q
    ? adminState.students.filter(s =>
        (s.full_name || '').includes(q) || (classMap[String(s.class_id)]?.name || '').includes(q) || String(s.national_id || '').includes(q) ||
        (s.student_phone || '').includes(q) || (s.guardian_phone || '').includes(q))
    : adminState.students;
  if (!list.length) { root.innerHTML = emptyState('magnifying-glass', 'لا نتائج مطابقة للبحث'); return; }
  root.innerHTML = `
    <table class="data-table">
      <thead><tr><th>#</th><th>الاسم</th><th>الفصل</th><th>جوال الطالب</th><th>جوال ولي الأمر</th><th>إجراء</th></tr></thead>
      <tbody>
        ${list.map(s => `
          <tr>
            <td>${s.id}</td>
            <td>${StudentCard.link(s.id, s.full_name)}</td>
            <td>${esc(classMap[String(s.class_id)]?.name || '')} <small class="muted">#${s.class_id}</small></td>
            <td>${Phone.html(s.student_phone)}</td>
            <td>${Phone.html(s.guardian_phone)}</td>
            <td style="white-space:nowrap;">
              <button class="btn btn-sm btn-secondary" onclick="window.__transferStudent('${s.id}')">${icon('right-left')} نقل</button>
              <button class="btn btn-sm btn-warning" onclick="window.__editStudent('${s.id}')">تعديل</button>
              <button class="btn btn-sm btn-danger" onclick="window.__delStudent('${s.id}')">حذف</button>
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}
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
    const prof = await getCurrentProfile();
    const { error } = await _supabase.from('students').insert({
      full_name, class_id, national_id, created_by: prof?.id,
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
  const tbody = $('gv-tbody');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="9">جاري التحميل...</td></tr>';

  let q = _supabase.from('grades').select(`
    id, score, absence_score, participation_score, total_score, term, updated_at,
    students(full_name, class_id),
    subjects(name),
    classes(name),
    profiles(full_name, email)
  `).order('updated_at', { ascending: false }).limit(500);

  const cls = $('gv-class').value;
  const sub = $('gv-subject').value;
  if (cls) q = q.eq('class_id', cls);
  if (sub) q = q.eq('subject_id', sub);

  const { data, error } = await q;
  if (error) { tbody.innerHTML = `<tr><td colspan="9">خطأ: ${esc(error.message)}</td></tr>`; return; }
  if (!data.length) { tbody.innerHTML = '<tr><td colspan="9">لا بيانات</td></tr>'; return; }

  tbody.innerHTML = data.map(g => `
    <tr>
      <td>${esc(g.students?.full_name || '')}</td>
      <td>${esc(g.classes?.name || '')}</td>
      <td>${esc(g.subjects?.name || '')}</td>
      <td>${esc(termLabel(g.term))}</td>
      <td class="num">${g.score ?? ''}</td>
      <td class="num">${g.absence_score ?? ''}</td>
      <td class="num">${g.participation_score ?? ''}</td>
      <td class="num"><b>${g.total_score ?? ''}</b></td>
      <td>${esc(g.profiles?.full_name || g.profiles?.email || '')}</td>
    </tr>
  `).join('');
}

// ============================ EDIT ITEMS ============================
async function editItem({ table, id, title, fields }) {
  const html = fields.map((f, i) => `
    <div class="form-group">
      <label for="swal-f-${i}">${f.label}</label>
      ${f.type === 'select'
        ? `<select id="swal-f-${i}" class="form-control">
            ${f.options.map(o => `<option value="${o.value}" ${String(f.value) === String(o.value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
          </select>`
        : `<input id="swal-f-${i}" class="form-control" type="${f.type || 'text'}" placeholder=" "
            value="${esc(f.value ?? '')}" ${f.type === 'tel' ? 'dir="ltr"' : ''} min="${f.min ?? ''}" max="${f.max ?? ''}">`}
    </div>
  `).join('');

  const phones = {};
  const r = await Swal2.fire({
    title,
    html,
    didOpen: () => fields.forEach((f, i) => { if (f.type === 'tel') phones[f.key] = Phone.attach($(`swal-f-${i}`)); }),
    showCancelButton: true,
    confirmButtonText: `${icon('floppy-disk')} حفظ`,
    cancelButtonText: 'إلغاء',
    confirmButtonColor: BRAND,
    cancelButtonColor: '#64748b',
    customClass: { popup: 'swal-rtl' },
    preConfirm: () => {
      const values = {};
      for (const [i, f] of fields.entries()) {
        if (phones[f.key] && !phones[f.key].isValid()) {
          Swal2.showValidationMessage(`${f.label}: الرقم غير صحيح للدولة المختارة`);
          return false;
        }
        values[f.key] = phones[f.key] ? phones[f.key].value() : $(`swal-f-${i}`).value.trim();
      }
      return values;
    }
  });

  if (!r.isConfirmed) return;

  loadingDialog('جاري الحفظ...', '');
  const { error } = await _supabase.from(table).update(r.value).eq('id', id);
  await closeDialog();

  if (error) {
    Swal2.fire({ icon: 'error', title: 'فشل', text: error.message, customClass: { popup: 'swal-rtl' } });
    return;
  }
  toast('تم التعديل', 'success');
  await loadAllAdminData();
}

window.__editStage = async (id) => {
  const s = adminState.stages.find(x => String(x.id) === String(id));
  if (!s) return;
  await editItem({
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
  await editItem({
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
  await editItem({
    table: 'classes', id, title: 'تعديل الفصل',
    fields: [{ key: 'name', label: 'اسم الفصل', value: c.name }]
  });
};

window.__editSubject = async (id) => {
  const s = adminState.subjects.find(x => String(x.id) === String(id));
  if (!s) return;
  await editItem({
    table: 'subjects', id, title: 'تعديل المادة',
    fields: [
      { key: 'name', label: 'اسم المادة', value: s.name },
      { key: 'max_score', label: 'الدرجة القصوى للاختبار', type: 'number', value: s.max_score || 100 },
      { key: 'absence_max_score', label: 'الدرجة القصوى للغياب', type: 'number', value: s.absence_max_score ?? 5, min: 0 },
      { key: 'participation_max_score', label: 'الدرجة القصوى للمشاركة', type: 'number', value: s.participation_max_score, min: 0 }
    ]
  });
};

window.__editTeacher = async (id) => {
  const t = adminState.teachers.find(x => String(x.id) === String(id));
  if (!t) return;
  await editItem({
    table: 'profiles', id, title: 'تعديل المدرس',
    fields: [
      { key: 'full_name', label: 'الاسم', value: t.full_name },
      { key: 'role', label: 'الدور', type: 'select', value: t.role,
        options: [
          { value: 'teacher', label: 'مدرس' },
          { value: 'employee', label: 'موظف' },
          { value: 'admin', label: 'مدير' }
        ]}
    ]
  });
};

window.__editStudent = async (id) => {
  const s = adminState.students.find(x => String(x.id) === String(id));
  if (!s) return;
  const classesOptions = adminState.classes.map(c => ({ value: c.id, label: `${classPath(c)} (#${c.id})` }));
  await editItem({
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
