// shared-certificate.js — صفحة ولي الأمر: يفتح شهادة ابنه من الرابط السري بدون حساب

async function initSharedCertificate() {
  const root = $('certificate-view');
  const token = location.hash.slice(1);
  const invalid = () => { root.innerHTML = emptyState('link-slash', 'الرابط غير صالح أو انتهت مدته — تواصل مع إدارة المدرسة للحصول على رابط جديد.'); };
  if (!/^[0-9a-f-]{36}$/i.test(token)) return invalid();
  let data;
  try { data = await callRpc('get_shared_certificate', { p_token: token }); } catch (e) { root.innerHTML = errorHint(e); return; }
  if (!data) return invalid();
  if (!data.grades.length) { root.innerHTML = emptyState('graduation-cap', 'لم تُرصد درجات لهذه الشهادة بعد.'); return; }

  Object.assign(termNames, data.terms);
  await Brand.load();
  const html = studentCertificates(data.grades);
  root.innerHTML = html;
  await Brand.fillImages(root);
  // على الجوال: تصغير الشهادة لعرض الشاشة
  const cards = [...root.querySelectorAll('.certificate-card')];
  const fit = () => cards.forEach(card => { card.style.zoom = Math.min(1, root.clientWidth / 800); });
  cards.forEach(card => { card.style.width = '800px'; });
  fit();
  window.addEventListener('resize', fit);
  $('certificate-print').hidden = false;
  $('certificate-print').onclick = () => safePrint(html, { title: `شهادة ${data.grades[0].students.full_name}`, allowed: true });
}
