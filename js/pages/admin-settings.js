// admin-settings.js — إعدادات المؤسسة: معادلات الغياب والمشاركة + ربط نظام بصمة الوجه

const SETTINGS_FIELDS = ['absences_per_point', 'activities_per_point', 'late_absence_weight', 'excused_absence_weight', 'score_step', 'default_phone_country'];

class SettingsPanel {
  constructor() {
    this.canEdit = can('settings');
    fillSelect($('set-default_phone_country'), Phone.commonCountries.map(c => ({ id: c, name: Phone.countryName(c) })), { placeholder: 'اختر الدولة' });
    $('settings-form').addEventListener('submit', (e) => { e.preventDefault(); this.save(); });
    $('settings-form').addEventListener('input', () => this.preview());
    $('settings-form').querySelectorAll('input, select, button').forEach(el => { el.disabled = !this.canEdit; });
    $('settings-readonly').hidden = this.canEdit;
    this.canSync = ['developer', 'admin'].includes(Access.profile.role);
    $('face-sync-card').hidden = !this.canSync;
    $('face-key-btn').onclick = () => this.createKey();
  }

  async load() {
    try {
      const cfg = await fetchSettings();
      SETTINGS_FIELDS.forEach(k => { $(`set-${k}`).value = typeof cfg[k] === 'number' ? String(Number(cfg[k])) : cfg[k]; });
      this.preview();
      if (this.canSync) await this.loadSyncStatus();
    } catch (e) { $('settings-preview').innerHTML = errorHint(e); }
  }

  /** نفس معادلات calc_absence_score و calc_participation_score في قاعدة البيانات — للعرض فقط */
  preview() {
    const v = (k) => Number($(`set-${k}`).value);
    const step = v('score_step');
    const steps = (count, per) => Math.floor(count / per / step) * step;
    const MAX = 5;
    const absence = [0, 1, 2, 3, 4, 6, 9].map(n => [n, Math.max(0, MAX - steps(n, v('absences_per_point')))]);
    const activity = [0, 2, 4, 6, 8, 12, 20].map(n => [n, Math.min(MAX, steps(n, v('activities_per_point')))]);
    const table = (title, unit, list) => `<table class="data-table"><tbody>
      <tr><th>${title}</th>${list.map(([n]) => `<td class="num">${n}</td>`).join('')}</tr>
      <tr><th>الدرجة من ${MAX}</th>${list.map(([, s]) => `<td class="num"><b>${s}</b></td>`).join('')}</tr></tbody></table>`;
    $('settings-preview').innerHTML = v('absences_per_point') > 0 && v('activities_per_point') > 0
      ? table('عدد مرات الغياب', '', absence) + table('مجموع المشاركات والواجبات', '', activity)
      : '<p class="muted">اكتب أرقاماً أكبر من صفر</p>';
  }

  async save() {
    const row = Object.fromEntries(SETTINGS_FIELDS.map(k => [k, $(`set-${k}`).value]));
    const ok = await confirmDialog('تطبيق الإعدادات على كل الدرجات؟',
      'سيُعاد احتساب درجات الغياب والمشاركة لكل الطلاب فوراً، ما عدا الدرجات التي عدّلها المعلم يدوياً.', 'نعم، طبّق');
    if (!ok) return;
    loadingDialog('جاري الحفظ وإعادة الاحتساب...');
    const { error } = await _supabase.from('school_settings')
      .update({ ...row, updated_at: new Date().toISOString() }).eq('id', 1).select().single();
    await closeDialog();
    if (error) return showError('فشل حفظ الإعدادات', error);
    Phone.defaultCountry = row.default_phone_country;
    toast('تم الحفظ وتحديث كل الدرجات', 'success');
  }

  // ---- نظام بصمة الوجه ----
  async loadSyncStatus() {
    const { data, error } = await _supabase.from('integration_keys').select('created_at, last_used_at, last_result').eq('name', 'face').maybeSingle();
    if (error) throw error;
    const when = (iso) => new Date(iso).toLocaleString('ar-EG-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' });
    $('face-sync-status').innerHTML = !data ? '<span class="badge">غير مفعّل</span>'
      : !data.last_used_at ? '<span class="badge badge-warning">تم إنشاء المفتاح — في انتظار أول مزامنة</span>'
      : `<span class="badge badge-success">آخر مزامنة: ${when(data.last_used_at)}</span>
         <span class="badge">تم حفظ ${data.last_result.saved} من ${data.last_result.received}</span>
         ${data.last_result.unmatched ? `<span class="badge badge-danger">${data.last_result.unmatched} رقم هوية غير موجود هنا</span>` : ''}`;
  }

  async createKey() {
    if (!await confirmDialog('إنشاء مفتاح ربط جديد؟', 'أي مفتاح سابق سيتوقف عن العمل فوراً.', 'نعم، أنشئ')) return;
    try {
      const key = await callRpc('create_integration_key', { p_name: 'face' });
      await Swal2.fire({
        icon: 'success', title: 'مفتاح الربط', confirmButtonText: 'نسخته', confirmButtonColor: BRAND, allowOutsideClick: false,
        html: `<p>انسخه الآن إلى ملف <code>config.json</code> في برنامج المزامنة — لن يظهر مرة أخرى.</p>
               <input class="swal2-input" style="width:100%;margin:0;direction:ltr;" readonly value="${esc(key)}" onclick="this.select()">`,
        customClass: { popup: 'swal-rtl' }
      });
      await this.loadSyncStatus();
    } catch (e) { showError('فشل إنشاء المفتاح', e); }
  }
}
