// dates.js — التواريخ: محلية بصيغة YYYY-MM-DD، وتحويل هجري (أم القرى)، وتقسيم الترم لأسابيع

const DAY_NAMES = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const SCHOOL_DAYS = [0, 1, 2, 3, 4];   // الأحد ← الخميس

function parseISO(s) { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); }
function toISO(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function todayISO() { return toISO(new Date()); }
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function dayNum(iso) { const [y, m, d] = String(iso).split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; }
function fmtShort(d) { return d.toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'short' }); }

// ---- هجري / ميلادي ----
const _hijriText  = new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' });
const _hijriShort = new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'long' });
const _hijriNum   = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { day: '2-digit', month: '2-digit', year: 'numeric' });
const _gregText   = new Intl.DateTimeFormat('ar-EG-u-ca-gregory-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' });

/** 1448-07-16 — الصيغة المحفوظة في قاعدة البيانات */
function hijriISO(d) {
  const p = Object.fromEntries(_hijriNum.formatToParts(d).map(x => [x.type, x.value]));
  return `${parseInt(p.year)}-${p.month}-${p.day}`;
}
/** ١٦ رجب 1448 هـ */
function fmtHijri(d) { return _hijriText.format(d).replace(/\s*هـ\s*$/, '') + ' هـ'; }
function fmtHijriShort(d) { return _hijriShort.format(d); }
function fmtGregorian(d) { return _gregText.format(d) + ' م'; }
function fmtBoth(d) { return `${fmtHijri(d)} — ${fmtGregorian(d)}`; }

// ---- الأسابيع الدراسية ----
function firstSunday(start) {
  const sun = addDays(start, -start.getDay());
  return start.getDay() >= 5 ? addDays(sun, 7) : sun;   // بداية يوم جمعة/سبت → أول أحد بعدها
}

function termWeeks(t) {
  if (!t?.start_date || !t?.end_date) return [];
  const end = parseISO(t.end_date);
  let sun = firstSunday(parseISO(t.start_date));
  const weeks = [];
  while (sun <= end && weeks.length < 60) {
    const days = SCHOOL_DAYS.map(i => addDays(sun, i));
    weeks.push({ index: weeks.length + 1, days, from: toISO(days[0]), to: toISO(days[4]) });
    sun = addDays(sun, 7);
  }
  return weeks;
}

/** تاريخ نهاية الترم (خميس آخر أسبوع) من البداية وعدد الأسابيع */
function termEndFromWeeks(startIso, weeks) {
  return toISO(addDays(firstSunday(parseISO(startIso)), (weeks - 1) * 7 + 4));
}

/** رقم الأسبوع الحالي داخل قائمة أسابيع */
function currentWeekIndex(weeks) {
  const today = todayISO();
  const i = weeks.findIndex(w => today >= w.from && dayNum(today) <= dayNum(w.from) + 6);
  if (i >= 0) return i;
  return weeks.length && today > weeks[weeks.length - 1].to ? weeks.length - 1 : 0;
}

/** الترم الذي يقع فيه اليوم، أو أقرب ترم بدأ بالفعل */
function currentTerm(terms) {
  const today = todayISO();
  return terms.find(t => t.start_date <= today && today <= t.end_date)
      || [...terms].reverse().find(t => t.start_date <= today) || terms[0] || null;
}
