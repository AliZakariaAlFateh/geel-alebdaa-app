// gradebook.js — إدخال الدرجات: الاختبار + الغياب + المشاركة = المجموع
// الغياب والمشاركة يُحسبان تلقائياً من سجل الحصص، ويمكن للمعلم تعديلهما (تعديل يدوي ثابت).

const GRADE_PARTS = [
  { key: 'score',               label: 'الاختبار', max: 'max_score',               bulk: 'bulk-score' },
  { key: 'absence_score',       label: 'الغياب',   max: 'absence_max_score',       bulk: 'bulk-absence',       auto: 'absence_auto',       manual: 'absence_manual' },
  { key: 'participation_score', label: 'المشاركة', max: 'participation_max_score', bulk: 'bulk-participation', auto: 'participation_auto', manual: 'participation_manual' }
];
const FINAL_PARTS = [{ key: 'score', label: 'الاختبار النهائي', max: 'final_max_score', bulk: 'bulk-score' }];

class GradebookPage {
  constructor() { this.students = []; this.token = 0; this.dirty = false; }

  async init() {
    const profile = await openPage();
    if (!profile) return;
    this.canPrint = can('certificates');
    $('print-btn').hidden = !this.canPrint;
    $('gb-export').innerHTML = exportButtons();
    bindExport($('gb-export'), () => this.exportTable());

    const terms = await fetchTerms();
    fillTermSelect($('term'), terms);
    fillExamSelect($('exam'));
    const now = currentTerm(terms);
    if (now) { $('term').value = now.code; $('exam').value = currentExam(now); }
    this.terms = terms;

    this.picker = new ClassPicker({
      ids: { stage: 'stage', grade: 'grade', cls: 'class', subject: 'subject' },
      staff: isStaff(profile),
      canChange: () => this.confirmLeave(),
      onChange: () => this.load()
    });
    await this.picker.load();
    if (!this.picker.hasAssignments) {
      $('students-area').innerHTML = emptyState('link', 'لم يتم إسناد أي فصل لك بعد — تواصل مع إدارة المدرسة.');
      return;
    }

    ['term', 'exam'].forEach(key => {
      this[key] = $(key).value;
      $(key).onchange = async () => {
        if (!await this.confirmLeave()) { $(key).value = this[key]; return; }
        this[key] = $(key).value;
        this.load();
      };
    });
    $('save-all-btn').onclick = () => this.save();
    $('print-btn').onclick = () => this.printClass();
    $('bulk-fill-btn').onclick = () => this.bulkFill();
    $('auto-fill-btn').onclick = () => this.useAuto();
    const area = $('students-area');
    area.addEventListener('input', (e) => { if (e.target.matches('.grade-input')) this.onInput(e.target); });
    area.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-print]');
      if (btn) this.printOne(btn.dataset.print);
    });
    StudentCard.bind(area, () => this.picker.subjectId);
    window.addEventListener('beforeunload', (e) => { if (this.dirty) e.preventDefault(); });
    await this.load();
  }

  async confirmLeave() {
    if (!this.dirty) return true;
    return confirmDialog('لديك درجات غير محفوظة', 'سيتم فقد التعديلات إذا تابعت.', 'تابع بدون حفظ');
  }

  /** خانات الدرجة في الفترة المختارة */
  get parts() { return this.exam === 'final' ? FINAL_PARTS : GRADE_PARTS; }

  showExam() {
    const period = termPeriods(this.terms.find(t => t.code === this.term)).find(p => p.exam === this.exam);
    $('exam-hint').textContent = this.exam === 'final' ? 'الاختبار النهائي درجة واحدة لكل مادة، بدون غياب ومشاركة.'
      : period ? `الغياب والمشاركة محسوبان من ${fmtDates(period.from)} إلى ${fmtDates(period.to)}.` : '';
    GRADE_PARTS.forEach(p => { $(p.bulk).closest('.form-group').hidden = !this.parts.some(x => x.bulk === p.bulk); });
    $('auto-fill-btn').hidden = this.exam === 'final';
  }

  async load() {
    this.showExam();
    const area = $('students-area');
    const { classId, subjectId } = this.picker;
    this.dirty = false;
    this.students = [];
    if (!classId || !subjectId) { area.innerHTML = emptyState('clipboard-list', 'اختر الفصل والمادة لعرض الطلاب'); return; }

    const token = ++this.token;
    area.innerHTML = emptyState('spinner', 'جاري التحميل...');
    try {
      const rows = await callRpc('get_class_gradebook', { p_class_id: classId, p_subject_id: subjectId, p_term: this.term, p_exam: this.exam });
      if (token !== this.token) return;
      this.students = rows;
    } catch (e) {
      if (token === this.token) area.innerHTML = errorHint(e);
      return;
    }
    this.render();
  }

  maxOf(part) { return Number(this.picker.subject[part.max] ?? 0); }

  render() {
    const area = $('students-area');
    if (!this.students.length) { area.innerHTML = emptyState('users-slash', 'لا يوجد طلاب في هذا الفصل'); return; }
    const totalMax = this.parts.reduce((t, p) => t + this.maxOf(p), 0);
    area.innerHTML = `
      <table class="data-table grade-table">
        <thead><tr>
          <th style="width:40px;">#</th><th>اسم الطالب</th>
          ${this.parts.map(p => `<th>${p.label} <small>من ${this.maxOf(p)}</small></th>`).join('')}
          <th class="num">المجموع <small>من ${totalMax}</small></th>
          ${this.canPrint ? '<th>طباعة</th>' : ''}
        </tr></thead>
        <tbody>${this.students.map((s, i) => `
          <tr data-sid="${s.student_id}">
            <td>${i + 1}</td>
            <td>${StudentCard.link(s.student_id, s.full_name)}
              <small class="muted row-sub">${this.exam === 'final' ? '' : s.sessions ? `غياب ${s.absent} • أنشطة ${s.activities} • ${s.sessions} حصة` : 'لا يوجد رصد حضور'}</small></td>
            ${this.parts.map(p => this.inputHtml(s, p)).join('')}
            <td class="num"><b class="row-total"></b></td>
            ${this.canPrint ? `<td><button type="button" class="btn btn-sm btn-secondary" data-print="${s.student_id}">${icon('print')} شهادة</button></td>` : ''}
          </tr>`).join('')}
        </tbody>
      </table>`;
    this.rows().forEach(tr => this.refreshRow(tr));
  }

  inputHtml(s, part) {
    return `<td><div class="grade-cell">
      <input type="number" class="form-control grade-input" data-part="${part.key}" min="0" max="${this.maxOf(part)}" step="any"
        inputmode="decimal" value="${s[part.key] ?? ''}" aria-label="${part.label} — ${esc(s.full_name)}">
      ${part.auto ? '<span class="auto-tag"></span>' : ''}
    </div></td>`;
  }

  exportTable() {
    return {
      title: 'كشف الدرجات',
      meta: [['الفصل', this.picker.className], ['المادة', this.picker.subject?.name || ''], ['الترم', $('term').selectedOptions[0]?.text || ''], ['الفترة', examLabel(this.exam)]],
      head: ['الطالب', ...this.parts.map(p => `${p.label} (من ${this.picker.subject ? this.maxOf(p) : 0})`), 'المجموع'],
      rows: this.rows().map(tr => [
        this.student(tr).full_name,
        ...this.parts.map(p => { const v = this.input(tr, p).value; return v === '' ? null : Number(v); }),
        tr.querySelector('.row-total').textContent
      ])
    };
  }

  rows() { return [...document.querySelectorAll('#students-area tr[data-sid]')]; }
  student(tr) { return this.students.find(s => String(s.student_id) === tr.dataset.sid); }
  input(tr, part) { return tr.querySelector(`[data-part="${part.key}"]`); }

  /** يدوي = المعلم كتب قيمة تختلف عن المحسوبة. الخانة الفارغة ترجع للتلقائي عند الحفظ. */
  isManual(tr, part) {
    const s = this.student(tr), el = this.input(tr, part);
    if (el.value === '') return false;
    return el.dataset.touched ? Number(el.value) !== Number(s[part.auto] ?? NaN) : s[part.manual];
  }

  refreshRow(tr) {
    const values = this.parts.map(p => this.input(tr, p)).filter(el => el.value !== '');
    tr.querySelector('.row-total').textContent =
      values.length ? Math.round(values.reduce((t, el) => t + Number(el.value), 0) * 100) / 100 : '—';
    this.parts.filter(p => p.auto).forEach(p => {
      const auto = this.student(tr)[p.auto];
      const manual = this.isManual(tr, p);
      const tag = this.input(tr, p).nextElementSibling;
      tag.className = `auto-tag ${manual ? 'is-manual' : ''}`;
      tag.textContent = manual ? (auto === null ? 'يدوي' : `يدوي (المحسوب ${Number(auto)})`) : auto === null ? '' : 'تلقائي';
    });
  }

  onInput(el) {
    const num = Number(el.value), max = Number(el.max);
    if (el.value !== '' && (num < 0 || num > max)) {
      el.value = '';
      toast(num < 0 ? 'لا يُسمح بالقيم السالبة' : `الحد الأقصى ${max}`, 'warning', 1800);
    }
    this.touch(el);
  }

  touch(el) {
    el.dataset.touched = '1';
    this.dirty = true;
    this.refreshRow(el.closest('tr'));
  }

  bulkFill() {
    const wanted = this.parts.map(p => ({ p, value: $(p.bulk).value })).filter(x => x.value !== '');
    if (!wanted.length) return toast('اكتب قيمة في أحد الحقول أولاً', 'warning');
    if (!this.students.length) return toast('اختر الفصل والمادة أولاً', 'warning');
    const bad = wanted.find(({ p, value }) => Number(value) < 0 || Number(value) > this.maxOf(p));
    if (bad) return toast(`${bad.p.label}: القيمة يجب أن تكون بين 0 و ${this.maxOf(bad.p)}`, 'warning');
    this.rows().forEach(tr => wanted.forEach(({ p, value }) => {
      const el = this.input(tr, p);
      el.value = value;
      this.touch(el);
    }));
    this.parts.forEach(p => { $(p.bulk).value = ''; });
    toast('تم ملء الحقول — اضغط حفظ الكل لتثبيتها', 'success');
  }

  /** يرجع الغياب والمشاركة للقيم المحسوبة لكل الطلاب */
  useAuto() {
    if (!this.students.some(s => s.sessions)) return toast('لا يوجد رصد حضور لهذه المادة في هذا الترم بعد', 'warning');
    this.rows().forEach(tr => this.parts.filter(p => p.auto).forEach(p => {
      const auto = this.student(tr)[p.auto];
      if (auto === null) return;
      const el = this.input(tr, p);
      el.value = Number(auto);
      this.touch(el);
    }));
    toast('تم الاحتساب من سجل الحصص — اضغط حفظ الكل لتثبيته', 'success');
  }

  async save() {
    const { classId, subjectId } = this.picker;
    if (!this.students.length) return toast('اختر الفصل والمادة أولاً', 'warning');
    const rows = this.rows().map(tr => ({
      student_id: tr.dataset.sid,
      ...Object.fromEntries(this.parts.map(p => [p.key, this.input(tr, p).value])),
      ...Object.fromEntries(this.parts.filter(p => p.auto).map(p => [p.manual, this.isManual(tr, p)]))
    }));
    loadingDialog('جاري حفظ الدرجات...');
    try {
      await callRpc('save_grades_bulk', { p_class_id: classId, p_subject_id: subjectId, p_term: this.term, p_rows: rows, p_exam: this.exam });
      await closeDialog();
    } catch (e) { await closeDialog(); return showError('فشل الحفظ', e); }
    toast(`تم حفظ درجات ${rows.length} طالب`, 'success');
    await this.load();
  }

  // ---- الطباعة (صلاحية الشهادات) ----
  async printOne(studentId) { await this.printCertificates(q => q.eq('student_id', studentId), 'لا توجد درجة محفوظة لهذا الطالب'); }
  async printClass() { await this.printCertificates(q => q.eq('class_id', this.picker.classId), 'لا توجد درجات محفوظة لهذا الفصل'); }

  async printCertificates(filter, emptyMsg) {
    const { classId, subjectId } = this.picker;
    if (!classId || !subjectId) return toast('اختر الفصل والمادة', 'warning');
    if (this.dirty) return toast('احفظ الدرجات أولاً ثم اطبع', 'warning');
    try {
      const rows = await fetchAllRows(() => filter(_supabase.from('grades').select(CERT_SELECT))
        .eq('subject_id', subjectId).eq('term', this.term).eq('exam', this.exam).order('id'));
      if (!rows.length) return toast(emptyMsg, 'warning');
      rows.sort(byStudentName);
      await safePrint(rows.map(g => certHtml([g])).join(''), { title: certFileName(rows) });
    } catch (e) { showError('تعذّرت الطباعة', e); }
  }
}
