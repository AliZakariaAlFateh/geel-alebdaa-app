// my-account.js — نافذة «حسابي» لكل مستخدم: صورته وكلمة مروره. تفتح بالضغط على الاسم في الهيدر.

const MyAccount = {
  image: null,
  key: () => `geel-avatar-${Access.profile.id}`,

  async init() {
    $('my-account').onclick = () => MyAccount.open();
    try { MyAccount.image = sessionStorage.getItem(MyAccount.key()); } catch { /* بدون تخزين */ }
    MyAccount.paint();
    if (!Access.profile.allowed) return;
    const { data, error } = await _supabase.from('user_avatars').select('image').eq('user_id', Access.profile.id).maybeSingle();
    if (!error) MyAccount.setImage(data?.image || null);
  },

  setImage(image) {
    MyAccount.image = image;
    try { image ? sessionStorage.setItem(MyAccount.key(), image) : sessionStorage.removeItem(MyAccount.key()); } catch { /* بدون تخزين */ }
    MyAccount.paint();
  },

  avatarHtml() {
    const name = (Access.profile.full_name || Access.profile.email || '؟').trim();
    return MyAccount.image ? `<img src="${esc(MyAccount.image)}" alt="">` : esc(name.charAt(0));
  },
  paint() { $('user-avatar').innerHTML = MyAccount.avatarHtml(); },

  open() {
    const { full_name, email, role } = Access.profile;
    const field = (id, label, autocomplete) => `<div class="form-group"><label for="${id}">${label}</label>
      <input type="password" id="${id}" class="form-control" autocomplete="${autocomplete}" placeholder=" " dir="ltr"></div>`;
    Swal2.fire({
      title: 'حسابي', width: 460, showConfirmButton: false, showCloseButton: true, customClass: { popup: 'swal-rtl' },
      html: `
        <div class="account-head">
          <span class="account-avatar">${MyAccount.avatarHtml()}</span>
          <div><b>${esc(full_name || '')}</b><small class="muted row-sub"><bdi dir="ltr">${esc(email || '')}</bdi> • ${ROLE_LABELS[role]}</small>
            <div class="row-actions">
              <button type="button" class="btn btn-sm" id="acc-photo">${icon('camera')} ${MyAccount.image ? 'تغيير الصورة' : 'إضافة صورة'}</button>
              ${MyAccount.image ? `<button type="button" class="btn btn-sm btn-danger" id="acc-photo-del">${icon('trash-can')} حذف</button>` : ''}
            </div></div>
        </div>
        <h4 class="card-section">${icon('key')} تغيير كلمة المرور</h4>
        <form id="acc-pass">${field('acc-old', 'كلمة المرور الحالية', 'current-password')}${field('acc-new', 'كلمة المرور الجديدة', 'new-password')}
          ${field('acc-new2', 'تأكيد كلمة المرور الجديدة', 'new-password')}
          <p class="txt-danger" id="acc-msg" role="alert"></p>
          <button type="submit" class="btn btn-block">${icon('floppy-disk')} حفظ كلمة المرور</button></form>`,
      didOpen: () => {
        $('acc-photo').onclick = () => MyAccount.changePhoto();
        if ($('acc-photo-del')) $('acc-photo-del').onclick = () => MyAccount.removePhoto();
        $('acc-pass').onsubmit = (e) => { e.preventDefault(); MyAccount.changePassword(e.target.querySelector('[type=submit]')); };
      }
    });
  },

  async changePhoto() {
    const file = await ImageFile.pick();
    if (!file) return;
    try {
      const image = await ImageFile.shrink(file, { size: 256, square: true, maxChars: 150000 });
      const { error } = await _supabase.from('user_avatars').upsert({ user_id: Access.profile.id, image }, { onConflict: 'user_id' });
      if (error) throw error;
      MyAccount.setImage(image);
      toast('تم تحديث صورتك', 'success');
    } catch (e) { showError('تعذّر حفظ الصورة', e); }
  },

  async removePhoto() {
    const { error } = await _supabase.from('user_avatars').delete().eq('user_id', Access.profile.id);
    if (error) return showError('تعذّر حذف الصورة', error);
    MyAccount.setImage(null);
    toast('تم حذف الصورة', 'success');
  },

  async changePassword(button) {
    const [oldPass, newPass, again] = ['acc-old', 'acc-new', 'acc-new2'].map(id => $(id).value);
    const say = (text) => { $('acc-msg').textContent = text; };
    if (newPass.length < 8) return say('كلمة المرور الجديدة 8 أحرف على الأقل.');
    if (newPass !== again) return say('التأكيد لا يطابق كلمة المرور الجديدة.');
    say('');
    button.disabled = true;
    try {
      // العميل المنفصل يتحقق من الكلمة الحالية بدون التأثير على الجلسة المفتوحة
      const check = await _signupClient.auth.signInWithPassword({ email: Access.profile.email, password: oldPass });
      if (check.error) return say(check.error.code === 'invalid_credentials' ? 'كلمة المرور الحالية غير صحيحة.' : errorText(check.error));
      const { error } = await _supabase.auth.updateUser({ password: newPass });
      if (error) return say(error.code === 'weak_password' ? 'كلمة المرور ضعيفة — أضف أرقاماً ورموزاً.' : error.code === 'same_password' ? 'اختر كلمة مرور مختلفة عن الحالية.' : errorText(error));
      toast('تم تغيير كلمة المرور', 'success');
    } finally { button.disabled = false; }
  }
};
