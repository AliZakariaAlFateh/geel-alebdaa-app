// supabase-config.js
// قاعدة التطوير تعمل فقط عند فتح الموقع من خادم التطوير (npm --prefix dev start) لأنه يضيف APP_ENV للصفحة.
// أي طريقة أخرى (الدومين، أو فتح الملف مباشرة) تتصل بقاعدة المدرسة الحقيقية.
const ENVIRONMENTS = {
  production: {
    url: 'https://jwuovphlsdevbsamwcjv.supabase.co',
    key: 'sb_publishable_FCNkO48Px-sbdeBYYBf5oA_EOMLfXTM'
  },
  development: {
    url: 'http://127.0.0.1:5480',   // npm --prefix dev start — أو ضع هنا رابط ومفتاح مشروع Supabase للتطوير
    key: 'local-dev'
  }
};
const IS_DEV = window.APP_ENV === 'development';
const IS_LOCAL = ['localhost', '127.0.0.1', ''].includes(location.hostname);
// رابط الموقع في الرسائل المرسلة لأولياء الأمور. الموقع المفتوح كملف من الجهاز لا رابط له، فنستخدم رابط الموقع المنشور.
const SITE_URL = IS_LOCAL && !IS_DEV ? 'https://geel-alebdaa-app.vercel.app/' : new URL('.', location.href).href;

const { url: SUPABASE_URL, key: SUPABASE_ANON_KEY } = ENVIRONMENTS[IS_DEV ? 'development' : 'production'];

const _supabase = Logger.instrument(supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY));

// عميل منفصل لإنشاء الحسابات من لوحة الأدمن (بدون التأثير على جلسة الأدمن)
const _signupClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
    storageKey: 'sb-signup-temp'   
  }
});

async function getCurrentUser() {
  const { data: { session } } = await _supabase.auth.getSession();
  return session ? session.user : null;
}

async function logout() {
  await _supabase.auth.signOut();
  window.location.href = 'login.html';
}

// ---- بيانات مشتركة بين الصفحات ----
/** ينفّذ دالة قاعدة بيانات ويرجع النتيجة أو يرمي الخطأ */
async function callRpc(fn, args) {
  const { data, error } = await _supabase.rpc(fn, args);
  if (error) throw error;
  return data;
}

async function fetchTerms() {
  const { data, error } = await _supabase.from('academic_terms').select('*').order('start_date');
  if (error) throw error;
  data.forEach(t => { termNames[t.code] = t.name; });
  return data;
}

async function fetchSettings() {
  const { data, error } = await _supabase.from('school_settings').select('*').eq('id', 1).single();
  if (error) throw error;
  return data;
}

// Supabase يرجع 1000 صف كحد أقصى — نجيب الكل على دفعات
async function fetchAllRows(build) {
  const size = 1000; const out = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await build().range(from, from + size - 1);
    if (error) throw error;
    out.push(...data);
    if (data.length < size) return out;
  }
}
