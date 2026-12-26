// login.js — صفحة تسجيل الدخول
const LOGIN_ERRORS = {
  invalid_credentials: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.',
  email_not_confirmed: 'هذا البريد لم يُؤكَّد بعد. تواصل مع إدارة المدرسة.',
  over_request_rate_limit: 'محاولات كثيرة. انتظر دقيقة ثم حاول مرة أخرى.'
};

function initLoginPage() {
  $('login-themes').innerHTML = Theme.picker();
  new SchoolParticles($('particles'), document.querySelector('.login-brand')).start();

  $('toggle-pass').onclick = (e) => {
    const show = $('password').type === 'password';
    $('password').type = show ? 'text' : 'password';
    e.currentTarget.innerHTML = icon(show ? 'eye-slash' : 'eye');
    e.currentTarget.setAttribute('aria-pressed', show);
  };

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = e.target.querySelector('[type=submit]');
    const label = button.innerHTML;
    $('error-msg').textContent = '';
    button.disabled = true;
    button.innerHTML = `${icon('spinner')} جاري الدخول...`;
    try {
      const problem = await signIn($('email').value.trim(), $('password').value);
      if (!problem) return;   // جاري الانتقال: يبقى الزر معطلاً
      $('error-msg').textContent = problem;
    } catch (err) { showError('تعذّر تسجيل الدخول', err); }
    button.disabled = false;
    button.innerHTML = label;
  });
}

/** يسجل الدخول وينتقل لصفحة المستخدم، أو يرجع نص المشكلة */
async function signIn(email, password) {
  if (!email || !password) return 'اكتب البريد الإلكتروني وكلمة المرور.';
  const { error } = await _supabase.auth.signInWithPassword({ email, password });
  if (error) return LOGIN_ERRORS[error.code] || (error.status ? error.message : 'تعذّر الاتصال. تأكد من الإنترنت وحاول مرة أخرى.');

  const profile = await Access.load();
  const home = profile?.allowed && Access.home();
  if (!home) {
    await _supabase.auth.signOut();
    return profile ? Access.blockedText(profile).text : 'لم يتم العثور على الملف الشخصي. تواصل مع إدارة المدرسة.';
  }
  window.location.href = home.href;
  return null;
}
