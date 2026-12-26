// theme.js — ثيم المنصة (السعودية / مصر). يُحمَّل في <head> حتى تظهر الألوان الصحيحة من أول لحظة.
// الاختيار يُحفظ على الجهاز فوراً، وفي حساب المستخدم حتى يجده من أي جهاز آخر.

const Theme = {
  KEY: 'geel-theme',
  LIST: { saudi: { label: 'السعودية', color: '#0a6b45' }, egypt: { label: 'مصر', color: '#17477f' } },
  current: 'saudi',
  chosen: false,   // هل اختار المستخدم بنفسه في هذه الصفحة؟

  apply(name) {
    if (!Object.hasOwn(Theme.LIST, name)) return;
    Theme.current = name;
    document.documentElement.dataset.theme = name;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', Theme.LIST[name].color);
    document.querySelectorAll('[data-set-theme]').forEach(b => b.setAttribute('aria-pressed', b.dataset.setTheme === name));
    try { localStorage.setItem(Theme.KEY, name); } catch { /* التخزين مقفول في المتصفح: يبقى الثيم لهذه الصفحة */ }
    window.dispatchEvent(new Event('themechange'));
  },

  async choose(name) {
    Theme.chosen = true;
    Theme.apply(name);
    if (await getCurrentUser()) await Theme.save();
  },

  /** فشل الحفظ في الحساب لا يعطّل المستخدم: الاختيار محفوظ على جهازه */
  async save() {
    const { error } = await _supabase.auth.updateUser({ data: { theme: Theme.current } });
    if (error) console.warn('تعذّر حفظ الثيم في الحساب', error.message);
  },

  /** بعد معرفة المستخدم: اختياره الآن أولاً، ثم المحفوظ في حسابه */
  async sync(user) {
    const saved = user.user_metadata?.theme;
    if (!Theme.chosen) return Theme.apply(saved);
    if (saved !== Theme.current) await Theme.save();
  },

  picker() {
    return `<div class="theme-picker" role="group" aria-label="ثيم المنصة">${Object.entries(Theme.LIST).map(([name, { label }]) =>
      `<button type="button" data-set-theme="${name}" aria-pressed="${name === Theme.current}"><i class="theme-thumb is-${name}" aria-hidden="true"></i>${label}</button>`).join('')}</div>`;
  }
};

(() => {
  let saved = null;
  try { saved = localStorage.getItem(Theme.KEY); } catch { /* بدون تخزين */ }
  Theme.apply(Object.hasOwn(Theme.LIST, saved ?? '') ? saved : 'saudi');
  document.addEventListener('click', (e) => {
    const button = e.target.closest('[data-set-theme]');
    if (button) Theme.choose(button.dataset.setTheme);
  });
  // تغيير الثيم في تبويب آخر ينعكس هنا
  window.addEventListener('storage', (e) => { if (e.key === Theme.KEY && e.newValue !== Theme.current) Theme.apply(e.newValue); });
})();
