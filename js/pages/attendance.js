// attendance.js — رصد الحضور والمشاركة والواجبات لكل حصة
// كل معلم يرصد حصته في فصوله فقط؛ الحصص المرصودة لمواد أخرى تظهر "مشغولة" بدون تفاصيل.

const ATT_STATUS = {
  present: { label: 'حاضر', badge: 'success' },
  absent:  { label: 'غائب', badge: 'danger' },
  late:    { label: 'متأخر', badge: 'warning' },
  excused: { label: 'بعذر', badge: 'info' }
};
const ROLL_CHECKS = {
  participated: { label: 'المشاركة', icon: 'hand' },
  homework1:    { label: 'واجب 1',   icon: 'book-open' },
  homework2:    { label: 'واجب 2',   icon: 'book-bookmark' }
};
const notePlaceholder = (status) => (status === 'excused' ? 'اكتب سبب العذر...' : 'سلوك الطالب أثناء الحصة...');
const canParticipate = (status) => status === 'present' || status === 'late';

class AttendancePage {
  constructor() {
    this.terms = []; this.term = null;
    this.weeks = []; this.weekIdx = 0;
    this.slots = new Map();      // "date|period" ← ملخص الحصة
    this.slot = null;            // الحصة المفتوحة { date, period }
    this.dirty = false;          // تعديلات غير محفوظة
    this.loadToken = 0;
  }

  async init() {
    this.profile = await openPage();
    if (!this.profile) return;
    // الموظف الممنوح «الاطلاع على رصد المعلم» يرى الجدول والحصص كما يراها المعلم بدون أي تعديل
    this.readOnly = !can('attendance');
    this.canView = can('attendance') || can('attendance_view');
    // من يملك صلاحية واحدة فقط (الرصد أو التقارير) يرى تبويبها وحده
    if (!can('reports')) document.querySelector('[data-tab=report]').hidden = true;
    this.staff = isStaff(this.profile);

    this.picker = new ClassPicker({
      ids: { stage: 'at-stage', grade: 'at-grade', cls: 'at-class', subject: 'at-subject' },
      staff: this.staff,
      subjectPlaceholder: this.staff ? '— كل المواد —' : 'اختر المادة',
      canChange: async (key) => key === 'subject' || this.confirmLeave(),
      onChange: (key) => this.onSelectionChange(key)
    });
    await this.picker.load();
    if (!this.picker.hasAssignments) {
      $('week-grid-wrap').innerHTML = emptyState('link', 'لم يتم إسناد أي فصل لك بعد — تواصل مع إدارة المدرسة.');
      return;
    }

    this.terms = await fetchTerms();
    fillSelect($('at-term'), this.terms, { placeholder: 'اختر الترم' });
    // رابط من صفحة المتابعة: فصل ومادة ويوم، وحصة اختيارية
    const link = Object.fromEntries(new URLSearchParams(location.search));
    if (link.class) this.picker.show(link.class, link.subject);
    this.term = this.terms.find(t => link.date >= t.start_date && link.date <= t.end_date) || currentTerm(this.terms);
    if (this.term) $('at-term').value = this.term.id;

    this.reports = new AttendanceReports(this);
    this.bind();
    if (this.readOnly) this.setReadOnly();
    await this.setTerm(link.date);
    if (this.canView && link.period && this.slots.has(`${link.date}|${link.period}`)) await this.openSlot(link.date, Number(link.period));
    if (!this.canView) {
      document.querySelector('[data-tab=week]').hidden = true;
      document.querySelector('[data-tab=report]').click();
    }
  }

  setReadOnly() {
    document.querySelectorAll('[data-all-status], #roll-save, #roll-clear').forEach(b => { b.hidden = true; });
    $('wk-legend-hint').textContent = 'للاطلاع فقط — اضغط على أي حصة مرصودة لعرضها';
  }

  bind() {
    document.querySelectorAll('.tab-btn').forEach(b => b.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(x => x.classList.toggle('active', x === b));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.dataset.panel === b.dataset.tab));
      if (b.dataset.tab === 'report') this.reports.load();
    }));
    $('at-term').onchange = async () => {
      if (!await this.confirmLeave()) { $('at-term').value = this.term?.id ?? ''; return; }
      this.term = this.terms.find(t => String(t.id) === $('at-term').value) || null;
      this.setTerm();
    };
    $('wk-prev').onclick = () => this.gotoWeek(this.weekIdx - 1);
    $('wk-next').onclick = () => this.gotoWeek(this.weekIdx + 1);
    $('wk-select').onchange = () => this.gotoWeek(Number($('wk-select').value));
    $('wk-today').onclick = () => this.gotoWeek(currentWeekIndex(this.weeks));

    $('roll-save').onclick = () => this.saveRoll();
    $('roll-clear').onclick = () => this.clearRoll();
    document.querySelectorAll('[data-all-status]').forEach(b => { b.onclick = () => this.setAllStatus(b.dataset.allStatus); });
    $('roll-area').addEventListener('change', (e) => this.onRollChange(e));
    $('roll-area').addEventListener('input', () => { this.dirty = !this.readOnly; });
    StudentCard.bind($('roll-area'), () => this.picker.subjectId);
    $('roll-export').innerHTML = exportButtons();
    bindExport($('roll-export'), () => this.rollTable());
    window.addEventListener('beforeunload', (e) => { if (this.dirty) e.preventDefault(); });
  }

  // ---------------- الأسبوع ----------------
  onSelectionChange(key) {
    if (key !== 'subject') {   // تغيير المادة لا يمسح ما تم رصده في الحصة المفتوحة
      this.closeRoll();
      this.loadWeek();
    }
    this.reports?.onSelectionChange();
  }

  /** date (اختياري): يفتح الأسبوع الذي فيه هذا اليوم */
  setTerm(date) {
    // الأسابيع القادمة لا تُفتح للرصد: القائمة تنتهي بالأسبوع الحالي
    const all = termWeeks(this.term), today = todayISO();
    this.weeks = all.filter(w => w.start <= today);
    this.weekCount = all.length;
    this.weekIdx = date ? Math.max(0, this.weeks.filter(w => w.start <= date).length - 1) : currentWeekIndex(this.weeks);
    $('wk-select').innerHTML = this.weeks.map((w, i) =>
      `<option value="${i}">الأسبوع ${w.index} — ${fmtShort(w.days[0])}</option>`).join('');
    this.closeRoll();
    this.reports.onTermChange();
    return this.loadWeek();
  }

  async gotoWeek(i) {
    if (i < 0 || i >= this.weeks.length || !await this.confirmLeave()) { this.renderWeekBar(); return; }
    this.weekIdx = i;
    this.closeRoll();
    this.loadWeek();
  }

  renderWeekBar() {
    const w = this.weeks[this.weekIdx];
    $('wk-label').textContent = w ? `الأسبوع ${w.index} من ${this.weekCount}` : '—';
    $('wk-range').textContent = w
      ? `${fmtShort(w.days[0])} – ${fmtShort(w.days.at(-1))} • ${fmtHijriShort(w.days[0])} – ${fmtHijri(w.days.at(-1))}` : '';
    $('wk-select').value = String(this.weekIdx);
    $('wk-prev').disabled = this.weekIdx <= 0;
    $('wk-next').disabled = this.weekIdx >= this.weeks.length - 1;
  }

  /** يوم الإجازة: لا حصص اليوم، والمتاح هو تعديل ما مضى */
  renderDayHint() {
    const now = new Date();
    const isOff = !termDays(this.term).includes(now.getDay());
    $('wk-hint').hidden = !isOff || !this.weeks.length || this.readOnly;
    if (!isOff) return;
    const next = nextSchoolDay(this.term);
    $('wk-hint').innerHTML = `${icon('circle-info')} اليوم ${DAY_NAMES[now.getDay()]} إجازة ولا يوجد رصد.`
      + `${next ? ` الرصد القادم يفتح يوم ${DAY_NAMES[next.getDay()]} ${fmtShort(next)}.` : ''} المعروض أيام سابقة ويمكنك تعديلها.`;
  }

  async loadWeek() {
    if (!this.canView) return;   // تبويب الجدول مخفي
    const wrap = $('week-grid-wrap');
    const w = this.weeks[this.weekIdx];
    this.renderWeekBar();
    this.renderDayHint();
    if (this.weekCount && !w) {
      wrap.innerHTML = emptyState('calendar-days', `${esc(this.term.name)} لم يبدأ بعد — يفتح الرصد يوم ${fmtBoth(parseISO(this.term.start_date))}`);
      return;
    }
    if (!w) { wrap.innerHTML = emptyState('calendar-days', 'لا يوجد ترم محدد — أضف الترمات من تبويب «الترمات والحصص» في لوحة التحكم'); return; }
    if (!this.picker.classId) { wrap.innerHTML = emptyState('school', 'اختر الفصل لعرض جدول الأسبوع'); return; }

    const token = ++this.loadToken;
    wrap.innerHTML = emptyState('spinner', 'جاري التحميل...');
    try {
      const rows = await callRpc('get_week_slots', { p_class_id: this.picker.classId, p_from: w.from, p_to: w.to });
      if (token !== this.loadToken) return;   // المستخدم غيّر الاختيار أثناء التحميل
      this.slots = new Map(rows.map(r => [`${r.att_date}|${r.period_no}`, r]));
      this.renderGrid();
    } catch (e) {
      if (token === this.loadToken) wrap.innerHTML = errorHint(e);
    }
  }

  renderGrid() {
    const w = this.weeks[this.weekIdx];
    const today = todayISO();
    const head = w.days.map(d => {
      const isToday = toISO(d) === today;
      return `<th class="${isToday ? 'is-today' : ''}">${DAY_NAMES[d.getDay()]}
        <small>${fmtShort(d)}${isToday ? ' • اليوم' : ''}</small><small>${fmtHijriShort(d)}</small></th>`;
    }).join('');
    const rows = Array.from({ length: this.term.periods_per_day }, (_, i) =>
      `<tr><th class="period-h">الحصة ${i + 1}</th>${w.days.map(d => `<td>${this.slotHtml(toISO(d), i + 1, today)}</td>`).join('')}</tr>`);

    const wrap = $('week-grid-wrap');
    wrap.innerHTML = `<table class="week-grid" style="min-width:560px;">
      <thead><tr><th class="period-h"></th>${head}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
    wrap.querySelectorAll('.slot[data-date]').forEach(b => {
      b.onclick = () => this.openSlot(b.dataset.date, Number(b.dataset.period));
    });
  }

  slotHtml(date, period, today) {
    const s = this.slots.get(`${date}|${period}`);
    const selected = this.slot?.date === date && this.slot?.period === period ? ' selected' : '';
    const attrs = `data-date="${date}" data-period="${period}"`;
    if (s && !s.can_edit) {
      return `<button class="slot busy" disabled title="مرصودة لمادة أخرى">${icon('lock')} <span class="slot-subj">${esc(s.subject_name)}</span><small>${esc(s.teacher_name || '')}</small></button>`;
    }
    if (s) {
      return `<button class="slot done${s.absent ? ' has-absent' : ''}${selected}" ${attrs} title="${esc(s.teacher_name || '')}">
        <span class="slot-subj">${esc(s.subject_name || 'بدون مادة')}</span>
        <span class="slot-counts"><span class="c-p">${icon('check')} ${s.present + s.excused}</span><span class="c-a">${icon('xmark')} ${s.absent}</span>${s.late ? `<span class="c-l">${icon('clock')} ${s.late}</span>` : ''}</span>
        ${this.staff ? `<small>${esc(s.teacher_name || '')}</small>` : ''}
      </button>`;
    }
    if (date < this.term.start_date || date > this.term.end_date) return '<button class="slot disabled" disabled>خارج الترم</button>';
    if (date > today) return '<button class="slot disabled" disabled title="لا يمكن رصد يوم قادم">—</button>';
    if (this.readOnly) return '<button class="slot disabled" disabled>لم تُرصد</button>';
    return `<button class="slot${selected}" ${attrs}>${icon('plus')} رصد</button>`;
  }

  // ---------------- رصد الحصة ----------------
  async confirmLeave() {
    if (!this.dirty) return true;
    return confirmDialog('لديك تعديلات غير محفوظة', 'سيتم فقد رصد هذه الحصة إذا تابعت.', 'تابع بدون حفظ');
  }

  closeRoll() {
    this.slot = null; this.dirty = false;
    $('roll-card').style.display = 'none';
  }

  async openSlot(date, period) {
    if (!await this.confirmLeave()) return;
    const recorded = this.slots.get(`${date}|${period}`);
    if (recorded?.subject_id && String(recorded.subject_id) !== this.picker.subjectId) {
      this.picker.el.subject.value = recorded.subject_id;
    }
    if (!this.staff && !this.picker.subjectId) return toast('اختر المادة أولاً', 'warning');

    this.slot = { date, period };
    this.dirty = false;
    this.renderGrid();
    const d = parseISO(date);
    $('roll-card').style.display = '';
    $('roll-title').textContent = `رصد ${DAY_NAMES[d.getDay()]} — الحصة ${period}${this.readOnly ? ' (للاطلاع)' : ''}`;
    $('roll-date').textContent = fmtBoth(d);
    $('roll-clear').disabled = !recorded;
    $('roll-area').innerHTML = emptyState('spinner', 'جاري تحميل الطلاب...');
    try {
      const students = await callRpc('get_session_roll', { p_class_id: this.picker.classId, p_date: date, p_period: period });
      if (this.slot?.date !== date || this.slot?.period !== period) return;
      this.renderRoll(students, Boolean(recorded));
      $('roll-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      $('roll-area').innerHTML = errorHint(e);
    }
  }

  renderRoll(students, recorded) {
    const area = $('roll-area');
    if (!students.length) { area.innerHTML = emptyState('users-slash', 'لا يوجد طلاب في هذا الفصل'); this.updateSummary(); return; }

    const usesGate = !recorded && students.some(s => s.gate_status);
    const hint = recorded ? '' : usesGate
      ? icon('id-card') + ' تم تعبئة الحالة مبدئياً من نظام البصمة — راجعها ثم احفظ.'
      : icon('lightbulb') + ' الكل "حاضر" افتراضياً — استخدم أزرار تحديد الكل أو عدّل كل طالب ثم احفظ.';
    area.innerHTML = `
      ${hint ? `<div class="hint" style="margin:10px;">${hint}</div>` : ''}
      <table class="data-table roll-table">
        <thead><tr>
          <th style="width:44px;">#</th><th>الطالب</th><th>الحالة</th>
          ${Object.entries(ROLL_CHECKS).map(([k, c]) => `
            <th class="num"><label class="check-all" title="تحديد / إلغاء الكل">
              ${icon(c.icon)} ${c.label}<input type="checkbox" class="chk" data-all-check="${k}"></label></th>`).join('')}
          <th>ملاحظات على الطالب</th>
        </tr></thead>
        <tbody>${students.map((s, i) => this.rollRowHtml(s, i)).join('')}</tbody>
      </table>`;
    if (this.readOnly) area.querySelectorAll('input').forEach(el => { el.disabled = true; el.placeholder = ''; });
    this.updateSummary();
  }

  rollRowHtml(s, i) {
    if (s.locked) {
      return `<tr><td>${i + 1}</td><td>${StudentCard.link(s.student_id, s.full_name)}</td>
        <td colspan="5" class="muted">${icon('right-left')} تم رصده في فصله السابق لهذه الحصة قبل النقل</td></tr>`;
    }
    const status = s.status || s.gate_status || 'present';
    return `<tr data-sid="${s.student_id}" class="${status === 'absent' ? 'row-absent' : ''}">
      <td>${i + 1}</td>
      <td>${StudentCard.link(s.student_id, s.full_name)}</td>
      <td><div class="status-group">${Object.entries(ATT_STATUS).map(([k, v]) =>
        `<label><input type="radio" name="st-${s.student_id}" value="${k}" ${status === k ? 'checked' : ''}><span>${v.label}</span></label>`).join('')}</div></td>
      ${Object.entries(ROLL_CHECKS).map(([k, c]) => `<td class="num">
        <input type="checkbox" class="chk" data-check="${k}" aria-label="${c.label} — ${esc(s.full_name)}" ${s[k] ? 'checked' : ''}
          ${k === 'participated' && !canParticipate(status) ? 'disabled' : ''}></td>`).join('')}
      <td><input type="text" class="form-control input-sm roll-note" maxlength="500" value="${esc(s.note || '')}" placeholder="${notePlaceholder(status)}"></td>
    </tr>`;
  }

  rows() { return [...document.querySelectorAll('#roll-area tr[data-sid]')]; }
  static statusOf(tr) { return tr.querySelector('input[type="radio"]:checked').value; }

  /** الغائب لا يُحسب له مشاركة */
  applyStatus(tr) {
    const status = AttendancePage.statusOf(tr);
    const part = tr.querySelector('[data-check="participated"]');
    part.disabled = !canParticipate(status);
    if (part.disabled) part.checked = false;
    tr.querySelector('.roll-note').placeholder = notePlaceholder(status);
    tr.classList.toggle('row-absent', status === 'absent');
  }

  onRollChange(e) {
    this.dirty = true;
    const { allCheck } = e.target.dataset;
    if (allCheck) {
      this.rows().forEach(tr => {
        const box = tr.querySelector(`[data-check="${allCheck}"]`);
        // "تحديد الكل" للحاضرين؛ الغائب يُحدد واجبه يدوياً عند الحاجة
        box.checked = e.target.checked && canParticipate(AttendancePage.statusOf(tr));
      });
    } else if (e.target.type === 'radio') {
      this.applyStatus(e.target.closest('tr'));
    }
    this.updateSummary();
  }

  setAllStatus(status) {
    this.rows().forEach(tr => {
      tr.querySelector(`input[value="${status}"]`).checked = true;
      this.applyStatus(tr);
    });
    this.dirty = true;
    this.updateSummary();
  }

  updateSummary() {
    const rows = this.rows();
    const count = (st) => rows.filter(tr => AttendancePage.statusOf(tr) === st).length;
    const checked = (k) => rows.filter(tr => tr.querySelector(`[data-check="${k}"]`).checked).length;
    $('roll-summary').innerHTML =
      Object.entries(ATT_STATUS).map(([k, v]) => `<span class="badge badge-${v.badge}">${v.label} ${count(k)}</span>`).join('') +
      Object.entries(ROLL_CHECKS).map(([k, c]) => `<span class="badge">${icon(c.icon)} ${c.label} ${checked(k)}</span>`).join('');
    Object.keys(ROLL_CHECKS).forEach(k => {
      const all = document.querySelector(`[data-all-check="${k}"]`);
      if (!all) return;
      const eligible = rows.filter(tr => canParticipate(AttendancePage.statusOf(tr))).length;
      all.checked = eligible > 0 && checked(k) >= eligible;
      all.indeterminate = !all.checked && checked(k) > 0;
    });
  }

  /** الحصة المفتوحة كما تظهر على الشاشة، للتصدير */
  rollTable() {
    const { date, period } = this.slot;
    const checks = Object.entries(ROLL_CHECKS);
    return {
      title: `رصد الحصة ${period} - ${this.picker.className} - ${date}`,
      meta: [['الفصل', this.picker.className], ['المادة', this.picker.subject?.name || 'بدون مادة'],
        ['التاريخ', `${DAY_NAMES[parseISO(date).getDay()]} ${fmtBoth(parseISO(date))}`], ['الحصة', period],
        ...(this.dirty ? [['تنبيه', 'تعديلات لم تُحفظ بعد']] : [])],
      head: ['الطالب', 'الحالة', ...checks.map(([, c]) => c.label), 'ملاحظات'],
      rows: this.rows().map(tr => [
        tr.querySelector('[data-student]').textContent, ATT_STATUS[AttendancePage.statusOf(tr)].label,
        ...checks.map(([k]) => (tr.querySelector(`[data-check="${k}"]`).checked ? 'نعم' : 'لا')),
        tr.querySelector('.roll-note').value.trim()
      ])
    };
  }

  async saveRoll() {
    const { date, period } = this.slot;
    const subjectId = this.picker.subjectId || null;
    const recorded = this.slots.get(`${date}|${period}`);
    if (recorded?.subject_id && String(recorded.subject_id) !== String(subjectId)) {
      const ok = await confirmDialog('تغيير مادة الحصة؟',
        `الحصة مرصودة لمادة "${recorded.subject_name}". سيتم استبدالها بالمادة المختارة.`, 'نعم، استبدل');
      if (!ok) return;
    }
    const rows = this.rows().map(tr => ({
      student_id: tr.dataset.sid,
      class_id: this.picker.classId,
      subject_id: subjectId,
      att_date: date,
      att_date_hijri: hijriISO(parseISO(date)),
      period_no: period,
      status: AttendancePage.statusOf(tr),
      note: tr.querySelector('.roll-note').value.trim() || null,
      ...Object.fromEntries(Object.keys(ROLL_CHECKS).map(k => [k, tr.querySelector(`[data-check="${k}"]`).checked]))
    }));
    if (!rows.length) return toast('لا يوجد طلاب', 'warning');

    loadingDialog('جاري حفظ الحصة...');
    try {
      await callRpc('save_attendance_bulk', { p_rows: rows });
      await closeDialog();
    } catch (e) { await closeDialog(); return showError('فشل الحفظ', e); }
    this.dirty = false;
    $('roll-clear').disabled = false;
    toast(`تم حفظ الحصة — ${rows.length} طالب، ${rows.filter(r => r.status === 'absent').length} غائب`, 'success');
    await this.loadWeek();
  }

  async clearRoll() {
    if (!await confirmDialog('مسح رصد الحصة؟', 'سيتم حذف الحضور والمشاركة والواجبات والملاحظات لهذه الحصة.', 'نعم، امسح')) return;
    loadingDialog('جاري المسح...');
    try {
      await callRpc('clear_attendance_session', {
        p_class_id: this.picker.classId, p_date: this.slot.date, p_period: this.slot.period
      });
      await closeDialog();
    } catch (e) { await closeDialog(); return showError('فشل المسح', e); }
    toast('تم مسح رصد الحصة', 'success');
    this.closeRoll();
    await this.loadWeek();
  }
}
