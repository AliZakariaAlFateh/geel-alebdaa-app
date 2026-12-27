// visits.js — عدّاد الزوار: رقم عشوائي لكل متصفح بدون أي بيانات شخصية. الأرقام في صفحة المطوّر.
(() => {
  if (IS_LOCAL && !IS_DEV) return;   // فتح الموقع من جهاز المبرمج لا يُحسب زيارة
  const KEY = 'geel-visitor';
  const makeId = () => crypto.randomUUID?.() || '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c =>
    (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
  let id;
  try { id = localStorage.getItem(KEY); if (!id) localStorage.setItem(KEY, id = makeId()); } catch { return; }   // بدون تخزين يُحسب كل فتح زائراً جديداً
  // لا ننتظر النتيجة ولا نسجّل فشلها: العدّاد لا يؤثر على الصفحة
  fetch(`${SUPABASE_URL}/rest/v1/rpc/track_visit`, {
    method: 'POST', keepalive: true, headers: { apikey: SUPABASE_ANON_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ p_visitor: id, p_page: document.body.dataset.page })
  }).catch(() => {});
})();
