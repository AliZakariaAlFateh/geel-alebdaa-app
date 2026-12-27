// branding.js — اسم المؤسسة وشعارها: يعدّلهما المدير أو المطوّر من الإعدادات ويظهران في كل الصفحات والتقارير والشهادات
// آخر نسخة محفوظة على الجهاز حتى يظهر الشعار الصحيح من أول لحظة.

const Brand = {
  KEY: 'geel-brand',
  DEFAULT_LOGO: 'Images/logo-Geel_Ebdaa_3.png',
  data: { name: 'مدارس جيل الإبداع', certificate_name: 'مدارس جيل الابداع المتوسطة بنين بمكة المكرمة', logo: null },

  get name() { return Brand.data.name; },
  get certificateName() { return Brand.data.certificate_name; },
  get logo() { return Brand.data.logo || Brand.DEFAULT_LOGO; },

  /** يحدّث كل عنصر عليه data-brand-logo أو data-brand-name، وعنوان الصفحة وأيقونتها */
  apply() {
    document.querySelectorAll('[data-brand-logo]').forEach(img => { img.src = Brand.logo; img.alt = `شعار ${Brand.name}`; });
    document.querySelectorAll('[data-brand-name]').forEach(el => { el.textContent = Brand.name; });
    document.title = `${document.title.split(' — ')[0]} — ${Brand.name}`;
    if (Brand.data.logo) document.querySelector('link[rel="shortcut icon"]')?.setAttribute('href', Brand.logo);
  },

  set({ name, certificate_name, logo }) {
    Brand.data = { name, certificate_name, logo };
    try { localStorage.setItem(Brand.KEY, JSON.stringify(Brand.data)); } catch { /* بدون تخزين: يُقرأ من القاعدة كل مرة */ }
    Brand.apply();
  },

  /** فشل القراءة لا يعطّل الصفحة: تبقى آخر هوية معروفة */
  async load() {
    const { data } = await _supabase.from('branding').select('name, certificate_name, logo').eq('id', 1).maybeSingle();
    if (data) Brand.set(data);
  }
};

(() => {
  try { Object.assign(Brand.data, JSON.parse(localStorage.getItem(Brand.KEY)) || {}); } catch { /* لا نسخة محفوظة */ }
  document.addEventListener('DOMContentLoaded', () => { Brand.apply(); Brand.load(); });
})();
