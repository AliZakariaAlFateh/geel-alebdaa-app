// fees.js — المصروفات الدراسية: حسابات الطلاب والسداد، السندات، التقارير، والإعدادات
// كل الأرصدة تُحسب في قاعدة البيانات (fee_balances) حتى تتطابق كل الشاشات والتقارير.

const PAY_METHODS = { cash: 'نقداً', card: 'شبكة / بطاقة', transfer: 'تحويل بنكي', cheque: 'شيك' };
const FEE_STATES = {
  paid:    { name: 'سدد بالكامل',        badge: 'success' },
  partial: { name: 'سدد جزءاً',          badge: 'info' },
  overdue: { name: 'متأخر عن السداد',    badge: 'danger' },
  none:    { name: 'لم يسدد بعد',        badge: 'warning' },
  no_plan: { name: 'لم تُحدد رسوم الصف', badge: 'partial' }
};
const feeState = (a) => (!a.has_plan && !a.net ? 'no_plan' : !a.remaining ? 'paid' : a.overdue ? 'overdue' : a.paid ? 'partial' : 'none');
const money = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const sumOf = (rows, key) => Math.round(rows.reduce((t, r) => t + Number(r[key] || 0), 0) * 100) / 100;
const statCard = (cls, iconName, value, label) => `<div class="stat ${cls}"><div class="stat-icon">${icon(iconName)}</div>
  <div><div class="stat-value">${value}</div><div class="stat-label">${label}</div></div></div>`;

class FeesPage {
  async init() {
    if (!await openPage()) return;
    this.isManager = ['developer', 'admin'].includes(Access.profile.role);
    document.querySelector('[data-tab=setup]').hidden = !this.isManager;
    document.querySelectorAll('.tab-btn').forEach(b => { b.onclick = () => this.switchTab(b.dataset.tab); });
    this.createTables();
    this.reports = new FeesReports(this);
    if (this.isManager) this.setup = new FeesSetup(this);
    $('fee-year').onchange = () => this.load();
    await this.loadYears();
  }

  switchTab(name) {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.dataset.panel === name));
  }

  get year() { return this.years.find(y => String(y.id) === $('fee-year').value) || null; }
  get currency() { return this.year?.currency || ''; }

  async loadYears(selectId) {
    const { data, error } = await _supabase.from('school_years').select('*').order('start_date', { ascending: false });
    if (error) throw error;
    this.years = data;
    fillSelect($('fee-year'), data.map(y => ({ id: y.id, name: `${y.name}${y.is_current ? ' (الحالية)' : ''}` })), { placeholder: 'اختر السنة الدراسية' });
    $('fee-year').value = selectId ?? (data.find(y => y.is_current) || data[0])?.id ?? '';
    $('fee-empty').hidden = data.length > 0;
    $('fee-empty').innerHTML = `${icon('circle-info')} ${this.isManager
      ? 'ابدأ من تبويب «إعدادات الرسوم»: أضف السنة الدراسية ورسوم كل صف والدفعات، فتظهر حسابات كل الطلاب تلقائياً.'
      : 'لم تُضف السنة الدراسية ورسومها بعد — يضيفها المدير من إعدادات الرسوم.'}`;
    if (!data.length && this.isManager) this.switchTab('setup');
    await Promise.all([this.load(), this.setup?.load()]);
  }

  async load() {
    if (!this.year) {
      [this.accountsTable, this.receiptsTable].forEach(t => t.message(emptyState('coins', 'لا توجد سنة دراسية بعد')));
      $('fee-stats').innerHTML = '';
      return this.reports.render([], [], []);
    }
    const year = this.year.id;
    const token = this.token = Symbol('load');
    try {
      const [accounts, payments, installments] = await Promise.all([
        callRpc('get_fee_accounts', { p_year_id: year }), callRpc('get_fee_payments', { p_year_id: year }),
        _supabase.from('fee_installments').select('*').eq('year_id', year).order('number')
      ]);
      if (installments.error) throw installments.error;
      if (token !== this.token) return;   // اختار سنة أخرى أثناء التحميل
      this.accounts = accounts.map(a => ({ ...a, state: feeState(a), class_path: [a.grade_name, a.class_name].filter(Boolean).join(' / ') }));
      this.payments = payments;
      this.accountsTable.config.title = `المصروفات الدراسية ${this.year.name}`;
      this.receiptsTable.config.title = `سندات القبض ${this.year.name}`;
      this.renderStats();
      this.accountsTable.setRows(this.accounts);
      this.showReceipts();
      this.reports.render(this.accounts, payments, installments.data);
    } catch (e) { this.accountsTable.message(errorHint(e)); }
  }

  renderStats() {
    const net = sumOf(this.accounts, 'net'), paid = sumOf(this.accounts, 'paid');
    const late = this.accounts.filter(a => a.overdue);
    $('fee-stats').innerHTML = statCard('is-info', 'user-graduate', this.accounts.length, 'طالب')
      + statCard('', 'file-invoice-dollar', money(net), `المطلوب (${esc(this.currency)})`)
      + statCard('is-success', 'circle-check', money(paid), `المحصّل${net ? ` — ${Math.round(paid / net * 100)}%` : ''}`)
      + statCard('is-warning', 'hourglass-half', money(sumOf(this.accounts, 'remaining')), 'المتبقي')
      + statCard('is-danger', 'triangle-exclamation', money(sumOf(late, 'overdue')), `متأخر على ${late.length} طالب`);
  }

  // ---------------- الجداول ----------------
  createTables() {
    const unique = (rows, id, name) => () => [...new Map((this[rows] || []).filter(r => r[id]).map(r => [r[id], { id: r[id], name: name(r) }])).values()];
    const amount = (key, cls = '') => ({ num: true, value: r => Number(r[key]), html: r => (Number(r[key]) ? `<b class="${cls}">${money(r[key])}</b>` : '<span class="muted">0</span>') });
    const total = (rows, key, label) => `${label}: <b>${money(sumOf(rows, key))}</b>`;

    this.accountsTable = new DataTable('fee-accounts', {
      name: 'fee', title: 'المصروفات الدراسية', search: 'بحث بالطالب أو الجوال', pageSize: 25, empty: ['coins', 'لا يوجد طلاب في هذه السنة'],
      columns: [
        { label: 'الطالب', value: r => r.student_name, html: r => `<b>${esc(r.student_name)}</b>${r.is_active ? '' : ' <span class="badge">غير مفعّل</span>'}` },
        { label: 'الصف والفصل', value: r => r.class_path },
        { label: 'جوال ولي الأمر', value: r => r.guardian_phone, screen: false },
        { label: 'الرسوم', value: r => Number(r.base) + Number(r.extra), num: true, screen: false },
        { label: 'الخصم', ...amount('discount'), screen: false },
        { label: 'المطلوب', num: true, value: r => Number(r.net), html: r => `<b>${money(r.net)}</b>${r.discount ? `<small class="muted row-sub">خصم ${money(r.discount)}</small>` : ''}` },
        { label: 'المدفوع', ...amount('paid', 'txt-success') },
        { label: 'المتبقي', ...amount('remaining') },
        { label: 'متأخر', ...amount('overdue', 'txt-danger') },
        { label: 'من سنوات سابقة', ...amount('previous_due', 'txt-danger') },
        { label: 'الحالة', value: r => FEE_STATES[r.state].name, html: r => `<span class="badge badge-${FEE_STATES[r.state].badge}">${FEE_STATES[r.state].name}</span>` }
      ],
      filters: [
        { key: 'stage', label: 'المرحلة', options: unique('accounts', 'stage_id', r => r.stage_name), test: (r, v) => String(r.stage_id) === v },
        { key: 'grade', label: 'الصف', options: unique('accounts', 'grade_id', r => r.grade_name), test: (r, v) => String(r.grade_id) === v },
        { key: 'class', label: 'الفصل', options: unique('accounts', 'class_id', r => r.class_path), test: (r, v) => String(r.class_id) === v },
        { key: 'state', label: 'الحالة', options: () => Object.entries(FEE_STATES).map(([id, s]) => ({ id, name: s.name })), test: (r, v) => r.state === v }
      ],
      summary: rows => [total(rows, 'net', 'المطلوب'), total(rows, 'paid', 'المدفوع'), total(rows, 'remaining', 'المتبقي'), total(rows, 'overdue', 'المتأخر')],
      actions: r => (r.remaining ? `<button type="button" class="btn btn-sm" data-pay="${r.fee_id}">${icon('hand-holding-dollar')} سداد</button>` : '')
        + `<button type="button" class="btn btn-sm btn-secondary" data-statement="${r.fee_id}">${icon('file-lines')} كشف حساب</button>`
    });
    $('fee-accounts').addEventListener('click', (e) => {
      const { pay, statement } = e.target.closest('button')?.dataset || {};
      if (pay) this.openPayment(pay);
      if (statement) this.openStatement(statement);
    });

    this.receiptsTable = new DataTable('fee-receipts', {
      name: 'rec', title: 'سندات القبض', search: 'بحث برقم السند أو الطالب', pageSize: 25, empty: ['receipt', 'لا توجد سندات في هذه الفترة'],
      columns: [
        { label: 'رقم السند', value: r => r.id, html: r => `<b>${r.id}</b>` },
        { label: 'التاريخ', value: r => r.paid_on, html: r => `${fmtShort(parseISO(r.paid_on))}<small class="muted row-sub">${fmtHijriShort(parseISO(r.paid_on))}</small>` },
        { label: 'الطالب', value: r => r.student_name },
        { label: 'الصف والفصل', value: r => r.class_name },
        { label: 'المبلغ', value: r => Number(r.amount), num: true, html: r => `<b class="${r.voided ? 'txt-void' : ''}">${money(r.amount)}</b>` },
        { label: 'الطريقة', value: r => PAY_METHODS[r.method], html: r => `${PAY_METHODS[r.method]}${r.reference ? `<small class="muted row-sub">${esc(r.reference)}</small>` : ''}` },
        { label: 'استلمها', value: r => r.collector },
        { label: 'الحالة', value: r => (r.voided ? `ملغى: ${r.void_reason}` : 'سليم'),
          html: r => (r.voided ? `<span class="badge badge-danger">ملغى</span><small class="muted row-sub">${esc(r.void_reason)}</small>` : '<span class="badge badge-success">سليم</span>') }
      ],
      filters: [
        { key: 'method', label: 'طريقة السداد', options: () => Object.entries(PAY_METHODS).map(([id, name]) => ({ id, name })), test: (r, v) => r.method === v },
        { key: 'class', label: 'الفصل', options: unique('payments', 'class_id', r => r.class_name), test: (r, v) => String(r.class_id) === v },
        { key: 'collector', label: 'استلمها', options: unique('payments', 'collector', r => r.collector), test: (r, v) => r.collector === v },
        { key: 'state', label: 'الحالة', options: () => [{ id: 'ok', name: 'سليم' }, { id: 'void', name: 'ملغى' }], test: (r, v) => r.voided === (v === 'void') }
      ],
      summary: rows => [total(rows.filter(r => !r.voided), 'amount', 'مجموع السندات السليمة')],
      actions: r => `<button type="button" class="btn btn-sm btn-secondary" data-receipt="${r.id}">${icon('print')} طباعة</button>`
        + (this.isManager && !r.voided ? `<button type="button" class="btn btn-sm btn-danger" data-void="${r.id}">${icon('ban')} إلغاء</button>` : '')
    });
    $('fee-receipts').addEventListener('click', (e) => {
      const { receipt, void: voidId } = e.target.closest('button')?.dataset || {};
      if (receipt) this.printReceipt(receipt);
      if (voidId) this.voidPayment(voidId);
    });
    ['rec-from', 'rec-to'].forEach(id => { $(id).onchange = () => this.showReceipts(); });
  }

  showReceipts() {
    const from = $('rec-from').value, to = $('rec-to').value;
    this.receiptsTable.setRows(this.payments.filter(p => (!from || p.paid_on >= from) && (!to || p.paid_on <= to)));
  }

  // ---------------- السداد ----------------
  async statement(feeId) {
    try { return await callRpc('get_fee_statement', { p_fee_id: feeId }); } catch (e) { showError('تعذّر فتح حساب الطالب', e); return null; }
  }

  async openPayment(feeId) {
    const s = await this.statement(feeId);
    if (!s) return;
    // اقتراحات جاهزة: باقي كل دفعة بالترتيب، ثم كل المتبقي
    const open = s.installments.map(i => ({ name: i.name, amount: Math.round((i.amount - i.paid) * 100) / 100 })).filter(i => i.amount > 0);
    const quick = [open[0], open.length > 1 && { name: 'كل المتبقي', amount: s.remaining }].filter(Boolean);
    const { value } = await Swal2.fire({
      title: `سداد — ${esc(s.student_name)}`, width: 520, customClass: { popup: 'swal-rtl' },
      html: `<p class="muted">${esc(s.class_name)} • المتبقي <b>${money(s.remaining)} ${esc(s.currency)}</b></p>
        <div class="chips" style="margin-bottom:16px;">${quick.map(q => `<button type="button" class="chip chip-btn" data-amount="${q.amount}">${esc(q.name)}: ${money(q.amount)}</button>`).join('')}</div>
        <div class="grid-2">
          <div class="form-group"><label for="pay-amount">المبلغ (${esc(s.currency)})</label><input type="number" id="pay-amount" class="form-control" min="0.01" step="0.01" placeholder=" " value="${quick[0]?.amount ?? ''}"></div>
          <div class="form-group"><label for="pay-date">تاريخ السداد</label><input type="date" id="pay-date" class="form-control" value="${todayISO()}" max="${todayISO()}"></div>
          <div class="form-group"><label for="pay-method">طريقة السداد</label><select id="pay-method" class="form-control">${Object.entries(PAY_METHODS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
          <div class="form-group"><label for="pay-ref">رقم العملية / الشيك</label><input type="text" id="pay-ref" class="form-control" maxlength="100" placeholder=" "></div>
        </div>
        <div class="form-group"><label for="pay-note">ملاحظة</label><input type="text" id="pay-note" class="form-control" maxlength="300" placeholder=" "></div>`,
      showCancelButton: true, confirmButtonText: `${icon('floppy-disk')} تسجيل السداد`, cancelButtonText: 'إلغاء', confirmButtonColor: BRAND, cancelButtonColor: '#64748b',
      didOpen: (popup) => popup.querySelectorAll('[data-amount]').forEach(b => { b.onclick = () => { $('pay-amount').value = b.dataset.amount; }; }),
      preConfirm: () => {
        const amount = Number($('pay-amount').value), date = $('pay-date').value;
        const problem = !(amount > 0) ? 'اكتب المبلغ' : amount > s.remaining ? `المبلغ أكبر من المتبقي (${money(s.remaining)})`
          : !date || date > todayISO() ? 'اختر تاريخاً صحيحاً' : $('pay-method').value === 'cheque' && !$('pay-ref').value.trim() ? 'اكتب رقم الشيك' : '';
        if (problem) { Swal2.showValidationMessage(problem); return false; }
        return { p_fee_id: s.fee_id, p_amount: amount, p_paid_on: date, p_paid_on_hijri: hijriISO(parseISO(date)),
          p_method: $('pay-method').value, p_reference: $('pay-ref').value, p_note: $('pay-note').value };
      }
    });
    if (!value) return;
    loadingDialog('جاري تسجيل السداد...');
    let id;
    try { id = await callRpc('record_fee_payment', value); } catch (e) { await closeDialog(); return showError('لم يُسجل السداد', e); }
    await this.load();
    await closeDialog();
    const { isConfirmed } = await Swal2.fire({
      icon: 'success', title: `تم تسجيل السند رقم ${id}`, html: `${esc(s.student_name)}<br><b>${money(value.p_amount)} ${esc(s.currency)}</b>`, customClass: { popup: 'swal-rtl' },
      showCancelButton: true, confirmButtonText: `${icon('print')} طباعة السند`, cancelButtonText: 'إغلاق', confirmButtonColor: BRAND, cancelButtonColor: '#64748b'
    });
    if (isConfirmed) this.printReceipt(id);
  }

  async voidPayment(id) {
    const p = this.payments.find(x => String(x.id) === String(id));
    const { value: reason } = await Swal2.fire({
      icon: 'warning', title: `إلغاء السند رقم ${p.id}؟`, customClass: { popup: 'swal-rtl' },
      html: `<p>${esc(p.student_name)} — <b>${money(p.amount)} ${esc(this.currency)}</b></p><p class="muted">يرجع المبلغ إلى المتبقي على الطالب، ويبقى السند في السجل كملغى مع السبب. لا يمكن التراجع.</p>
        <div class="form-group"><label for="void-reason">سبب الإلغاء</label><input type="text" id="void-reason" class="form-control" maxlength="300" placeholder=" "></div>`,
      showCancelButton: true, confirmButtonText: 'إلغاء السند', cancelButtonText: 'رجوع', confirmButtonColor: '#ef4444', cancelButtonColor: '#64748b',
      preConfirm: () => $('void-reason').value.trim() || (Swal2.showValidationMessage('اكتب سبب الإلغاء'), false)
    });
    if (!reason) return;
    try { await callRpc('void_fee_payment', { p_payment_id: p.id, p_reason: reason }); } catch (e) { return showError('تعذّر إلغاء السند', e); }
    toast('تم إلغاء السند', 'success');
    await this.load();
  }

  async printReceipt(id) {
    const p = this.payments.find(x => String(x.id) === String(id));
    const s = p && await this.statement(p.fee_id);
    if (!s) return;
    const row = (k, v) => `<tr><th>${k}</th><td><bdi>${esc(v)}</bdi></td></tr>`;
    await safePrint(reportSheet({
      title: `سند قبض رقم ${p.id}${p.voided ? ' (ملغى)' : ''}`, meta: [['السنة الدراسية', s.year_name]],
      table: `<table class="data-table receipt-table"><tbody>
        ${row('الطالب', s.student_name)}${row('الصف والفصل', p.class_name)}${row('المبلغ المستلم', `${money(p.amount)} ${s.currency}`)}
        ${row('تاريخ السداد', fmtBoth(parseISO(p.paid_on)))}${row('طريقة السداد', PAY_METHODS[p.method] + (p.reference ? ` — ${p.reference}` : ''))}
        ${row('استلمها', p.collector || '—')}${p.note ? row('ملاحظة', p.note) : ''}${p.voided ? row('سبب الإلغاء', p.void_reason) : ''}
        ${row('إجمالي المدفوع / المطلوب', `${money(s.paid)} / ${money(s.net)} ${s.currency}`)}${row('المتبقي حتى تاريخ الطباعة', `${money(s.remaining)} ${s.currency}`)}
      </tbody></table>`
    }), { title: `سند قبض ${p.id} ${p.student_name}`, margin: '12mm', allowed: true });
  }

  // ---------------- كشف الحساب ----------------
  statementTables(s) {
    const installments = `<table class="data-table"><thead><tr><th>الدفعة</th><th>الاستحقاق</th><th class="num">المبلغ</th><th class="num">المسدد</th><th>الحالة</th></tr></thead>
      <tbody>${s.installments.map(i => {
        const [text, badge] = i.paid >= i.amount ? ['مسددة', 'success'] : i.due_date < todayISO() ? ['متأخرة', 'danger'] : i.paid ? ['جزء منها', 'info'] : ['لم تحن بعد', 'partial'];
        return `<tr><td>${esc(i.name)}</td><td>${fmtBoth(parseISO(i.due_date))}</td><td class="num">${money(i.amount)}</td><td class="num">${money(i.paid)}</td><td><span class="badge badge-${badge}">${text}</span></td></tr>`;
      }).join('')}</tbody></table>`;
    const payments = s.payments.length ? `<table class="data-table"><thead><tr><th>السند</th><th>التاريخ</th><th class="num">المبلغ</th><th>الطريقة</th><th>استلمها</th></tr></thead>
      <tbody>${s.payments.map(p => `<tr><td>${p.id}</td><td>${fmtGregorian(parseISO(p.paid_on))}</td><td class="num ${p.voided ? 'txt-void' : ''}">${money(p.amount)}</td>
        <td>${p.voided ? `<span class="txt-danger">ملغى: ${esc(p.void_reason)}</span>` : PAY_METHODS[p.method] + (p.reference ? ` — ${esc(p.reference)}` : '')}</td><td>${esc(p.collector || '—')}</td></tr>`).join('')}</tbody></table>`
      : '<p class="muted">لا توجد مدفوعات بعد.</p>';
    const debts = s.previous.map(d => `<p class="hint">${icon('triangle-exclamation')} متبقٍ من ${esc(d.year_name)}: <b>${money(d.remaining)} ${esc(s.currency)}</b></p>`).join('');
    return { installments, payments, debts };
  }

  async openStatement(feeId) {
    const s = await this.statement(feeId);
    if (!s) return;
    const { installments, payments, debts } = this.statementTables(s);
    const line = (label, value, note) => `<div class="fee-line"><span>${label}${note ? ` <small class="muted">(${esc(note)})</small>` : ''}</span><b>${value}</b></div>`;
    Swal2.fire({
      title: esc(s.student_name), width: 820, showConfirmButton: false, showCloseButton: true, customClass: { popup: 'swal-rtl' },
      html: `<p class="muted">${esc(s.class_name)} • ${esc(s.year_name)} • ${esc(s.currency)}</p>${debts}
        <div class="fee-lines">${line('رسوم الصف', money(s.base))}${s.extra ? line('رسوم إضافية', `+ ${money(s.extra)}`, s.extra_note) : ''}
          ${s.discount ? line('خصم', `− ${money(s.discount)}`, s.discount_reason) : ''}${line('المطلوب', money(s.net))}${line('المدفوع', money(s.paid))}
          ${line('المتبقي', money(s.remaining))}${s.credit ? line('رصيد زائد للطالب', money(s.credit)) : ''}</div>
        <h4 class="card-section">الدفعات</h4><div class="table-scroll">${installments}</div>
        <h4 class="card-section">المدفوعات</h4><div class="table-scroll">${payments}</div>
        <div class="row-actions" style="margin-top:16px; justify-content:center;">
          ${s.remaining ? `<button type="button" class="btn btn-sm" id="st-pay">${icon('hand-holding-dollar')} سداد</button>` : ''}
          <button type="button" class="btn btn-sm btn-secondary" id="st-print">${icon('print')} طباعة الكشف</button>
          ${this.isManager ? `<button type="button" class="btn btn-sm btn-warning" id="st-adjust">${icon('percent')} خصم / رسوم إضافية</button>` : ''}
          ${can('whatsapp') && s.guardian_phone && s.remaining ? `<button type="button" class="btn btn-sm btn-secondary" id="st-remind">${icon('paper-plane')} تذكير ولي الأمر</button>` : ''}
        </div>`,
      didOpen: () => {
        const on = (id, fn) => { if ($(id)) $(id).onclick = fn; };
        on('st-pay', () => this.openPayment(feeId));
        on('st-print', () => this.printStatement(s));
        on('st-adjust', () => this.adjust(s));
        on('st-remind', () => WhatsApp.open(s.guardian_phone, this.reminderText(s)));
      }
    });
  }

  reminderText(s) {
    const next = s.installments.find(i => i.paid < i.amount);
    return `السلام عليكم ورحمة الله وبركاته\nولي أمر الطالب: ${s.student_name}\n`
      + `نود تذكيركم بالمتبقي من المصروفات الدراسية (${s.year_name}): ${money(s.remaining)} ${s.currency}.\n`
      + (s.overdue ? `المستحق الآن: ${money(s.overdue)} ${s.currency}.\n` : next ? `موعد ${next.name}: ${fmtBoth(parseISO(next.due_date))}.\n` : '')
      + `مع الشكر والتقدير — ${Brand.name}`;
  }

  printStatement(s) {
    const { installments, payments, debts } = this.statementTables(s);
    return safePrint(reportSheet({
      title: 'كشف حساب المصروفات الدراسية',
      meta: [['الطالب', s.student_name], ['الصف والفصل', s.class_name], ['السنة الدراسية', s.year_name], ['رسوم الصف', money(s.base)],
        ...(s.extra ? [['رسوم إضافية', `${money(s.extra)} (${s.extra_note})`]] : []), ...(s.discount ? [['الخصم', `${money(s.discount)} (${s.discount_reason})`]] : []),
        ['المطلوب', `${money(s.net)} ${s.currency}`], ['المدفوع', money(s.paid)], ['المتبقي', money(s.remaining)]],
      table: `${debts}<h3>الدفعات</h3>${installments}<h3>المدفوعات</h3>${payments}`
    }), { title: `كشف حساب ${s.student_name}`, margin: '12mm', allowed: true });
  }

  async adjust(s) {
    const field = (id, label, type, value) => `<div class="form-group"><label for="${id}">${label}</label>
      <input type="${type}" id="${id}" class="form-control" placeholder=" " value="${esc(value ?? '')}" ${type === 'number' ? 'min="0" step="0.01"' : 'maxlength="200"'}></div>`;
    const { value } = await Swal2.fire({
      title: `خصم ورسوم إضافية — ${esc(s.student_name)}`, customClass: { popup: 'swal-rtl' },
      html: `<p class="muted">رسوم الصف ${money(s.base)} ${esc(s.currency)}</p><div class="grid-2">
        ${field('adj-discount', 'الخصم', 'number', s.discount)}${field('adj-reason', 'سبب الخصم (أخوة، منحة...)', 'text', s.discount_reason)}
        ${field('adj-extra', 'رسوم إضافية', 'number', s.extra)}${field('adj-note', 'بيانها (نقل، كتب، زي...)', 'text', s.extra_note)}</div>`,
      showCancelButton: true, confirmButtonText: `${icon('floppy-disk')} حفظ`, cancelButtonText: 'إلغاء', confirmButtonColor: BRAND, cancelButtonColor: '#64748b',
      preConfirm: () => {
        const row = { p_fee_id: s.fee_id, p_extra: Number($('adj-extra').value), p_extra_note: $('adj-note').value, p_discount: Number($('adj-discount').value), p_discount_reason: $('adj-reason').value };
        const problem = row.p_extra < 0 || row.p_discount < 0 ? 'المبلغ لا يكون سالباً' : row.p_discount && !row.p_discount_reason.trim() ? 'اكتب سبب الخصم'
          : row.p_extra && !row.p_extra_note.trim() ? 'اكتب بيان الرسوم الإضافية' : '';
        if (problem) { Swal2.showValidationMessage(problem); return false; }
        return row;
      }
    });
    if (!value) return;
    try { await callRpc('update_student_fee', value); } catch (e) { return showError('تعذّر الحفظ', e); }
    toast('تم تحديث حساب الطالب', 'success');
    await this.load();
  }
}
