// shell.js — إطار كل الصفحات: القائمة الجانبية، وشريط علوي بالتاريخ والثيم وحساب المستخدم
// شاشة كبيرة: القائمة ثابتة ويمكن طيّها لأيقونات. شاشة صغيرة: تفتح فوق الصفحة وتُغلق بعد الاختيار.

const Sidebar = {
  KEY: 'geel-nav-collapsed',
  small: window.matchMedia('(max-width: 1024px)'),

  init() {
    const root = document.documentElement;
    try { root.classList.toggle('nav-collapsed', localStorage.getItem(Sidebar.KEY) === '1'); } catch { /* بدون تخزين: تبدأ مفتوحة */ }
    $('nav-toggle').onclick = () => Sidebar.toggle();
    $('nav-close').onclick = () => Sidebar.close();
    $('nav-backdrop').onclick = () => Sidebar.close();
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') Sidebar.close(); });
    Sidebar.small.addEventListener('change', () => Sidebar.close());
    Sidebar.sync();
  },

  toggle() {
    const { classList } = document.documentElement;
    if (Sidebar.small.matches) { classList.add('nav-open'); $('nav-close').focus(); }
    else {
      const collapsed = classList.toggle('nav-collapsed');
      try { localStorage.setItem(Sidebar.KEY, collapsed ? '1' : '0'); } catch { /* بدون تخزين */ }
    }
    Sidebar.sync();
  },

  close() {
    const { classList } = document.documentElement;
    if (classList.contains('nav-open')) $('nav-toggle').focus();
    classList.remove('nav-open');
    Sidebar.sync();
  },

  sync() {
    const { classList } = document.documentElement;
    $('nav-toggle').setAttribute('aria-expanded', Sidebar.small.matches ? classList.contains('nav-open') : !classList.contains('nav-collapsed'));
  }
};

function renderShell() {
  const root = $('app-shell');
  if (!root) return;
  const now = new Date();
  root.innerHTML = `
    <aside class="app-sidebar" id="app-sidebar" aria-label="القائمة الرئيسية">
      <div class="sidebar-head">
        <a class="brand" href="#" id="brand-link">
          <img class="brand-logo" data-brand-logo src="${esc(Brand.logo)}" alt="شعار المؤسسة">
          <span class="brand-text"><strong data-brand-name>${esc(Brand.name)}</strong><small>منصة الدرجات والحضور</small></span>
        </a>
        <button class="nav-close" id="nav-close" type="button" aria-label="إغلاق القائمة">${icon('xmark')}</button>
      </div>
      <nav class="app-nav"></nav>
      <button class="btn-logout" type="button" title="تسجيل الخروج">${icon('right-from-bracket')} <span>تسجيل الخروج</span></button>
    </aside>
    <div class="nav-backdrop" id="nav-backdrop"></div>
    <header class="app-header">
      <button class="nav-toggle" id="nav-toggle" type="button" aria-label="القائمة" aria-controls="app-sidebar">${icon('bars')}</button>
      <div class="date-bar">
        ${IS_DEV ? `<b class="env-badge">${icon('flask')} بيئة التطوير — بيانات تجريبية</b>`
          : IS_LOCAL ? `<b class="env-badge is-live">${icon('triangle-exclamation')} متصل ببيانات المدرسة الحقيقية</b>` : ''}
        <strong>${DAY_NAMES[now.getDay()]}</strong>
        <span>${fmtHijri(now)}</span>
        <span>${fmtGregorian(now)}</span>
      </div>
      ${Theme.picker()}
      <button type="button" class="user-link" id="my-account" title="حسابي: الصورة وكلمة المرور">
        <span class="user-avatar" id="user-avatar">؟</span>
        <span class="user-meta"><span id="user-name"></span><span class="role-pill" id="role-badge"></span></span>
      </button>
    </header>`;
  root.querySelector('.btn-logout').onclick = () => logout();
  Sidebar.init();
}

function setupShell(profile) {
  const name = (profile.full_name || profile.email || '').trim();
  $('brand-link').href = Access.home()?.href || '#';
  $('user-name').textContent = name;
  $('role-badge').textContent = ROLE_LABELS[profile.role] || profile.role || '';
  MyAccount.init();
  document.querySelector('.app-nav').innerHTML = Access.pages().map(p => {
    const current = p.page === document.body.dataset.page;
    return `<a href="${p.href}" title="${p.label}" ${current ? 'class="active" aria-current="page"' : ''}>${icon(p.icon)} <span>${p.label}</span></a>`;
  }).join('');
}

renderShell();
