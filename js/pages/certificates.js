// certificates.js — عرض وطباعة الشهادات (صلاحية الشهادات)
// درجة المادة = الاختبار + الغياب + المشاركة، والمجموع محفوظ في grades.total_score

const CERT_SELECT = `
  id, student_id, score, absence_score, participation_score, total_score, term,
  students(id, full_name, guardian_phone, classes(name, grade_levels(name, stages(name)))),
  subjects(name, max_score, absence_max_score, participation_max_score)`;

const CERT_PARTS = [
  { key: 'score',               max: 'max_score',               label: 'درجة الاختبار' },
  { key: 'absence_score',       max: 'absence_max_score',       label: 'درجة الغياب' },
  { key: 'participation_score', max: 'participation_max_score', label: 'درجة المشاركة' }
];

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
      { label: 'المرحلة', value: of.stage }, { label: 'الصف', value: of.grade }, { label: 'الفصل', value: of.cls },
      { label: 'المادة', value: g => g.subjects?.name }, { label: 'الترم', value: g => termLabel(g.term) },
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
      let q = _supabase.from('grades').select(CERT_SELECT).order('id');
      if ($('f-class').value) q = q.eq('class_id', $('f-class').value);
      if ($('f-subject').value) q = q.eq('subject_id', $('f-subject').value);
      if ($('f-term').value) q = q.eq('term', $('f-term').value);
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

/** شهادة طالب واحد. grades = صف واحد (مادة) أو كل مواد الطالب. */
function certHtml(grades) {
  const student = grades[0].students || {};
  const className = student.classes?.name || '';
  const grade = student.classes?.grade_levels?.name || '';
  const stage = student.classes?.grade_levels?.stages?.name || '';
  const isMultiSubject = grades.length > 1;

  const num = (v) => (v === null || v === undefined ? null : Number(v));
  const round = (v) => Math.round(v * 100) / 100;
  const sum = (list) => round(list.reduce((t, v) => t + (v || 0), 0));
  const maxOf = (g, part) => Number(g.subjects?.[part.max] ?? 0);
  const totalOf = (g) => sum(CERT_PARTS.map(p => num(g[p.key])));

  // النهاية العظمى: صف واحد لو متساوية لكل المواد، وإلا بجانب كل درجة
  const sameMax = grades.every(g => CERT_PARTS.every(p => maxOf(g, p) === maxOf(grades[0], p)));
  const allMax = (g) => sum(CERT_PARTS.map(p => maxOf(g, p)));
  const cell = (value, max) => value === null ? '—' : `${value}${sameMax ? '' : `<small> / ${max}</small>`}`;

  const gradeRows = grades.map((g, i) => `<tr>
      <td>${i + 1}</td>
      <td>${esc(g.subjects?.name || '')}</td>
      ${CERT_PARTS.map(p => `<td>${cell(num(g[p.key]), maxOf(g, p))}</td>`).join('')}
      <td class="cert-col-total">${cell(totalOf(g), allMax(g))}</td>
    </tr>`).join('');

  const total = sum(grades.map(totalOf));
  const totalRow = isMultiSubject ? `<tr class="cert-total-row">
      <td colspan="2">المجموع الكلي</td>
      ${CERT_PARTS.map(p => `<td>${sum(grades.map(g => num(g[p.key])))}</td>`).join('')}
      <td>${total}</td>
    </tr>` : '';

  // النسبة من الدرجات المرصودة فعلاً، فلا تتأثر شهادة قديمة ليس لها درجة مشاركة
  const countedMax = sum(grades.flatMap(g => CERT_PARTS.filter(p => num(g[p.key]) !== null).map(p => maxOf(g, p))));
  const pct = countedMax ? Math.round(total / countedMax * 1000) / 10 : 0;
  const achievementMsg = achievementMessage(total, countedMax, pct, isMultiSubject ? '' : grades[0].subjects?.name || '');
  const disciplineMsg = 'نثمّن التزامك بالحضور والمواظبة، ونشجعك على الاستمرار في هذا السلوك المتميز.';

  const terms = [...new Set(grades.map(g => g.term).filter(Boolean))];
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
          <img src="Images/Logo_Minister_Education_Sudia_With_Vision_3.png" alt="رؤية سعودية 2030">
          <img src="${esc(Brand.logo)}" alt="شعار المدرسة">
          <img src="Images/Logo_cognia_1.png" alt="Cognia">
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
              <td>${terms.length === 1 ? esc(termLabel(terms[0])) : 'جميع الترمات'}</td>
            </tr>
          </tbody>
        </table>

        <table class="cert-grades-table">
          <thead>
            <tr>
              <th ${sameMax ? 'rowspan="2"' : ''} style="width:35px;">م</th>
              <th ${sameMax ? 'rowspan="2"' : ''}>المواد الدراسية</th>
              ${CERT_PARTS.map(p => `<th>${p.label}</th>`).join('')}
              <th>المجموع</th>
            </tr>
            ${sameMax ? `<tr class="cert-max-row">
              ${CERT_PARTS.map(p => `<th>${maxOf(grades[0], p)}</th>`).join('')}
              <th>${allMax(grades[0])}</th>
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
              <div style="margin-top:2px;"><strong>التاريخ:</strong> ${fmtHijri(today)}</div>
              <div><strong>المرجع:</strong> ${refNumber}</div>
            </div>
          </div>

          <div class="cert-stamp-box">
            <img src="Images/cert-stamp.png" alt="ختم المدرسة" class="stamp-img">
          </div>

          <div class="cert-signature">
            <div class="signature-label">مدير المدرسة</div>
            <div class="signature-name">مهنّد بن محمد بستناق</div>
            <img src="Images/cert-signature.png" alt="إمضاء المدير" class="signature-img">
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

/** كل المواد في شهادة واحدة لكل طالب — ويراعي الترم المختار في التصفية */
async function printFullReports(column, value, emptyMsg) {
  loadingDialog('جاري تجهيز التقارير...');
  try {
    const rows = await fetchAllRows(() => {
      const q = _supabase.from('grades').select(CERT_SELECT).eq(column, value).order('id');
      return $('f-term').value ? q.eq('term', $('f-term').value) : q;
    });
    await closeDialog();
    if (!rows.length) return toast(emptyMsg, 'warning');
    const byStudent = Map.groupBy ? Map.groupBy(rows, g => g.student_id)
      : rows.reduce((m, g) => m.set(g.student_id, [...(m.get(g.student_id) || []), g]), new Map());
    const students = [...byStudent.values()].sort((a, b) => byStudentName(a[0], b[0]));
    await safePrint(students.map(certHtml).join(''), { title: certFileName(students.map(s => s[0])) });
  } catch (e) { await closeDialog(); showError('تعذّر تجهيز التقرير', e); }
}
window.printStudentFullReport = (studentId) => printFullReports('student_id', studentId, 'لا توجد درجات لهذا الطالب');

function printClassFullReports() {
  if (!$('f-class').value) return toast('اختر الفصل أولاً', 'warning');
  return printFullReports('class_id', $('f-class').value, 'لا توجد درجات مسجلة لهذا الفصل');
}
