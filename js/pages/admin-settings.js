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
    if (this.canSync) { this.branding = new BrandingPanel(); this.images = new BrandImagesPanel(); this.days = new SchoolDaysPanel(); }
  }

  async load() {
    this.branding?.load();
    this.images?.load();
    this.days?.load();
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

// ---------------- هوية المؤسسة (المدير والمطوّر) ----------------
class BrandingPanel {
  constructor() {
    $('branding-card').hidden = false;
    $('brand-upload').onclick = () => this.pickLogo();
    $('brand-reset').onclick = () => this.setLogo(null);
    $('branding-form').onsubmit = (e) => { e.preventDefault(); this.save(); };
  }

  async load() {
    await Brand.load();
    $('brand-name').value = Brand.name;
    $('brand-certificate').value = Brand.certificateName;
    $('brand-principal').value = Brand.principalName;
    this.setLogo(Brand.data.logo);
  }

  setLogo(logo) {
    this.logo = logo;
    $('brand-preview').src = logo || Brand.DEFAULT_LOGO;
    $('brand-reset').hidden = !logo;
  }

  async pickLogo() {
    const file = await ImageFile.pick();
    if (!file) return;
    try { this.setLogo(await ImageFile.shrink(file, { size: 512, maxChars: 400000 })); } catch (e) { return showError('تعذّر استخدام الصورة', e); }
    toast('راجع المعاينة ثم اضغط حفظ الهوية', 'info');
  }

  async save() {
    const row = { name: $('brand-name').value.trim(), certificate_name: $('brand-certificate').value.trim(), principal_name: $('brand-principal').value.trim(), logo: this.logo };
    if (!row.name || !row.certificate_name) return toast('اكتب اسم المؤسسة', 'warning');
    const { error } = await _supabase.from('branding').update({ ...row, updated_at: new Date().toISOString() }).eq('id', 1).select('id').single();
    if (error) return showError('تعذّر حفظ الهوية', error);
    Brand.set(row);
    toast('تم حفظ الهوية', 'success');
  }
}

// ---------------- صور التقارير والشهادات (المدير والمطوّر) ----------------
class BrandImagesPanel {
  constructor() {
    $('images-card').hidden = false;
    $('image-slots').onclick = (e) => {
      const button = e.target.closest('[data-action]');
      if (button) this[button.dataset.action](button.closest('[data-slot]').dataset.slot);
    };
  }

  async load() {
    const images = await Brand.loadImages();
    $('image-slots').innerHTML = Object.entries(Brand.IMAGES).map(([slot, { label, src }]) => {
      const { image, hidden } = images[slot] || {};
      const button = (action, iconName, text, cls = 'btn-ghost') => `<button type="button" class="btn btn-sm ${cls}" data-action="${action}">${icon(iconName)} ${text}</button>`;
      return `<div class="image-slot ${hidden ? 'is-hidden' : ''}" data-slot="${slot}"><b>${label}</b>
        <img src="${esc(image || src)}" alt="${label}"><span class="badge ${hidden ? 'badge-warning' : ''}">${hidden ? 'مخفية' : image ? 'صورة المؤسسة' : 'الصورة الأصلية'}</span>
        <div class="row-actions">${button('change', 'camera', 'تغيير', 'btn-secondary')}${button('toggle', hidden ? 'eye' : 'eye-slash', hidden ? 'إظهار' : 'إخفاء')}
          ${image ? button('reset', 'rotate-left', 'الأصلية') : ''}</div></div>`;
    }).join('');
  }

  async change(slot) {
    const file = await ImageFile.pick();
    if (!file) return;
    let image;
    try { image = await ImageFile.shrink(file, { size: 600, maxChars: 400000 }); } catch (e) { return showError('تعذّر استخدام الصورة', e); }
    await this.update(slot, { image, hidden: false });
  }
  toggle(slot) { return this.update(slot, { hidden: !Brand.images[slot]?.hidden }); }
  reset(slot) { return this.update(slot, { image: null }); }

  async update(slot, row) {
    const { error } = await _supabase.from('branding_images').update({ ...row, updated_at: new Date().toISOString() }).eq('slot', slot).select('slot').single();
    if (error) return showError('تعذّر حفظ الصورة', error);
    toast('تم حفظ الصورة', 'success');
    await this.load();
  }
}

// ---------------- أيام الدراسة لكل ترم (المدير والمطوّر) ----------------
class SchoolDaysPanel {
  static ORDER = [6, 0, 1, 2, 3, 4, 5];   // السبت أولاً

  constructor() {
    $('days-card').hidden = false;
    $('days-save').onclick = () => this.save();
  }

  async load() {
    try { this.terms = await fetchTerms(); } catch (e) { $('days-table').innerHTML = errorHint(e); return; }
    $('days-save').hidden = !this.terms.length;
    $('days-table').innerHTML = !this.terms.length ? emptyState('calendar-days', 'أضف الترمات أولاً من تبويب «الترمات والحصص»')
      : `<table class="data-table perm-table"><thead><tr><th>الترم</th>${SchoolDaysPanel.ORDER.map(d => `<th class="num">${DAY_NAMES[d]}</th>`).join('')}</tr></thead>
        <tbody>${this.terms.map(t => `<tr data-term="${t.id}"><td><b>${esc(t.name)}</b><small class="muted row-sub">${fmtShort(parseISO(t.start_date))} – ${fmtShort(parseISO(t.end_date))}</small></td>
          ${SchoolDaysPanel.ORDER.map(d => `<td class="num"><input type="checkbox" class="chk" value="${d}" ${termDays(t).includes(d) ? 'checked' : ''}
            aria-label="${DAY_NAMES[d]} — ${esc(t.name)}"></td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }

  async save() {
    const changed = this.terms.map(t => ({
      ...t, days: [...document.querySelectorAll(`#days-table [data-term="${t.id}"] input:checked`)].map(i => Number(i.value)).sort()
    })).filter(t => String(t.days) !== String([...termDays(t)].sort()));
    if (!changed.length) return toast('لا يوجد تغيير', 'info');
    if (changed.some(t => !t.days.length)) return toast('اختر يوماً واحداً على الأقل لكل ترم', 'warning');
    const started = changed.filter(t => t.start_date <= todayISO());
    if (started.length && !await confirmDialog(`تغيير أيام ${started.map(t => t.name).join('، ')}؟`,
      'هذا الترم بدأ بالفعل. الحضور المسجل لا يُحذف، لكن الأيام التي تلغيها تختفي من جدول الرصد، وإضافة السبت أو إلغاؤه يغيّر بداية الأسبوع فلا تظهر التقييمات الأسبوعية السابقة في أسابيعها.', 'نعم، غيّرها')) return;
    for (const t of changed) {
      const { error } = await _supabase.from('academic_terms').update({ school_days: t.days }).eq('id', t.id).select('id').single();
      if (error) return showError(`تعذّر حفظ أيام ${t.name}`, error);
    }
    toast('تم حفظ أيام الدراسة', 'success');
    await this.load();
  }
}
