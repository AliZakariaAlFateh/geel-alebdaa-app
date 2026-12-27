// ui.js — أدوات الواجهة المشتركة: القوائم، التنبيهات، الحوارات، الطباعة
// ============================ Utils ============================
const $ = (id) => document.getElementById(id);

function esc(s) {
  if (s === null || s === undefined) return '';
  return String(s).replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}


/** توحيد النص للبحث: بدون تشكيل، وأ/إ/آ = ا، وة = ه، وى = ي، والأرقام العربية = الإنجليزية */
function normalizeText(s) {
  return String(s ?? '').toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .replace(/\s+/g, ' ').trim();
}

// أسماء الترمات كما سمّتها المدرسة، تملؤها fetchTerms()
const termNames = {};
const termLabel = (code) => termNames[code] || code || '';

// اختبارات كل ترم: فترتان، ونهائي يفتحه المطوّر (صلاحية final)
const EXAMS = { p1: 'الفترة الأولى', p2: 'الفترة الثانية', final: 'الاختبار النهائي' };
const examLabel = (exam) => EXAMS[exam] || '';
const allowedExams = () => Object.keys(EXAMS).filter(e => e !== 'final' || can('final'));

const BRAND = 'var(--primary)';   // لون الثيم الحالي (theme.js)
const ROLE_LABELS = { developer: 'المطوّر', admin: 'مدير', employee: 'موظف', teacher: 'مدرس' };

/** أيقونة Font Awesome بالاسم: icon('print') */
function icon(name, cls = '') {
  return `<i class="fa-solid fa-${name}${name === 'spinner' ? ' fa-spin' : ''}${cls ? ' ' + cls : ''}" aria-hidden="true"></i>`;
}

function emptyState(iconName, text) {
  return `<div class="empty-state"><span class="icon">${icon(iconName)}</span>${esc(text)}</div>`;
}

// ============================ SweetAlert2 ============================
const Swal2 = window.Swal;

const Toast = Swal2.mixin({
  toast: true,
  position: 'top-start',
  showConfirmButton: false,
  timer: 3200,
  timerProgressBar: true,
  customClass: { popup: 'swal-rtl' },
  didOpen: (t) => {
    t.addEventListener('mouseenter', Swal2.stopTimer);
    t.addEventListener('mouseleave', Swal2.resumeTimer);
  }
});

function toast(msg, type = 'info', ms = 3200) {
  const kind = ['success','error','warning','info','question'].includes(type) ? type : 'info';
  Toast.fire({ icon: kind, title: msg, timer: ms });
}

async function confirmDialog(title, text = 'لا يمكن التراجع عن هذا الإجراء!', confirmText = 'نعم، احذف') {
  const r = await Swal2.fire({
    title, text, icon: 'warning',
    showCancelButton: true,
    confirmButtonText: confirmText,
    cancelButtonText: 'إلغاء',
    confirmButtonColor: '#ef4444',
    cancelButtonColor: '#64748b',
    reverseButtons: true,
    focusCancel: true,
    customClass: { popup: 'swal-rtl' }
  });
  return r.isConfirmed;
}

function loadingDialog(title = 'جاري المعالجة...', text = '') {
  if (Swal2.isVisible()) Swal2.close();
  Swal2.fire({
    title, html: text,
    allowOutsideClick: false,
    allowEscapeKey: false,
    showConfirmButton: false,
    didOpen: () => Swal2.showLoading()
  });
}

function closeDialog() {
  return new Promise(resolve => {
    if (!Swal2.isVisible()) { resolve(); return; }
    Swal2.close();
    setTimeout(resolve, 80);
  });
}

async function showImportResult(inserted, skipped, errors, entityName) {
  let html = `<div style="text-align:right; font-size:15px; line-height:1.9;">
    <p>${icon('circle-check', 'txt-success')} تم إضافة <b style="color:#16a34a;">${inserted}</b> ${entityName} جديد</p>`;
  if (skipped) html += `<p>${icon('triangle-exclamation', 'txt-warning')} تم تخطي <b style="color:#f59e0b;">${skipped}</b> صف</p>`;
  if (errors && errors.length) {
    html += `<hr style="margin:12px 0;">
      <p><b>تفاصيل التحذيرات:</b></p>
      <div style="max-height:220px; overflow:auto; text-align:right; font-size:13px;
                  background:#fef3c7; padding:10px; border-radius:8px;">
        ${errors.slice(0, 40).map(e => '• ' + esc(e)).join('<br>')}
        ${errors.length > 40 ? `<br><i>...و ${errors.length - 40} تحذير آخر</i>` : ''}
      </div>`;
  }
  html += '</div>';

  return Swal2.fire({
    title: inserted ? 'نتيجة الاستيراد' : 'لم يتم استيراد أي صف',
    html,
    icon: errors?.length ? 'warning' : (inserted ? 'success' : 'info'),
    confirmButtonText: 'تم',
    confirmButtonColor: BRAND,
    customClass: { popup: 'swal-rtl' }
  });
}

// ============================ الأخطاء ============================
/** رسالة مفهومة للمستخدم بدل رسالة قاعدة البيانات الخام */
function errorText(err) {
  if (['PGRST202', 'PGRST205', '42P01', '42703', '42883'].includes(err?.code)) {
    return 'قاعدة البيانات تحتاج ترقية — شغّل آخر ملف في database/migrations على قاعدة البيانات.';
  }
  if (err?.code === '23503') return 'لا يمكن الحذف لوجود درجات أو سجلات مرتبطة به.';
  if (err?.code === '23505') return 'هذه البيانات مسجلة من قبل.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(err?.message || '')) {
    return 'تعذّر الاتصال بالخادم — تأكد من الإنترنت ثم أعد المحاولة.';
  }
  return err?.message || 'حدث خطأ غير متوقع';
}

/** يسجّل الخطأ في سجل الأخطاء ويعرضه للمستخدم */
function showError(title, err) {
  Logger.capture(err);
  return Swal2.fire({ icon: 'error', title, text: errorText(err), confirmButtonText: 'حسناً', customClass: { popup: 'swal-rtl' } });
}

function errorHint(err) {
  Logger.capture(err);
  return `<div class="hint">${icon('triangle-exclamation')} ${esc(errorText(err))}</div>`;
}

// ============================ الطباعة ============================
/**
 * يطبع محتوى HTML في صفحات A4 (ومنها "حفظ كـ PDF").
 * opts: { title: اسم ملف الـ PDF, landscape, margin, allowed: صلاحية الطباعة (الافتراضي: صلاحية الشهادات) }
 */
async function safePrint(htmlContent, { title, landscape = false, margin = landscape ? '8mm' : '0', allowed = can('certificates') } = {}) {
  if (!allowed) return toast('غير مصرح بالطباعة', 'error');
  await closeDialog();
  const area = $('print-area');
  area.innerHTML = `<style>@page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: ${margin}; }</style>${htmlContent}`;

  // نجهّز المحتوى خارج الشاشة: تحميل الصور ثم ضبط الشهادة على صفحة واحدة
  area.classList.add('is-measuring');
  await Brand.fillImages(area);
  await Promise.all([...area.querySelectorAll('img')].map(img => img.decode().catch(() => {})));
  area.querySelectorAll('.cert-body').forEach(fitToBox);
  if (landscape) area.querySelectorAll('.report-sheet:has(.roll-sheet)').forEach(fitToPage);
  area.classList.remove('is-measuring');

  const oldTitle = document.title;
  if (title) document.title = title.replace(/[\\/:*?"<>|]/g, '-');
  window.addEventListener('afterprint', () => { area.innerHTML = ''; document.title = oldTitle; }, { once: true });
  window.print();
}

/** يصغّر المحتوى تدريجياً حتى يدخل بالكامل في المساحة المتاحة */
function fitToBox(box) {
  for (let zoom = 1; zoom >= 0.45 && box.scrollHeight > box.clientHeight + 1; zoom -= 0.05) {
    [...box.children].forEach(el => { el.style.zoom = zoom; });
  }
}

/** كشف التحضير على ورقة عرضية واحدة. فصل كبير جداً يبقى مقروءاً ويكمل في ورقة ثانية */
function fitToPage(sheet) {
  const MM = 96 / 25.4, height = 192 * MM;   // A4 عرضي بهامش 8مم
  sheet.parentElement.style.width = `${281 * MM}px`;
  for (let zoom = 1; zoom >= 0.7; zoom -= 0.03) {
    sheet.style.zoom = zoom;
    if (sheet.getBoundingClientRect().height <= height) break;
  }
  if (sheet.getBoundingClientRect().height > height) sheet.style.zoom = 1;
  sheet.parentElement.style.width = '';
}

// ============================ fillSelect ============================
function fillSelect(sel, items, { valueKey='id', labelKey='name', placeholder='اختر...', keep=false } = {}) {
  if (!sel) return;
  const cur = keep ? sel.value : null;
  // "اختر..." دعوة للاختيار: العنوان العائم يحل محلها. أما "الكل" فهي قيمة تظهر
  const prompt = placeholder.startsWith('اختر') ? ' data-prompt' : '';
  sel.innerHTML = `<option value=""${prompt}>${esc(placeholder)}</option>`;
  items.forEach(it => {
    const o = document.createElement('option');
    o.value = it[valueKey];
    o.textContent = it[labelKey];
    sel.appendChild(o);
  });
  if (cur) sel.value = cur;
}

/** قائمة الترمات من قاعدة البيانات */
function fillTermSelect(sel, terms, allLabel = null) {
  sel.innerHTML = (allLabel ? `<option value="">${esc(allLabel)}</option>` : '')
    + terms.map(t => `<option value="${esc(t.code)}">${esc(t.name)}</option>`).join('');
}

/** "المرحلة / الصف / الفصل" ← الفصل وتحته الباقي، حتى لا يعرض العمود الجدول كله */
function classCell(path) {
  const parts = String(path || '').split(' / '), name = parts.pop();
  return `${esc(name)}${parts.length ? `<small class="muted row-sub">${esc(parts.join(' / '))}</small>` : ''}`;
}

/** الفترتان، والنهائي لو مفتوح لهذا المستخدم */
function fillExamSelect(sel, allLabel = null) {
  sel.innerHTML = (allLabel ? `<option value="">${esc(allLabel)}</option>` : '')
    + allowedExams().map(e => `<option value="${e}">${EXAMS[e]}</option>`).join('');
}
