// certificates.js — عرض وطباعة الشهادات (صلاحية الشهادات)
// درجة المادة = الاختبار + الغياب + المشاركة، والمجموع محفوظ في grades.total_score

const CERT_SELECT = `
  id, student_id, score, absence_score, participation_score, total_score, term, exam,
  students(id, full_name, guardian_phone, classes(name, grade_levels(name, stages(name)))),
  subjects(name, max_score, absence_max_score, participation_max_score, final_max_score)`;

const CERT_PARTS = [
  { key: 'score',               max: 'max_score',               label: 'درجة الاختبار' },
  { key: 'absence_score',       max: 'absence_max_score',       label: 'درجة الغياب' },
  { key: 'participation_score', max: 'participation_max_score', label: 'درجة المشاركة' }
];

/** أجزاء درجة الاختبار: النهائي درجة واحدة بدون غياب ومشاركة */
const examParts = (exam) => (exam === 'final' ? [{ key: 'score', max: 'final_max_score', label: 'درجة الاختبار النهائي' }] : CERT_PARTS);

/** النهائي لا يظهر إلا لو المطوّر فتحه */
const visibleExams = (query) => (can('final') ? query : query.neq('exam', 'final'));

const byStudentName = (a, b) => (a.students?.full_name || '').localeCompare(b.students?.full_name || '', 'ar');
const certFileName = (rows) => rows.length === 1 ? `شهادة ${rows[0].students?.full_name || ''}` : `شهادات ${rows[0].students?.classes?.name || ''}`;

let _currentCerts = [];
let _certTable;

async function initCertificatesPage() {
  if (!await openPage()) return;
  _certTable = createCertificatesTable();

  const list = async (query) => { const { data, error } = await query; if (error) throw error; return data; };
  const [stages, subjects, terms] = await Promise.all([
    list(_supabase.from('stages').select('id, name').order('sort_order')),
    list(_supabase.from('subjects').select('id, name').order('name')),
    fetchTerms()
  ]);
  fillSelect($('f-stage'), stages, { placeholder: 'الكل' });
  fillSelect($('f-subject'), subjects, { placeholder: 'الكل' });
  fillTermSelect($('f-term'), terms, 'الكل');
  fillExamSelect($('f-exam'), 'الترم كاملاً');

  $('f-stage').onchange = async () => {
    const id = $('f-stage').value;
    fillSelect($('f-class'), [], { placeholder: 'الكل' });
    fillSelect($('f-grade'), id ? await list(_supabase.from('grade_levels').select('id, name').eq('stage_id', id).order('sort_order')) : [], { placeholder: 'الكل' });
  };
  $('f-grade').onchange = async () => {
    const id = $('f-grade').value;
    fillSelect($('f-class'), id ? await list(_supabase.from('classes').select('id, name').eq('grade_level_id', id).order('name')) : [], { placeholder: 'الكل' });
  };
  $('f-load').onclick = loadCertificates;
  $('f-print-all').onclick = printAllCerts;
  $('f-print-full').onclick = printClassFullReports;
  $('f-whatsapp').hidden = !can('whatsapp') || !isStaff(Access.profile);
  $('f-whatsapp').onclick = () => new CertificateSender().open(_certTable.filtered());
  await loadCertificates();
}

function createCertificatesTable() {
  const of = {
    cls: g => g.students?.classes?.name, grade: g => g.students?.classes?.grade_levels?.name,
    stage: g => g.students?.classes?.grade_levels?.stages?.name
  };
  return new DataTable('cert-list', {
    name: 'cert', title: 'نتائج الطلاب', search: 'بحث بالاسم أو المادة', empty: ['graduation-cap', 'لا نتائج'],
    columns: [
      { label: 'الطالب', value: g => g.students?.full_name, html: g => `<b>${esc(g.students?.full_name || '')}</b>` },
      { label: 'الفصل', value: g => [of.stage(g), of.grade(g), of.cls(g)].filter(Boolean).join(' / '),
        html: g => classCell([of.stage(g), of.grade(g), of.cls(g)].filter(Boolean).join(' / ')) },
      { label: 'المادة', value: g => g.subjects?.name }, { label: 'الترم والفترة', value: g => [termLabel(g.term), examLabel(g.exam)].join(' — '),
        html: g => `${esc(termLabel(g.term))}<small class="muted row-sub">${examLabel(g.exam)}</small>` },
      { label: 'الاختبار', value: g => g.score, num: true }, { label: 'الغياب', value: g => g.absence_score, num: true },
      { label: 'المشاركة', value: g => g.participation_score, num: true },
      { label: 'المجموع', value: g => g.total_score, html: g => `<b>${g.total_score ?? '—'}</b>`, num: true }
    ],
    actions: g => `
      <button type="button" class="btn btn-sm" onclick="window.__printOne('${g.id}')">${icon('file-lines')} المادة</button>
      <button type="button" class="btn btn-sm btn-secondary" onclick="window.printStudentFullReport('${g.student_id}')">${icon('clipboard-list')} تقرير كامل</button>`
  });
}

async function loadCertificates() {
  _certTable.message(emptyState('spinner', 'جاري التحميل...'));
  try {
    _currentCerts = await fetchAllRows(() => {
      let q = visibleExams(_supabase.from('grades').select(CERT_SELECT)).order('id');
      if ($('f-class').value) q = q.eq('class_id', $('f-class').value);
      if ($('f-subject').value) q = q.eq('subject_id', $('f-subject').value);
      if ($('f-term').value) q = q.eq('term', $('f-term').value);
      if ($('f-exam').value) q = q.eq('exam', $('f-exam').value);
      return q;
    });
    _certTable.setRows([..._currentCerts].sort(byStudentName));
  } catch (e) { _certTable.message(errorHint(e)); }
}

// ============================ CERTIFICATE HTML ============================
function achievementMessage(total, max, pct, subjectName) {
  const scope = subjectName ? ` في مادة ${esc(subjectName)}` : '';
  if (pct < 60) return `الأداء ضعيف${scope || ' في المستوى التحصيلي'} — يحتاج الطالب لمزيد من الجهد.`;
  const level = pct >= 90 ? 'ممتاز' : pct >= 75 ? 'جيد جداً' : 'جيد';
  return `${level} — حقق الطالب ${subjectName ? '' : 'مجموعاً كلياً '}<strong>${total}/${max}</strong> بنسبة <strong>${pct}%</strong>${scope}.`;
}

/** كل شهادات طالب: شهادة لكل ترم */
function studentCertificates(grades) {
  const order = Object.keys(termNames);
  return [...new Set(grades.map(g => g.term))].sort((a, b) => order.indexOf(a) - order.indexOf(b))
    .map(term => certHtml(grades.filter(g => g.term === term))).join('');
}

/**
 * شهادة طالب واحد في ترم واحد. grades = صف واحد (مادة) أو كل مواده.
 * اختبار واحد = تفصيل الاختبار والغياب والمشاركة. أكثر من اختبار = عمود لمجموع كل اختبار.
 */
function certHtml(grades) {
  const student = grades[0].students || {};
  const className = student.classes?.name || '';
  const grade = student.classes?.grade_levels?.name || '';
  const stage = student.classes?.grade_levels?.stages?.name || '';

  const num = (v) => (v === null || v === undefined ? null : Number(v));
  const round = (v) => Math.round(v * 100) / 100;
  const sum = (list) => round(list.reduce((t, v) => t + (v || 0), 0));
  const cellsOf = (g, exam) => examParts(exam).map(p => ({ value: num(g?.[p.key]), max: Number(g?.subjects?.[p.max] ?? 0) }));

  const exams = Object.keys(EXAMS).filter(e => grades.some(g => g.exam === e));
  const isSummary = exams.length > 1;
  const labels = isSummary ? exams.map(examLabel) : examParts(exams[0]).map(p => p.label);
  const subjects = [...new Set(grades.map(g => g.subjects?.name || ''))];
  /** سطر لكل مادة. counted = النهاية العظمى لما رُصد فعلاً، فلا تتأثر النسبة بدرجة لم تُرصد */
  const lines = subjects.map(name => {
    const mine = grades.filter(g => (g.subjects?.name || '') === name);
    const cells = !isSummary ? cellsOf(mine[0], exams[0]) : exams.map(exam => {
      const row = mine.find(g => g.exam === exam);
      const parts = cellsOf(row || { subjects: mine[0].subjects }, exam);
      const done = parts.filter(c => c.value !== null);
      return { value: done.length ? sum(done.map(c => c.value)) : null, max: sum(parts.map(c => c.max)), counted: sum(done.map(c => c.max)) };
    });
    return { name, cells: cells.map(c => ({ counted: c.value === null ? 0 : c.max, ...c })) };
  });
  const isMultiSubject = lines.length > 1;
  const totalOf = (line) => sum(line.cells.map(c => c.value));
  const showTotal = labels.length > 1;

  // النهاية العظمى: صف واحد لو متساوية لكل المواد، وإلا بجانب كل درجة
  const sameMax = lines.every(l => l.cells.every((c, i) => c.max === lines[0].cells[i].max));
  const allMax = (line) => sum(line.cells.map(c => c.max));
  const cell = (value, max) => value === null ? '—' : `${value}${sameMax ? '' : `<small> / ${max}</small>`}`;

  const gradeRows = lines.map((l, i) => `<tr>
      <td>${i + 1}</td>
      <td>${esc(l.name)}</td>
      ${l.cells.map(c => `<td>${cell(c.value, c.max)}</td>`).join('')}
      ${showTotal ? `<td class="cert-col-total">${cell(totalOf(l), allMax(l))}</td>` : ''}
    </tr>`).join('');

  const total = sum(lines.map(totalOf));
  const totalRow = isMultiSubject ? `<tr class="cert-total-row">
      <td colspan="2">المجموع الكلي</td>
      ${labels.map((_, i) => `<td>${sum(lines.map(l => l.cells[i].value))}</td>`).join('')}
      ${showTotal ? `<td>${total}</td>` : ''}
    </tr>` : '';

  // النسبة من الدرجات المرصودة فعلاً، فلا تتأثر شهادة قديمة ليس لها درجة مشاركة
  const countedMax = sum(lines.flatMap(l => l.cells.map(c => c.counted)));
  const pct = countedMax ? Math.round(total / countedMax * 1000) / 10 : 0;
  const achievementMsg = achievementMessage(total, countedMax, pct, isMultiSubject ? '' : grades[0].subjects?.name || '');
  const disciplineMsg = 'نثمّن التزامك بالحضور والمواظبة، ونشجعك على الاستمرار في هذا السلوك المتميز.';

  const today = new Date();
  const refNumber = `GES-${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;

  return `
    <div class="certificate-card">

      <!-- الهيدر: صورتين الخلفية + الشعارات فوقهم -->
      <div class="cert-header">
        <!-- الذهبي في الخلف -->
        <img class="bg-gold" src="Images/Image_Header_Certificate.png" alt="">
        <!-- التركواز فوق شمال -->
        <!--<img class="bg-turq" src="Images/cert-bottom-bg.png" alt="">-->
        <!-- الشعارات -->
        <div class="cert-logos">
          ${Brand.image('ministry')}
          <img src="${esc(Brand.logo)}" alt="شعار المدرسة">
          ${Brand.image('accreditation')}
        </div>
      </div>

      <!-- شريط العنوان التركواز -->
      <div class="cert-title-bar">
        <span class="title-line-left"></span>
        <h2>إشعار مستوى</h2>
        <span class="title-line-right"></span>
      </div>

      <!-- باقي المحتوى -->
      <div class="cert-body">
        <p class="cert-intro">
          حرصاً منا على إطلاع أولياء الأمور على المستوى الدراسي لأبنائهم الطلاب،
          نضع بين أيديكم هذا الإشعار بنتيجة تحصيل الطالب الدراسي خلال الفترة السابقة،
          حيث تم الاختبار منذ أسابيع وقبل نهاية الفترة. نأمل من أولياء الأمور الكرام
          متابعة أبنائهم الطلاب والاطلاع على مستوى أبنائهم الدراسي والاهتمام به،
          لتحقيق الأهداف المرجوة وتحقيق التقدم المنشود. نسأل الله العلي القدير
          أن يجعل أبناءنا من المتفوقين الناجحين.
        </p>

        <table class="cert-info-table">
          <tbody>
            <tr>
              <th>المدرسة</th>
              <td colspan="3">${esc(Brand.certificateName)}</td>
            </tr>
            <tr>
              <th>اسم الطالب</th>
              <td colspan="3"><strong>${esc(student.full_name || '')}</strong></td>
            </tr>
            <tr>
              <th>الصف الدراسي</th>
              <td colspan="3">${esc(grade || '-')} ${stage ? ' - ' + esc(stage) : ''}</td>
            </tr>
            <tr>
              <th>الفصل</th>
              <td>${esc(className || '-')}</td>
              <th class="th-split">الفترة</th>
              <td>${esc(termLabel(grades[0].term))}${isSummary ? '' : ` — ${examLabel(exams[0])}`}</td>
            </tr>
          </tbody>
        </table>

        <table class="cert-grades-table">
          <thead>
            <tr>
              <th ${sameMax ? 'rowspan="2"' : ''} style="width:35px;">م</th>
              <th ${sameMax ? 'rowspan="2"' : ''}>المواد الدراسية</th>
              ${labels.map(l => `<th>${l}</th>`).join('')}
              ${showTotal ? '<th>المجموع</th>' : ''}
            </tr>
            ${sameMax ? `<tr class="cert-max-row">
              ${lines[0].cells.map(c => `<th>${c.max}</th>`).join('')}
              ${showTotal ? `<th>${allMax(lines[0])}</th>` : ''}
            </tr>` : ''}
          </thead>
          <tbody>
            ${gradeRows}
            ${totalRow}
          </tbody>
        </table>

        <div class="cert-section">
          <h4>رسالة التحصيل الدراسي</h4>
          <p>${achievementMsg}</p>
        </div>

        <div class="cert-section">
          <h4>رسالة الانضباط المدرسي (السلوك والمواظبة)</h4>
          <p>${disciplineMsg}</p>
        </div>

        <p class="cert-alert">
          كل الشكر والتقدير لأسرته لغرسها قيمة الانضباط المدرسي، والشكر موصول للابن البار لمحافظته على الانضباط.
        </p>

        <div class="cert-footer-block">
          <div class="cert-note">
            <div class="cert-note-title">${icon('thumbtack')} تنويه</div>
            <div class="cert-note-body">
              هذا الإشعار لتحديد مستوى الابن خلال الفترة الماضية.
              <div style="margin-top:2px;"><strong>التاريخ:</strong> ${fmtBoth(today)}</div>
              <div><strong>المرجع:</strong> ${refNumber}</div>
            </div>
          </div>

          <div class="cert-stamp-box">
            ${Brand.image('stamp', 'class="stamp-img"')}
          </div>

          <div class="cert-signature">
            <div class="signature-label">مدير المدرسة</div>
            <div class="signature-name">${esc(Brand.principalName)}</div>
            ${Brand.image('signature', 'class="signature-img"')}
          </div>
        </div>
      </div>

    </div>
  `;
}

// ============================ الطباعة ============================
window.__printOne = (id) => {
  const g = _currentCerts.find(x => String(x.id) === String(id));
  if (g) safePrint(certHtml([g]), { title: certFileName([g]) });
};

function printAllCerts() {
  if (!_currentCerts.length) return toast('لا بيانات للطباعة', 'warning');
  safePrint([..._currentCerts].sort(byStudentName).map(g => certHtml([g])).join(''), { title: certFileName(_currentCerts) });
}

/** كل المواد في شهادة واحدة لكل طالب في الترم — ويراعي الترم والفترة في التصفية */
async function printFullReports(column, value, emptyMsg) {
  loadingDialog('جاري تجهيز التقارير...');
  try {
    const rows = await fetchAllRows(() => {
      let q = visibleExams(_supabase.from('grades').select(CERT_SELECT)).eq(column, value).order('id');
      if ($('f-term').value) q = q.eq('term', $('f-term').value);
      return $('f-exam').value ? q.eq('exam', $('f-exam').value) : q;
    });
    await closeDialog();
    if (!rows.length) return toast(emptyMsg, 'warning');
    const byStudent = Map.groupBy ? Map.groupBy(rows, g => g.student_id)
      : rows.reduce((m, g) => m.set(g.student_id, [...(m.get(g.student_id) || []), g]), new Map());
    const students = [...byStudent.values()].sort((a, b) => byStudentName(a[0], b[0]));
    await safePrint(students.map(studentCertificates).join(''), { title: certFileName(students.map(s => s[0])) });
  } catch (e) { await closeDialog(); showError('تعذّر تجهيز التقرير', e); }
}
window.printStudentFullReport = (studentId) => printFullReports('student_id', studentId, 'لا توجد درجات لهذا الطالب');

function printClassFullReports() {
  if (!$('f-class').value) return toast('اختر الفصل أولاً', 'warning');
  return printFullReports('class_id', $('f-class').value, 'لا توجد درجات مسجلة لهذا الفصل');
}
