// fees-setup.js — إعدادات الرسوم (المدير والمطوّر): السنة الدراسية، رسوم كل صف، ودفعات السداد

class FeesSetup {
  static NAMES = ['الأولى', 'الثانية', 'الثالثة', 'الرابعة', 'الخامسة', 'السادسة', 'السابعة', 'الثامنة', 'التاسعة', 'العاشرة', 'الحادية عشرة', 'الثانية عشرة'];

  constructor(page) {
    this.page = page;
    $('fs-year').onchange = () => this.open($('fs-year').value);
    $('fs-form').onsubmit = (e) => { e.preventDefault(); this.save(); };
    $('fs-add').onclick = () => this.setInstallments([...this.readInstallments(), { name: '', percent: '', due_date: '' }]);
    document.querySelectorAll('[data-split]').forEach(b => { b.onclick = () => this.split(Number(b.dataset.split)); });
    $('fs-installments').addEventListener('input', () => this.showTotal());
    $('fs-installments').addEventListener('click', (e) => {
      const b = e.target.closest('[data-remove]');
      if (b) this.setInstallments(this.readInstallments().filter((_, i) => i !== Number(b.dataset.remove)));
    });
  }

  async load() {
    const list = async (query) => { const { data, error } = await query; if (error) throw error; return data; };
    [this.grades, this.plans, this.installments] = await Promise.all([
      list(_supabase.from('grade_levels').select('id, name, sort_order, stages(name, sort_order)').order('sort_order')),
      list(_supabase.from('fee_plans').select('*')),
      list(_supabase.from('fee_installments').select('*').order('number'))
    ]);
    this.grades.sort((a, b) => (a.stages?.sort_order ?? 0) - (b.stages?.sort_order ?? 0));
    $('fs-year').innerHTML = '<option value="">+ سنة دراسية جديدة</option>' + this.page.years.map(y => `<option value="${y.id}">${esc(y.name)}</option>`).join('');
    $('fs-year').value = this.page.year?.id ?? '';
    this.open($('fs-year').value);
  }

  /** بدون id: سنة جديدة تبدأ بإعدادات آخر سنة حتى يعدّل المدير الفرق فقط */
  open(id) {
    const last = this.page.years[0];
    const year = this.page.years.find(y => String(y.id) === String(id)) || null;
    const source = year || last;
    const nextYear = (iso) => { const d = parseISO(iso); d.setFullYear(d.getFullYear() + 1); return toISO(d); };
    this.year = year;
    $('fs-name').value = year?.name ?? '';
    $('fs-start').value = year?.start_date ?? (last ? nextYear(last.start_date) : '');
    $('fs-end').value = year?.end_date ?? (last ? nextYear(last.end_date) : '');
    $('fs-currency').value = source?.currency ?? 'ر.س';
    $('fs-current').checked = year ? year.is_current : !last;
    const amounts = new Map(this.plans.filter(p => p.year_id === source?.id).map(p => [p.grade_level_id, p.amount]));
    $('fs-grades').innerHTML = this.grades.length ? this.grades.map(g => `<div class="form-group"><label for="fs-g-${g.id}">${esc(g.stages?.name || '')} / ${esc(g.name)}</label>
      <input type="number" id="fs-g-${g.id}" data-grade="${g.id}" class="form-control" min="0" step="0.01" placeholder=" " value="${amounts.has(g.id) ? Number(amounts.get(g.id)) : ''}"></div>`).join('')
      : emptyState('school', 'أضف المراحل والصفوف أولاً من لوحة التحكم');
    const rows = this.installments.filter(i => i.year_id === source?.id).map(i => ({ ...i, percent: Number(i.percent), due_date: year ? i.due_date : nextYear(i.due_date) }));
    this.setInstallments(rows.length ? rows : [{ name: 'دفعة واحدة', percent: 100, due_date: $('fs-start').value }]);
  }

  // ---------------- الدفعات ----------------
  setInstallments(rows) {
    $('fs-installments').innerHTML = rows.map((r, i) => `<div class="fee-installment" data-installment>
      <div class="form-group"><label for="fs-in-${i}">اسم الدفعة</label><input type="text" id="fs-in-${i}" data-key="name" class="form-control" maxlength="60" placeholder=" " value="${esc(r.name || `الدفعة ${FeesSetup.NAMES[i] || i + 1}`)}"></div>
      <div class="form-group"><label for="fs-ip-${i}">النسبة %</label><input type="number" id="fs-ip-${i}" data-key="percent" class="form-control" min="0.01" max="100" step="any" placeholder=" " value="${r.percent}"></div>
      <div class="form-group"><label for="fs-id-${i}">آخر موعد للسداد</label><input type="date" id="fs-id-${i}" data-key="due_date" class="form-control" value="${r.due_date || ''}"></div>
      <button type="button" class="btn btn-sm btn-danger" data-remove="${i}" ${rows.length === 1 ? 'disabled' : ''} title="حذف الدفعة" aria-label="حذف الدفعة">${icon('trash-can')}</button></div>`).join('');
    $('fs-add').disabled = rows.length >= 12;
    this.showTotal();
  }

  readInstallments() {
    return [...document.querySelectorAll('[data-installment]')].map(row =>
      Object.fromEntries([...row.querySelectorAll('[data-key]')].map(el => [el.dataset.key, el.value.trim()])));
  }

  total() { return Math.round(this.readInstallments().reduce((t, r) => t + Number(r.percent), 0) * 1e6) / 1e6; }

  showTotal() {
    const total = this.total();
    $('fs-total').className = total === 100 ? 'txt-success' : 'txt-danger';
    $('fs-total').textContent = `مجموع النسب ${total}%${total === 100 ? '' : ' — يجب أن يكون 100%'}`;
  }

  /** يقسم الرسوم بالتساوي ويوزع المواعيد على السنة الدراسية */
  split(count) {
    const start = $('fs-start').value, end = $('fs-end').value;
    if (!start || !end || end <= start) return toast('حدد بداية السنة ونهايتها أولاً', 'warning');
    const days = dayNum(end) - dayNum(start), part = Math.floor(1e8 / count) / 1e6;
    this.setInstallments(Array.from({ length: count }, (_, i) => ({
      name: count === 1 ? 'دفعة واحدة' : '', percent: i < count - 1 ? part : Math.round((100 - part * (count - 1)) * 1e6) / 1e6,
      due_date: toISO(addDays(parseISO(start), Math.round(days * i / count)))
    })));
  }

  // ---------------- الحفظ ----------------
  async save() {
    const installments = this.readInstallments().map(r => ({ ...r, percent: Number(r.percent) }));
    const plans = [...document.querySelectorAll('#fs-grades [data-grade]')].filter(i => i.value !== '').map(i => ({ grade_level_id: Number(i.dataset.grade), amount: Number(i.value) }));
    const start = $('fs-start').value, end = $('fs-end').value;
    const problem = !$('fs-name').value.trim() || !start || !end ? 'أكمل اسم السنة وتاريخيها' : end <= start ? 'نهاية السنة قبل بدايتها'
      : !plans.length ? 'اكتب رسوم صف واحد على الأقل' : installments.some(i => !i.name || !i.due_date || !(i.percent > 0)) ? 'أكمل بيانات كل دفعة'
        : installments.some((i, n) => n && i.due_date < installments[n - 1].due_date) ? 'رتّب مواعيد الدفعات من الأقدم للأحدث'
          : this.total() !== 100 ? 'مجموع نسب الدفعات يجب أن يكون 100%' : '';
    if (problem) return toast(problem, 'warning');
    const changed = this.year && plans.some(p => {
      const old = this.plans.find(x => x.year_id === this.year.id && x.grade_level_id === p.grade_level_id);
      return old && Number(old.amount) !== p.amount;
    });
    if (changed && !await confirmDialog('تغيير رسوم سنة قائمة؟', `المطلوب والمتبقي يتغير فوراً على كل طلاب الصفوف التي عدّلتها في ${this.year.name}. المدفوعات المسجلة لا تتغير.`, 'نعم، غيّرها')) return;

    loadingDialog('جاري الحفظ وتجهيز حسابات الطلاب...');
    try {
      const id = await callRpc('save_fee_setup', {
        p_year_id: this.year?.id ?? null, p_name: $('fs-name').value, p_start: start, p_end: end, p_is_current: $('fs-current').checked,
        p_currency: $('fs-currency').value.trim() || 'ر.س', p_plans: plans, p_installments: installments
      });
      await this.page.loadYears(id);
      await closeDialog();
      toast('تم حفظ إعدادات الرسوم', 'success');
    } catch (e) { await closeDialog(); showError('تعذّر حفظ الإعدادات', e); }
  }
}
