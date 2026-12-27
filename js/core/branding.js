// branding.js — اسم المؤسسة وشعارها: يعدّلهما المدير أو المطوّر من الإعدادات ويظهران في كل الصفحات والتقارير والشهادات
// آخر نسخة محفوظة على الجهاز حتى يظهر الشعار الصحيح من أول لحظة.

const Brand = {
  KEY: 'geel-brand',
  DEFAULT_LOGO: 'Images/logo-Geel_Ebdaa_3.png',
  data: { name: 'مدارس جيل الإبداع', certificate_name: 'مدارس جيل الابداع المتوسطة بنين بمكة المكرمة', logo: null, principal_name: 'مهنّد بن محمد بستناق' },

  /** صور التقارير والشهادات. الأصلية تُستخدم حتى ترفع المؤسسة صورها من الإعدادات */
  IMAGES: {
    ministry:      { label: 'شعار الوزارة',  src: 'Images/Logo_Minister_Education_Sudia_With_Vision_3.png' },
    accreditation: { label: 'شعار الاعتماد', src: 'Images/Logo_cognia_1.png' },
    stamp:         { label: 'ختم المؤسسة',   src: 'Images/cert-stamp.png' },
    signature:     { label: 'توقيع المدير',  src: 'Images/cert-signature.png' }
  },

  get name() { return Brand.data.name; },
  get certificateName() { return Brand.data.certificate_name; },
  get principalName() { return Brand.data.principal_name ?? ''; },
  get logo() { return Brand.data.logo || Brand.DEFAULT_LOGO; },

  /** يحدّث كل عنصر عليه data-brand-logo أو data-brand-name، وعنوان الصفحة وأيقونتها */
  apply() {
    document.querySelectorAll('[data-brand-logo]').forEach(img => { img.src = Brand.logo; img.alt = `شعار ${Brand.name}`; });
    document.querySelectorAll('[data-brand-name]').forEach(el => { el.textContent = Brand.name; });
    document.title = `${document.title.split(' — ')[0]} — ${Brand.name}`;
    if (Brand.data.logo) document.querySelector('link[rel="shortcut icon"]')?.setAttribute('href', Brand.logo);
  },

  set({ name, certificate_name, logo, principal_name = Brand.data.principal_name }) {
    Brand.data = { name, certificate_name, logo, principal_name };
    try { localStorage.setItem(Brand.KEY, JSON.stringify(Brand.data)); } catch { /* بدون تخزين: يُقرأ من القاعدة كل مرة */ }
    Brand.apply();
  },

  /** فشل القراءة لا يعطّل الصفحة: تبقى آخر هوية معروفة */
  async load() {
    const { data } = await _supabase.from('branding').select('*').eq('id', 1).maybeSingle();
    if (data) Brand.set(data);
  },

  /** وسم صورة قابلة للتغيير. تأخذ مصدرها الفعلي في fillImages عند الطباعة أو العرض */
  image(slot, attrs = '') { return `<img data-brand-image="${slot}" src="${Brand.IMAGES[slot].src}" alt="${Brand.IMAGES[slot].label}" ${attrs}>`; },

  async loadImages() {
    const { data } = await _supabase.from('branding_images').select('slot, image, hidden');
    Brand.images = Object.fromEntries((data || []).map(r => [r.slot, r]));
    return Brand.images;
  },

  /** تُقرأ مرة واحدة لكل صفحة لأنها كبيرة، ولا تلزم إلا عند الطباعة */
  async fillImages(root) {
    const list = [...root.querySelectorAll('[data-brand-image]')];
    if (!list.length) return;
    const images = Brand.images || await Brand.loadImages();
    list.forEach(img => {
      const row = images[img.dataset.brandImage];
      if (row?.image) img.src = row.image;
      if (row?.hidden) img.style.visibility = 'hidden';   // يبقى مكانها حتى لا يختل التصميم
    });
  }
};

(() => {
  try { Object.assign(Brand.data, JSON.parse(localStorage.getItem(Brand.KEY)) || {}); } catch { /* لا نسخة محفوظة */ }
  document.addEventListener('DOMContentLoaded', () => { Brand.apply(); Brand.load(); });
})();
