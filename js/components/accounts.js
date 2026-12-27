// accounts.js — حسابات المدير والموظفين والمدرسين: الإنشاء، الجدول، الإيقاف (مشترك بين لوحة التحكم وصفحة المطوّر)

/** ينشئ حساباً ثم يفعّله بدوره. كل حساب جديد يبدأ موقوفاً في قاعدة البيانات حتى تفعّله الإدارة. */
async function createAccount({ full_name, email, password, role, phone = null, is_owner = false }) {
  const { data, error } = await _signupClient.auth.signUp({ email, password, options: { data: { full_name } } });
  if (error) throw /already registered/i.test(error.message) ? new Error('هذا البريد مسجل من قبل') : error;
  // Supabase يرجع مستخدماً وهمياً بلا هويات لو البريد مسجل وتأكيد البريد مفعّل
  if (!data.user || data.user.identities?.length === 0) throw new Error('هذا البريد مسجل من قبل');
  const values = { role, phone, is_active: true, ...(is_owner && { is_owner }) };
  const { error: roleErr } = await _supabase.from('profiles').update(values).eq('id', data.user.id).select('id').single();
  if (roleErr) throw new Error(`تم إنشاء الحساب لكنه غير مفعّل: ${roleErr.message}`);
}

function randomPassword() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  return [...crypto.getRandomValues(new Uint32Array(12))].map(n => chars[n % chars.length]).join('') + '@7';
}

function showCredentials({ full_name, email, password }, title = 'تم إنشاء الحساب') {
  return Swal2.fire({
    icon: 'success', title, confirmButtonText: 'تم', confirmButtonColor: BRAND, customClass: { popup: 'swal-rtl' },
    html: `<p><b>الاسم:</b> ${esc(full_name)}</p><p><b>البريد:</b> <bdi dir="ltr">${esc(email)}</bdi></p>
      <p><b>كلمة المرور:</b> <code dir="ltr">${esc(password)}</code></p>`
  });
}

class AccountsTable {
  static ROLES = ['admin', 'employee', 'teacher'];

  constructor(rootId, { name, title, onChange }) {
    this.onChange = onChange;
    this.accounts = [];
    this.table = new DataTable(rootId, {
      name, title, search: 'بحث بالاسم أو البريد أو الجوال', empty: ['users', 'لا توجد حسابات بعد'],
      columns: [
        { label: 'الاسم', value: a => a.full_name,
          html: a => `<b>${esc(a.full_name)}</b>${a.is_owner ? ` <span class="badge badge-gold">${icon('crown')} صاحب المنصة</span>` : ''}` },
        { label: 'البريد', value: a => a.email, html: a => `<bdi dir="ltr">${esc(a.email || '')}</bdi>` },
        { label: 'الجوال', value: a => a.phone, html: a => Phone.html(a.phone) },
        { label: 'الدور', value: a => ROLE_LABELS[a.role] },
        { label: 'الحالة', value: a => AccountsTable.status(a).text,
          html: a => { const s = AccountsTable.status(a); return `<span class="badge badge-${s.badge}">${s.text}</span>`; } }
      ],
      filters: [
        { key: 'role', label: 'الدور', options: () => AccountsTable.ROLES.map(id => ({ id, name: ROLE_LABELS[id] })), test: (a, v) => a.role === v },
        { key: 'status', label: 'الحالة', options: () => [{ id: 'on', name: 'مفعّل' }, { id: 'off', name: 'موقوف' }],
          test: (a, v) => AccountsTable.isOn(a) === (v === 'on') }
      ],
      actions: a => this.actions(a)
    });
    $(rootId).addEventListener('click', (e) => {
      const btn = e.target.closest('[data-account]');
      if (btn) this[btn.dataset.do](this.accounts.find(a => a.id === btn.dataset.account));
    });
  }

  static isOn(a) { return a.is_active && !a.suspended_by_platform; }
  static status(a) {
    if (a.suspended_by_platform) return { text: 'موقوف من المزوّد', badge: 'danger' };
    return a.is_active ? { text: 'مفعّل', badge: 'success' } : { text: 'موقوف', badge: 'warning' };
  }
  /** نفس قواعد guard_profile_role في قاعدة البيانات */
  static canManage(a) {
    const me = Access.profile;
    if (isDeveloper()) return true;
    return a.id !== me.id && !a.is_owner && !a.suspended_by_platform && (a.role !== 'admin' || me.role === 'admin');
  }

  /** نفس قواعد reset_user_password في قاعدة البيانات */
  static canResetPassword(a) {
    return a.id !== Access.profile.id && ['developer', 'admin'].includes(Access.profile.role) && AccountsTable.canManage(a);
  }

  setRows(accounts) { this.accounts = accounts; this.table.setRows(accounts); }

  actions(a) {
    const btn = (action, cls, iconName, label) =>
      `<button type="button" class="btn btn-sm ${cls}" data-do="${action}" data-account="${a.id}">${icon(iconName)} ${label}</button>`;
    if (!AccountsTable.canManage(a)) return a.id === Access.profile.id ? btn('edit', 'btn-warning', 'pen', 'تعديل') : '<span class="muted">—</span>';
    return btn('edit', 'btn-warning', 'pen', 'تعديل')
      + (AccountsTable.canResetPassword(a) ? btn('resetPassword', 'btn-secondary', 'key', 'كلمة المرور') : '')
      + (AccountsTable.isOn(a) ? btn('toggle', 'btn-secondary', 'user-lock', 'إيقاف') : btn('toggle', 'btn-secondary', 'user-check', 'تفعيل'))
      + (isDeveloper() && a.role === 'admin' ? btn('toggleOwner', 'btn-secondary', 'crown', a.is_owner ? 'إلغاء الملكية' : 'صاحب المنصة') : '')
      + btn('remove', 'btn-danger', 'trash-can', 'حذف');
  }

  async edit(a) {
    const roles = AccountsTable.ROLES.filter(r => r !== 'admin' || Access.profile.role !== 'employee');
    await editItem({
      table: 'profiles', id: a.id, title: 'تعديل الحساب', onSaved: this.onChange,
      fields: [
        { key: 'full_name', label: 'الاسم', value: a.full_name },
        { key: 'phone', label: 'رقم الجوال', type: 'tel', value: a.phone },
        ...(AccountsTable.canManage(a) && !a.is_owner
          ? [{ key: 'role', label: 'الدور', type: 'select', value: a.role, options: roles.map(r => ({ value: r, label: ROLE_LABELS[r] })) }] : [])
      ]
    });
  }

  async resetPassword(a) {
    const { value: password } = await Swal2.fire({
      title: `كلمة مرور جديدة لـ ${esc(a.full_name)}`, customClass: { popup: 'swal-rtl' },
      html: `<p class="muted">اتركها كما هي أو اكتب غيرها (8 أحرف على الأقل). الكلمة القديمة تتوقف، ويحتاج صاحب الحساب للدخول من جديد.</p>
        <div class="form-group"><label for="reset-pass">كلمة المرور الجديدة</label>
          <input id="reset-pass" class="form-control" dir="ltr" autocomplete="off" placeholder=" " value="${randomPassword()}"></div>`,
      showCancelButton: true, confirmButtonText: `${icon('key')} تعيين`, cancelButtonText: 'إلغاء', confirmButtonColor: BRAND, cancelButtonColor: '#64748b',
      preConfirm: () => {
        const value = $('reset-pass').value.trim();
        if (value.length < 8) { Swal2.showValidationMessage('8 أحرف على الأقل'); return false; }
        return value;
      }
    });
    if (!password) return;
    try {
      await callRpc('reset_user_password', { p_user_id: a.id, p_password: password });
    } catch (e) { return showError('تعذّر تعيين كلمة المرور', e); }
    showCredentials({ ...a, password }, 'تم تعيين كلمة المرور');
  }

  async toggle(a) {
    const on = AccountsTable.isOn(a);
    if (on && !await confirmDialog(`إيقاف حساب ${a.full_name}؟`, 'لن يستطيع الدخول، ويتوقف فوراً لو كان داخل المنصة. بياناته تبقى محفوظة، وباقي الحسابات لا تتأثر.', 'نعم، أوقفه')) return;
    // إيقاف المطوّر لا تستطيع إدارة المدرسة إلغاءه
    const values = isDeveloper() ? { suspended_by_platform: on, ...(!on && { is_active: true }) } : { is_active: !on };
    await this.update(a, values, on ? 'تم إيقاف الحساب' : 'تم تفعيل الحساب');
  }

  async toggleOwner(a) {
    await this.update(a, { is_owner: !a.is_owner }, a.is_owner ? 'لم يعد صاحب المنصة' : 'أصبح صاحب المنصة');
  }

  async remove(a) {
    if (!await confirmDialog(`حذف حساب ${a.full_name}؟`, 'لو له درجات أو حصص مسجلة استخدم "إيقاف" بدلاً من الحذف.')) return;
    const { error } = await _supabase.from('profiles').delete().eq('id', a.id).select('id').single();
    if (error) return showError('فشل الحذف', error);
    toast('تم الحذف', 'success');
    await this.onChange();
  }

  async update(a, values, message) {
    const { error } = await _supabase.from('profiles').update(values).eq('id', a.id).select('id').single();
    if (error) return showError('فشل التعديل', error);
    toast(message, 'success');
    await this.onChange();
  }
}
