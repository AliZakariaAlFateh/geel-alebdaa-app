// access.js — من يدخل وماذا يرى: الصفحات، الصلاحيات، وشاشة الإيقاف
// الحماية الفعلية في قاعدة البيانات (004_developer_platform.sql)؛ هنا نُظهر للمستخدم المتاح له فقط.

/** permissions: يكفي واحدة منها لفتح الصفحة */
const PAGES = [
  { page: 'developer',    href: 'developer.html',   icon: 'terminal',       label: 'المطوّر', roles: ['developer'] },
  { page: 'dashboard',    href: 'dashboard.html',   icon: 'pen-to-square',  label: 'الدرجات', permissions: ['grades'] },
  { page: 'attendance',   href: 'attendance.html',  icon: 'calendar-days',  label: 'الحضور والغياب', permissions: ['attendance', 'attendance_view', 'reports'] },
  { page: 'evaluations',  href: 'evaluations.html', icon: 'star',           label: 'التقييم الأسبوعي', permissions: ['evaluations'] },
  { page: 'followup',     href: 'followup.html',    icon: 'user-check',     label: 'متابعة المعلمين', permissions: ['followup'] },
  { page: 'fees',         href: 'fees.html',        icon: 'coins',          label: 'المصروفات', permissions: ['fees'] },
  { page: 'admin',        href: 'admin.html',       icon: 'gear',           label: 'لوحة التحكم', roles: ['developer', 'admin', 'employee'],
    permissions: ['structure', 'accounts', 'assignments', 'students', 'terms', 'settings'] },
  { page: 'certificates', href: 'certificates.html',       icon: 'graduation-cap', label: 'الشهادات', permissions: ['certificates'] }
];
const HOME_PAGE = { developer: 'developer', admin: 'admin', employee: 'admin' };

const Access = {
  profile: null,   // الملف الشخصي + { allowed, reason, message, permissions }

  /** يقرأ المستخدم الحالي وصلاحياته. null = غير مسجل الدخول */
  async load() {
    const user = await getCurrentUser();
    if (!user) return null;
    await Theme.sync(user);
    const [{ data, error }, access] = await Promise.all([
      _supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
      callRpc('get_access')
    ]);
    if (error) throw error;
    if (!data) return null;
    Access.profile = { ...data, ...access };
    Logger.setUser(Access.profile);
    return Access.profile;
  },

  pages() {
    const { role, permissions } = Access.profile;
    return PAGES.filter(p => (!p.roles || p.roles.includes(role)) && (!p.permissions || p.permissions.some(x => permissions.includes(x))));
  },

  /** أول صفحة بعد الدخول: لوحة الدور إن كانت متاحة، وإلا أول صفحة مسموحة */
  home() {
    const pages = Access.pages();
    return pages.find(p => p.page === HOME_PAGE[Access.profile.role]) || pages[0] || null;
  },

  blockedText({ allowed, reason, message }) {
    if (allowed) return { icon: 'lock', title: 'لا توجد صلاحيات', text: 'لم تُفعَّل أي صلاحية لحسابك بعد. تواصل مع إدارة المدرسة.' };
    if (reason === 'platform') return { icon: 'power-off', title: 'المنصة متوقفة', text: message };
    return { icon: 'user-lock', title: 'الحساب موقوف', text: 'هذا الحساب غير مفعّل. تواصل مع إدارة المدرسة.' };
  }
};

/** هل يملك المستخدم الحالي هذه الصلاحية؟ */
const can = (permission) => Boolean(Access.profile?.permissions.includes(permission));
const isDeveloper = () => Access.profile?.role === 'developer';
const isStaff = (profile) => ['developer', 'admin', 'employee'].includes(profile.role);

/** حارس الصفحات: يرجع الملف الشخصي، أو null بعد التحويل أو عرض سبب المنع */
async function openPage() {
  const profile = await Access.load();
  if (!profile) { window.location.href = 'login.html'; return null; }
  setupShell(profile);
  const home = profile.allowed && Access.home();
  if (!home) { showBlocked(profile); return null; }
  if (!Access.pages().some(p => p.page === document.body.dataset.page)) { window.location.href = home.href; return null; }
  return profile;
}

function showBlocked(profile) {
  const { icon: name, title, text } = Access.blockedText(profile);
  document.querySelector('main').innerHTML = `
    <section class="card blocked-card" role="alert">
      <span class="blocked-icon">${icon(name)}</span><h1>${esc(title)}</h1><p>${esc(text)}</p>
      <button type="button" class="btn" onclick="logout()">${icon('right-from-bracket')} تسجيل الخروج</button>
    </section>`;
}
