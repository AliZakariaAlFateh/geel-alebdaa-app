// login.js — صفحة تسجيل الدخول
async function initLoginPage() {
  const form = $('login-form');
  if (!form) return;
  $('toggle-pass').onclick = (e) => {
    const show = $('password').type === 'password';
    $('password').type = show ? 'text' : 'password';
    e.currentTarget.innerHTML = icon(show ? 'eye-slash' : 'eye');
    e.currentTarget.setAttribute('aria-pressed', show);
  };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('email').value.trim();
    const password = $('password').value;
    const err = $('error-msg');
    err.textContent = '';

    loadingDialog('جاري تسجيل الدخول...', '');
    const { error } = await _supabase.auth.signInWithPassword({ email, password });
    await closeDialog();

    if (error) {
      err.textContent = 'خطأ: ' + error.message;
      Swal2.fire({ icon: 'error', title: 'فشل تسجيل الدخول', text: error.message, confirmButtonText: 'حسناً', customClass: { popup: 'swal-rtl' } });
      return;
    }
    const p = await getCurrentProfile();
    if (!p) { err.textContent = 'لم يتم العثور على الملف الشخصي'; return; }

    toast(`مرحباً ${p.full_name}`, 'success', 2000);
    setTimeout(() => {
      window.location.href = (p.role === 'teacher') ? 'dashboard.html' : 'admin.html';
    }, 600);
  });
}
