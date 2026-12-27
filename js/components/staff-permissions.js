// staff-permissions.js — صلاحيات يمنحها المدير لكل موظف بالاسم (جدول user_permissions)
// new StaffPermissions('root-id')            كل الصلاحيات المتاحة للمؤسسة
// new StaffPermissions('root-id', ['fees'])  صلاحيات محددة

const STAFF_PERMISSIONS = {
  followup:        ['user-check', 'متابعة المعلمين'],
  attendance_view: ['eye', 'الاطلاع على رصد المعلم (بدون تعديل)'],
  fees:            ['coins', 'المصروفات وتسجيل السداد'],
  whatsapp:        ['paper-plane', 'الإرسال بالواتساب']
};

class StaffPermissions {
  constructor(rootId, only = Object.keys(STAFF_PERMISSIONS)) {
    this.root = $(rootId);
    // ما أوقفه المطوّر عن المؤسسة لا يظهر أصلاً
    this.permissions = only.filter(can);
    this.root.addEventListener('change', (e) => this.set(e.target));
  }

  static allowed() { return ['developer', 'admin'].includes(Access.profile.role); }

  async load() {
    const [staff, grants] = await Promise.all([
      _supabase.from('profiles').select('id, full_name, email').eq('role', 'employee').order('full_name'),
      _supabase.from('user_permissions').select('user_id, permission')
    ]);
    const error = staff.error || grants.error;
    if (error) { this.root.innerHTML = errorHint(error); return; }
    if (!staff.data.length) { this.root.innerHTML = emptyState('users', 'لا يوجد موظفون بعد — أضفهم من تبويب «الموظفون»'); return; }
    const granted = new Set(grants.data.map(g => `${g.user_id}|${g.permission}`));
    this.root.innerHTML = `<table class="data-table perm-table">
      <thead><tr><th>الموظف</th>${this.permissions.map(p => `<th class="num">${icon(STAFF_PERMISSIONS[p][0])} ${STAFF_PERMISSIONS[p][1]}</th>`).join('')}</tr></thead>
      <tbody>${staff.data.map(s => `<tr>
        <td><b>${esc(s.full_name)}</b> <small class="muted row-sub"><bdi dir="ltr">${esc(s.email || '')}</bdi></small></td>
        ${this.permissions.map(p => `<td class="num"><label class="switch"><input type="checkbox" data-user="${s.id}" data-permission="${p}"
          ${granted.has(`${s.id}|${p}`) ? 'checked' : ''} aria-label="${STAFF_PERMISSIONS[p][1]} — ${esc(s.full_name)}"><span></span></label></td>`).join('')}
      </tr>`).join('')}</tbody></table>`;
  }

  async set(box) {
    const row = { user_id: box.dataset.user, permission: box.dataset.permission };
    box.disabled = true;
    const grants = _supabase.from('user_permissions');
    const { error } = await (box.checked ? grants.insert(row) : grants.delete().match(row));
    box.disabled = false;
    if (error) { box.checked = !box.checked; return showError('فشل تعديل الصلاحية', error); }
    toast(box.checked ? 'تم تفعيل الصلاحية' : 'تم إيقاف الصلاحية', 'success');
  }
}
