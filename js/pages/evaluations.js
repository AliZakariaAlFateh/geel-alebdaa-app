// evaluations.js — التقييم الأسبوعي للطلاب: لكل معلم في مادته وفصوله

const EVAL_CRITERIA = {
  understanding: 'الفهم والاستيعاب',
  participation: 'التفاعل والمشاركة',
  behavior:      'السلوك',
  commitment:    'الالتزام والواجبات'
};

class EvaluationsPage {
  constructor() { this.weeks = []; this.token = 0; this.dirty = false; }

  async init() {
    const profile = await openPage();
    if (!profile) return;

    this.picker = new ClassPicker({
      ids: { stage: 'ev-stage', grade: 'ev-grade', cls: 'ev-class', subject: 'ev-subject' },
      staff: isStaff(profile),
      canChange: () => this.confirmLeave(),
      onChange: () => this.load()
    });
    await this.picker.load();
    if (!this.picker.hasAssignments) {
      $('ev-area').innerHTML = emptyState('link', 'لم يتم إسناد أي فصل لك بعد — تواصل مع إدارة المدرسة.');
      return;
    }

    const terms = await fetchTerms();
    const today = todayISO();
    // الأحدث أولاً، وبدون أسابيع قادمة
    this.weeks = terms.flatMap(t => termWeeks(t).map(w => ({ ...w, term: t.name }))).filter(w => w.start <= today).reverse();
    $('ev-week').innerHTML = this.weeks.map(w =>
      `<option value="${w.start}">${esc(w.term)} — الأسبوع ${w.index} (${fmtShort(w.days[0])} – ${fmtShort(w.days.at(-1))})</option>`).join('');
    this.week = $('ev-week').value;

    $('ev-week').onchange = async () => {
      if (!await this.confirmLeave()) { $('ev-week').value = this.week; return; }
      this.week = $('ev-week').value;
      this.load();
    };
    $('ev-export').innerHTML = exportButtons();
    bindExport($('ev-export'), () => this.exportTable());
    $('ev-save').onclick = () => this.save();
    const area = $('ev-area');
    area.addEventListener('click', (e) => { const star = e.target.closest('[data-star]'); if (star) this.onStar(star); });
    area.addEventListener('input', () => { this.dirty = true; });
    StudentCard.bind(area, () => this.picker.subjectId);
    window.addEventListener('beforeunload', (e) => { if (this.dirty) e.preventDefault(); });
    await this.load();
  }

  async confirmLeave() {
    if (!this.dirty) return true;
    return confirmDialog('لديك تقييمات غير محفوظة', 'سيتم فقدها إذا تابعت.', 'تابع بدون حفظ');
  }

  async load() {
    const area = $('ev-area');
    const { classId, subjectId } = this.picker;
    this.dirty = false;
    $('ev-save').disabled = true;
    if (!this.week) { area.innerHTML = emptyState('calendar-days', 'لا توجد أسابيع دراسية بعد — أضف الترمات من لوحة التحكم'); return; }
    $('ev-range').textContent = `${fmtHijri(parseISO(this.week))} — ${fmtGregorian(parseISO(this.week))}`;
    if (!classId || !subjectId) { area.innerHTML = emptyState('star', 'اختر الفصل والمادة لبدء التقييم'); return; }

    const token = ++this.token;
    area.innerHTML = emptyState('spinner', 'جاري التحميل...');
    try {
      const rows = await callRpc('get_week_evaluations', { p_class_id: classId, p_subject_id: subjectId, p_week: this.week });
      if (token !== this.token) return;
      this.render(rows);
    } catch (e) {
      if (token === this.token) area.innerHTML = errorHint(e);
    }
  }

  exportTable() {
    const rows = [...document.querySelectorAll('#ev-area tr[data-sid]')].map(tr => [
      tr.querySelector('[data-student]').textContent.trim(),
      ...Object.keys(EVAL_CRITERIA).map(k => Number(tr.querySelector(`.stars[data-key="${k}"]`).dataset.value) || null),
      tr.querySelector('.ev-comment').value
    ]);
    return {
      title: 'التقييم الأسبوعي', head: ['الطالب', ...Object.values(EVAL_CRITERIA), 'تعليق المعلم'], rows,
      meta: [['الفصل', this.picker.className], ['المادة', this.picker.subject?.name || ''], ['الأسبوع', $('ev-week').selectedOptions[0]?.text || '']]
    };
  }

  static starsHtml(key, value, label) {
    return `<div class="stars" data-key="${key}" data-value="${value || 0}" role="group" aria-label="${esc(label)}">
      ${[1, 2, 3, 4, 5].map(n => `<button type="button" data-star="${n}" aria-label="${n} من 5">${icon('star')}</button>`).join('')}</div>`;
  }

  render(rows) {
    const area = $('ev-area');
    if (!rows.length) { area.innerHTML = emptyState('users-slash', 'لا يوجد طلاب في هذا الفصل'); return; }
    area.innerHTML = `
      <table class="data-table">
        <thead><tr><th>#</th><th>الطالب</th>${Object.values(EVAL_CRITERIA).map(l => `<th class="num">${l}</th>`).join('')}<th>تعليق المعلم</th></tr></thead>
        <tbody>
          <tr class="row-all"><td></td><td><b>تطبيق على الكل</b></td>
            ${Object.entries(EVAL_CRITERIA).map(([k, l]) => `<td class="num">${EvaluationsPage.starsHtml(k, 0, `${l} للكل`)}</td>`).join('')}<td></td></tr>
          ${rows.map((s, i) => `
          <tr data-sid="${s.student_id}">
            <td>${i + 1}</td>
            <td>${StudentCard.link(s.student_id, s.full_name)}
              <small class="muted row-sub">${s.sessions ? `غياب ${s.absent} • تأخير ${s.late} • أنشطة ${s.activities} من ${s.sessions} حصة` : 'لا يوجد رصد هذا الأسبوع'}</small></td>
            ${Object.entries(EVAL_CRITERIA).map(([k, l]) => `<td class="num">${EvaluationsPage.starsHtml(k, s[k], `${l} — ${s.full_name}`)}</td>`).join('')}
            <td><input type="text" class="form-control input-sm ev-comment" maxlength="500" value="${esc(s.comment || '')}" placeholder="اختياري"></td>
          </tr>`).join('')}
        </tbody>
      </table>`;
    area.querySelectorAll('.stars').forEach(EvaluationsPage.paint);
    $('ev-save').disabled = false;
  }

  static paint(box) {
    box.querySelectorAll('[data-star]').forEach(b => b.classList.toggle('on', Number(b.dataset.star) <= Number(box.dataset.value)));
  }

  onStar(star) {
    const box = star.closest('.stars');
    const value = box.dataset.value === star.dataset.star ? 0 : Number(star.dataset.star);   // نفس النجمة = إلغاء
    const targets = star.closest('.row-all') ? document.querySelectorAll(`#ev-area .stars[data-key="${box.dataset.key}"]`) : [box];
    targets.forEach(b => { b.dataset.value = value; EvaluationsPage.paint(b); });
    this.dirty = true;
  }

  async save() {
    const rows = [...document.querySelectorAll('#ev-area tr[data-sid]')].map(tr => ({
      student_id: tr.dataset.sid,
      comment: tr.querySelector('.ev-comment').value.trim() || null,
      ...Object.fromEntries(Object.keys(EVAL_CRITERIA).map(k =>
        [k, Number(tr.querySelector(`.stars[data-key="${k}"]`).dataset.value) || null]))
    }));
    loadingDialog('جاري حفظ التقييم...');
    try {
      const saved = await callRpc('save_evaluations_bulk', {
        p_class_id: this.picker.classId, p_subject_id: this.picker.subjectId, p_week: this.week, p_rows: rows
      });
      await closeDialog();
      this.dirty = false;
      toast(`تم حفظ تقييم ${saved} طالب`, 'success');
    } catch (e) { await closeDialog(); showError('فشل الحفظ', e); }
  }
}
