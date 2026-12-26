// shell.js — الهيدر الموحد لكل الصفحات: التاريخ، القائمة حسب الصلاحية، بيانات المستخدم

const NAV_ITEMS = [
  { page: 'dashboard',    href: 'dashboard.html',   icon: 'pen-to-square', label: 'الدرجات' },
  { page: 'attendance',   href: 'attendance.html',  icon: 'calendar-days', label: 'الحضور والغياب' },
  { page: 'evaluations',  href: 'evaluations.html', icon: 'star', label: 'التقييم الأسبوعي' },
  { page: 'admin',        href: 'admin.html',       icon: 'gear', label: 'لوحة التحكم', roles: ['admin', 'employee'] },
  { page: 'certificates', href: 'index.html',       icon: 'graduation-cap', label: 'الشهادات',    roles: ['admin'] }
];

function renderShell() {
  const root = $('app-shell');
  if (!root) return;
  const now = new Date();
  root.innerHTML = `
    <header class="app-header">
      <div class="app-header-inner">
        <a class="brand" href="dashboard.html">
          <img class="brand-logo" src="Images/logo-Geel_Ebdaa_3.png" alt="شعار المدرسة">
          <span class="brand-text"><strong>مدارس جيل الإبداع</strong><small>منصة الدرجات والحضور</small></span>
        </a>
        <button class="nav-toggle" type="button" aria-label="القائمة">${icon('bars')}</button>
        <nav class="app-nav"></nav>
        <div class="user-chip">
          <span class="user-avatar" id="user-avatar">؟</span>
          <span class="user-meta"><span id="user-name"></span><span class="role-pill" id="role-badge"></span></span>
          <button class="btn-logout" type="button">${icon('right-from-bracket')} خروج</button>
        </div>
      </div>
      <div class="date-bar">
        ${IS_DEV ? `<b class="env-badge">${icon('flask')} بيئة التطوير — بيانات تجريبية</b>` : ''}
        <strong>${DAY_NAMES[now.getDay()]}</strong>
        <span>${fmtHijri(now)}</span>
        <span>${fmtGregorian(now)}</span>
      </div>
    </header>`;
  root.querySelector('.btn-logout').onclick = () => logout();
  root.querySelector('.nav-toggle').onclick = () => root.querySelector('.app-nav').classList.toggle('open');
}

function setupShell(profile) {
  const page = document.body.dataset.page;
  const name = (profile.full_name || profile.email || '').trim();
  $('user-name').textContent = name;
  $('role-badge').textContent = ROLE_LABELS[profile.role] || profile.role || '';
  $('user-avatar').textContent = name ? name.charAt(0) : '؟';
  document.querySelector('.app-nav').innerHTML = NAV_ITEMS
    .filter(i => !i.roles || i.roles.includes(profile.role))
    .map(i => `<a href="${i.href}" class="${i.page === page ? 'active' : ''}">${icon(i.icon)} ${i.label}</a>`).join('');
}

renderShell();
