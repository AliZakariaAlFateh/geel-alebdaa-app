// shell.js — الهيدر الموحد لكل الصفحات: التاريخ، قائمة الصفحات المتاحة، بيانات المستخدم

function renderShell() {
  const root = $('app-shell');
  if (!root) return;
  const now = new Date();
  root.innerHTML = `
    <header class="app-header">
      <div class="app-header-inner">
        <a class="brand" href="#" id="brand-link">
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
        ${IS_DEV ? `<b class="env-badge">${icon('flask')} بيئة التطوير — بيانات تجريبية</b>`
          : IS_LOCAL ? `<b class="env-badge is-live">${icon('triangle-exclamation')} متصل ببيانات المدرسة الحقيقية</b>` : ''}
        <strong>${DAY_NAMES[now.getDay()]}</strong>
        <span>${fmtHijri(now)}</span>
        <span>${fmtGregorian(now)}</span>
        ${Theme.picker()}
      </div>
    </header>`;
  root.querySelector('.btn-logout').onclick = () => logout();
  root.querySelector('.nav-toggle').onclick = () => root.querySelector('.app-nav').classList.toggle('open');
}

function setupShell(profile) {
  const name = (profile.full_name || profile.email || '').trim();
  $('brand-link').href = Access.home()?.href || '#';
  $('user-name').textContent = name;
  $('role-badge').textContent = ROLE_LABELS[profile.role] || profile.role || '';
  $('user-avatar').textContent = name ? name.charAt(0) : '؟';
  document.querySelector('.app-nav').innerHTML = Access.pages()
    .map(p => `<a href="${p.href}" class="${p.page === document.body.dataset.page ? 'active' : ''}">${icon(p.icon)} ${p.label}</a>`).join('');
}

renderShell();
