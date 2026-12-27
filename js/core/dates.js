// dates.js — التواريخ: محلية بصيغة YYYY-MM-DD، وتحويل هجري (أم القرى)، وتقسيم الترم لأسابيع

const DAY_NAMES = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const DEFAULT_SCHOOL_DAYS = [0, 1, 2, 3, 4];   // الأحد ← الخميس
const termDays = (term) => term?.school_days || DEFAULT_SCHOOL_DAYS;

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
const _hijriMonth = new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura', { month: 'long' });
/** 2026-12 ← ديسمبر 2026 (جمادى الآخرة / رجب) */
function monthLabel(key) {
  const [y, m] = key.split('-').map(Number), first = new Date(y, m - 1, 1);
  const hijri = [...new Set([first, new Date(y, m, 0)].map(d => _hijriMonth.format(d)))].join(' / ');
  return `${first.toLocaleDateString('ar-EG-u-nu-latn', { month: 'long', year: 'numeric' })} (${hijri})`;
}

/** للجداول: الميلادي وتحته الهجري. و fmtDates للتصدير في خانة واحدة */
const dateCell = (iso, day = false) => {
  const d = parseISO(iso);
  return `${day ? DAY_NAMES[d.getDay()] + ' ' : ''}${_gregText.format(d)}<small class="muted row-sub">${fmtHijri(d)}</small>`;
};
const fmtDates = (iso, day = false) => (iso ? `${day ? DAY_NAMES[parseISO(iso).getDay()] + ' ' : ''}${fmtBoth(parseISO(iso))}` : '');
function fmtBoth(d) { return `${fmtHijri(d)} — ${fmtGregorian(d)}`; }

// ---- الأسابيع الدراسية ----
/** الأسبوع يبدأ السبت لو المؤسسة تعمل السبت والأحد، وإلا يبدأ الأحد */
const weekStartDay = (days) => (days.includes(6) && days.includes(0) ? 6 : 0);
function weekStart(date, days) { return addDays(date, -((date.getDay() - weekStartDay(days) + 7) % 7)); }
/** أيام الدراسة في أسبوع يبدأ بهذا التاريخ، بالترتيب */
function weekDays(start, days) { return [0, 1, 2, 3, 4, 5, 6].map(i => addDays(start, i)).filter(d => days.includes(d.getDay())); }

/** بداية أول أسبوع: لو انتهت أيام الدراسة في أسبوع البداية (بداية يوم إجازة مثلاً) نبدأ من الأسبوع التالي */
function firstWeekStart(start, days) {
  const week = weekStart(start, days);
  return weekDays(week, days).at(-1) < start ? addDays(week, 7) : week;
}

/** أسابيع الترم: { index, start: أول الأسبوع, days: أيام الدراسة, from/to: أول وآخر يوم دراسة } */
function termWeeks(t) {
  if (!t?.start_date || !t?.end_date) return [];
  const days = termDays(t), weeks = [];
  for (let start = firstWeekStart(parseISO(t.start_date), days); weeks.length < 60; start = addDays(start, 7)) {
    const list = weekDays(start, days);
    if (toISO(list[0]) > t.end_date) break;
    weeks.push({ index: weeks.length + 1, start: toISO(start), days: list, from: toISO(list[0]), to: toISO(list.at(-1)) });
  }
  return weeks;
}

/** تاريخ نهاية الترم (آخر يوم دراسة في آخر أسبوع) من البداية وعدد الأسابيع */
function termEndFromWeeks(startIso, weeks, days) {
  return toISO(weekDays(addDays(firstWeekStart(parseISO(startIso), days), (weeks - 1) * 7), days).at(-1));
}

/** خيارات قائمة أسابيع، القيمة = ترتيب الأسبوع في المصفوفة */
const weekOptions = (weeks) => weeks.map((w, i) =>
  `<option value="${i}">الأسبوع ${w.index}: ${fmtShort(w.days[0])} – ${fmtShort(w.days.at(-1))}</option>`).join('');

/** فترتا الترم: { exam, label, from, to } — فارغة لو القاعدة لم تُحدَّث بعد بملف 009 */
function termPeriods(t) {
  if (!t?.period2_start) return [];
  return [
    { exam: 'p1', label: EXAMS.p1, from: t.start_date, to: toISO(addDays(parseISO(t.period2_start), -1)) },
    { exam: 'p2', label: EXAMS.p2, from: t.period2_start, to: t.end_date }
  ];
}
/** كود الفترة التي يقع فيها اليوم (أو أقرب فترة) */
const currentExam = (t) => (t?.period2_start && todayISO() >= t.period2_start ? 'p2' : 'p1');

/** رقم الأسبوع الحالي (أو آخر أسبوع بدأ) داخل قائمة أسابيع */
function currentWeekIndex(weeks) {
  const today = todayISO();
  return Math.max(0, weeks.filter(w => w.start <= today).length - 1);
}

/** أول يوم دراسة بعد اليوم داخل الترم، أو null */
function nextSchoolDay(term) {
  for (let i = 1; i <= 7; i++) {
    const d = addDays(new Date(), i);
    if (termDays(term).includes(d.getDay())) return term && toISO(d) >= term.start_date && toISO(d) <= term.end_date ? d : null;
  }
  return null;
}

/** الترم الذي يقع فيه اليوم، أو أقرب ترم بدأ بالفعل */
function currentTerm(terms) {
  const today = todayISO();
  return terms.find(t => t.start_date <= today && today <= t.end_date)
      || [...terms].reverse().find(t => t.start_date <= today) || terms[0] || null;
}
