// developer.js — صفحة المطوّر (مزوّد المنصة): تشغيل المنصة وإيقافها، صاحب المنصة، وصلاحيات كل دور
// لا يراها غير المطوّر، وكل عملية هنا محمية في قاعدة البيانات أيضاً.

const PERMISSION_LABELS = {
  structure:    ['school', 'المراحل والصفوف والفصول والمواد'],
  accounts:     ['users', 'الموظفون والمدرسون'],
  assignments:  ['link', 'إسناد المواد والفصول'],
  students:     ['user-graduate', 'إضافة الطلاب وتعديلهم ونقلهم'],
  terms:        ['calendar-days', 'الترمات والحصص'],
  settings:     ['gear', 'معادلات الاحتساب والإعدادات'],
  grades:       ['pen-to-square', 'رصد الدرجات'],
  attendance:   ['clipboard-check', 'رصد الحضور والمشاركة والواجبات'],
  attendance_view: ['eye', 'الاطلاع على رصد المعلم بدون تعديل'],
  final:        ['file-signature', 'الاختبار النهائي ودرجاته (ميزة إضافية)'],
  evaluations:  ['star', 'التقييم الأسبوعي'],
  reports:      ['chart-line', 'تقارير الحضور والغياب'],
  followup:     ['user-check', 'متابعة المعلمين (رصد الغياب والمشاركة)'],
  fees:         ['coins', 'المصروفات الدراسية (ميزة إضافية)'],
  whatsapp:     ['paper-plane', 'الإرسال بالواتساب (ميزة إضافية)'],
  certificates: ['graduation-cap', 'الشهادات وطباعتها'],
  export:       ['file-export', 'التصدير والطباعة (Excel / PDF)']
};

class DeveloperPage {
  async init() {
    if (!await openPage()) return;
    Phone.defaultCountry = (await fetchSettings()).default_phone_country;
    this.accounts = new AccountsTable('dev-accounts', { name: 'dev-acc', title: 'كل الحسابات', onChange: () => this.loadAccounts() });
    $('platform-form').onsubmit = (e) => { e.preventDefault(); this.saveMessage(); };
    $('platform-toggle').onclick = () => this.togglePlatform();
    $('perm-save').onclick = () => this.savePermissions();
    this.bindOwnerForm();
    await Promise.all([this.loadPlatform(), this.loadPermissions(), this.loadAccounts(), this.loadStats(), this.loadVisits()]);
  }

  static async rows(query) { const { data, error } = await query; if (error) throw error; return data; }

  // ---------------- حالة المنصة ----------------
  async loadPlatform() {
    this.platform = await DeveloperPage.rows(_supabase.from('platform_settings').select('*').eq('id', 1).single());
    const on = this.platform.is_active;
    $('platform-state').innerHTML = `<span class="state-dot ${on ? 'is-on' : 'is-off'}">${icon('power-off')}</span>
      <div><b>${on ? 'المنصة تعمل' : 'المنصة متوقفة'}</b>
      <small>${on ? 'كل الحسابات المفعّلة تستطيع الدخول.' : 'لا يدخل أحد غيرك، وتظهر للجميع رسالة الإيقاف.'}</small></div>`;
    $('stop-message').value = this.platform.stop_message;
    $('platform-toggle').className = `btn ${on ? 'btn-danger' : ''}`;
    $('platform-toggle').innerHTML = on ? `${icon('power-off')} إيقاف المنصة` : `${icon('play')} تشغيل المنصة`;
  }

  async togglePlatform() {
    const on = this.platform.is_active;
    if (on && !await confirmDialog('إيقاف المنصة بالكامل؟', 'يتوقف الجميع فوراً: المدير والموظفون والمدرسون. البيانات تبقى محفوظة، وتعود كما هي عند التشغيل.', 'نعم، أوقفها')) return;
    await this.setPlatform(!on, on ? 'تم إيقاف المنصة' : 'تم تشغيل المنصة');
  }
  async saveMessage() { await this.setPlatform(this.platform.is_active, 'تم حفظ الرسالة'); }

  async setPlatform(active, message) {
    try {
      await callRpc('set_platform_status', { p_active: active, p_message: $('stop-message').value });
      await this.loadPlatform();
      toast(message, 'success');
    } catch (e) { showError('فشل التعديل', e); }
  }

  // ---------------- الحسابات ----------------
  async loadAccounts() {
    const all = await DeveloperPage.rows(_supabase.from('profiles').select('*').order('full_name'));
    const rank = (a) => (a.is_owner ? 0 : 1 + AccountsTable.ROLES.indexOf(a.role));
    const list = all.filter(a => a.role !== 'developer').sort((a, b) => rank(a) - rank(b));
    this.accounts.setRows(list);
    $('dv-owners').textContent = list.filter(a => a.is_owner).length;
    $('dv-accounts').textContent = list.length;
  }

  bindOwnerForm() {
    const phone = Phone.attach($('owner-phone'));
    $('owner-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const owner = {
        full_name: $('owner-name').value.trim(), email: $('owner-email').value.trim(),
        password: $('owner-password').value || randomPassword()
      };
      if (!owner.full_name || !owner.email) return toast('اكتب الاسم والبريد', 'warning');
      if (owner.password.length < 8) return toast('كلمة المرور 8 أحرف على الأقل', 'warning');
      if (!phone.isValid()) return toast('رقم الجوال غير صحيح للدولة المختارة', 'warning');
      loadingDialog('جاري إنشاء حساب صاحب المنصة...');
      try {
        await createAccount({ ...owner, phone: phone.value(), role: 'admin', is_owner: true });
        await closeDialog();
      } catch (err) { await closeDialog(); return showError('فشل الإنشاء', err); }
      e.target.reset();
      phone.clear();
      showCredentials(owner);
      await this.loadAccounts();
    });
  }

  // ---------------- الصلاحيات ----------------
  async loadPermissions() {
    const rows = await DeveloperPage.rows(_supabase.from('role_permissions').select('*'));
    const cell = (role, permission) => {
      const row = rows.find(r => r.role === role && r.permission === permission);
      if (role === 'employee' && STAFF_PERMISSIONS[permission]) return '<span class="muted" title="من لوحة التحكم ← صلاحيات الموظفين">يحددها المدير لكل موظف</span>';
      if (!row) return '<span class="muted" title="لا تنطبق على هذا الدور">—</span>';
      return `<label class="switch"><input type="checkbox" data-role="${role}" data-permission="${permission}" ${row.allowed ? 'checked' : ''}
        aria-label="${PERMISSION_LABELS[permission][1]} — ${ROLE_LABELS[role]}"><span></span></label>`;
    };
    $('perm-table').innerHTML = `<table class="data-table perm-table">
      <thead><tr><th>الصلاحية</th>${AccountsTable.ROLES.map(r => `<th class="num">${ROLE_LABELS[r]}</th>`).join('')}</tr></thead>
      <tbody>${Object.entries(PERMISSION_LABELS).map(([key, [iconName, label]]) =>
        `<tr><td>${icon(iconName, 'perm-icon')} ${label}</td>${AccountsTable.ROLES.map(r => `<td class="num">${cell(r, key)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }

  async savePermissions() {
    const rows = [...document.querySelectorAll('#perm-table input')].map(i => ({ role: i.dataset.role, permission: i.dataset.permission, allowed: i.checked }));
    const { error } = await _supabase.from('role_permissions').upsert(rows, { onConflict: 'role,permission' });
    if (error) return showError('فشل حفظ الصلاحيات', error);
    toast('تم حفظ الصلاحيات — تسري فوراً على كل المستخدمين', 'success');
  }

  // ---------------- الزوار ----------------
  async loadVisits() {
    const root = $('visit-stats');
    let v;
    try { v = await callRpc('get_visit_stats'); } catch (e) { root.innerHTML = errorHint(e); return; }
    const tile = (n, label) => `<div class="mini-stat"><b>${n}</b><span>${label}</span></div>`;
    const pageName = (key) => ({ login: 'تسجيل الدخول', 'shared-certificate': 'شهادة ولي الأمر' })[key] || PAGES.find(p => p.page === key)?.label || key;
    const table = (head, rows) => `<div class="table-scroll" style="max-height:300px;"><table class="data-table"><thead><tr><th>${head}</th><th class="num">زوار</th><th class="num">مشاهدات</th></tr></thead>
      <tbody>${rows.map(([name, r]) => `<tr><td>${name}</td><td class="num">${r.visitors}</td><td class="num">${r.views}</td></tr>`).join('')}</tbody></table></div>`;
    root.innerHTML = `<div class="mini-stats">${tile(v.today, 'زائر اليوم')}${tile(v.week, 'آخر 7 أيام')}${tile(v.month, 'آخر 30 يوماً')}${tile(v.total, 'كل الزوار')}${tile(v.views, 'كل المشاهدات')}</div>
      <p class="muted">الزائر = متصفح واحد، بدون حفظ أي بيانات شخصية. الجدولان لآخر 30 يوماً.</p>
      ${v.days.length ? `<div class="grid-2" style="align-items:start; gap:14px;">${table('اليوم', v.days.map(d => [dateCell(d.day, true), d]))}${table('الصفحة', v.pages.map(p => [esc(pageName(p.page)), p]))}</div>` : ''}`;
  }

  // ---------------- أرقام سريعة ----------------
  async loadStats() {
    const [students, errors] = await Promise.all([
      fetchAllRows(() => _supabase.from('students').select('id').order('id')),
      fetchAllRows(() => _supabase.from('error_logs').select('id').eq('resolved', false).order('id'))
    ]);
    $('dv-students').textContent = students.length;
    $('dv-errors').textContent = errors.length;
  }
}
