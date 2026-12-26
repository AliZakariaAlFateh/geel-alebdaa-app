// phone.js — أرقام الجوال: اختيار الدولة والتحقق حسب الدولة (مكتبة intl-tel-input)
// كل الأرقام تُحفظ بالصيغة الدولية الموحدة E.164 مثل ‎+966501234567

const Phone = {
  defaultCountry: 'sa',

  /** دول تظهر في قائمة معاينة Excel؛ أي دولة أخرى تُكتب برقمها الدولي (+...) */
  commonCountries: ['sa', 'ae', 'kw', 'qa', 'bh', 'om', 'eg', 'jo', 'ye', 'sy', 'iq', 'lb', 'ps', 'sd', 'ma', 'tn', 'dz', 'ly', 'pk', 'in', 'bd', 'tr', 'us', 'gb'],

  countryName(iso) {
    return new Intl.DisplayNames(['ar'], { type: 'region' }).of(iso.toUpperCase());
  },

  /** أرقام عربية ← إنجليزية، وحذف الفواصل، و 00 ← + */
  clean(raw) {
    return String(raw ?? '')
      .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
      .replace(/[^\d+]/g, '')
      .replace(/^00/, '+');
  },

  /** يرجع { ok, e164 }. الرقم الفارغ صحيح (اختياري). */
  parse(raw, iso) {
    let num = Phone.clean(raw);
    if (!num) return { ok: !String(raw ?? '').trim(), e164: null };
    const utils = intlTelInput.utils;
    const dial = intlTelInput.getCountryData().find(c => c.iso2 === iso)?.dialCode;
    // Excel يحذف علامة + من 966501234567
    if (!num.startsWith('+') && dial && num.startsWith(dial) && !utils.isValidNumber(num, iso)) num = '+' + num;
    if (!utils.isValidNumber(num, iso)) return { ok: false, e164: null };
    return { ok: true, e164: utils.formatNumber(num, iso, utils.numberFormat.E164) };
  },

  /** كود الدولة من كتابات مختلفة: SA / السعودية / +966 / 966 */
  toCountry(value) {
    const v = String(value ?? '').trim().toLowerCase();
    if (!v) return Phone.defaultCountry;
    const digits = Phone.clean(v).replace('+', '');
    const hit = intlTelInput.getCountryData().find(c =>
      c.iso2 === v || (digits && c.dialCode === digits && c.priority === 0) || Phone.countryName(c.iso2) === v);
    return hit?.iso2 || Phone.defaultCountry;
  },

  /** دليل كتابة رقم الجوال لكل دولة: { example: '51 234 5678', starts: '5', digits: '9' } — من مكتبة الأرقام نفسها */
  guide(iso) {
    Phone._guides ||= {};
    if (Phone._guides[iso]) return Phone._guides[iso];
    const { utils } = intlTelInput;
    const dial = intlTelInput.getCountryData().find(c => c.iso2 === iso)?.dialCode;
    const sample = dial ? utils.getExampleNumber(iso, false, utils.numberType.MOBILE, true).slice(dial.length + 1) : '';
    if (!sample) return { example: '', starts: '', digits: '' };
    // نجرب بدايات وأطوالاً مختلفة ونسأل المكتبة أيها رقم جوال صحيح
    const tail = (sample + '1234567890').slice(2);
    const firsts = [...Array(9)].map((_, i) => i + 1), seconds = [...Array(10).keys()];
    const starts = new Set(), lengths = [];
    for (let len = 6; len <= 12; len++) {
      const ok = firsts.filter(a => seconds.some(b => {
        const number = `+${dial}${a}${b}${tail.slice(0, len - 2)}`;
        // المقارنة تستبعد الأرقام المكتوبة ببادئة محلية زائدة
        return utils.isValidNumber(number, iso, ['MOBILE']) && utils.formatNumber(number, iso, utils.numberFormat.E164) === number;
      }));
      if (ok.length) { lengths.push(len); ok.forEach(a => starts.add(a)); }
    }
    return Phone._guides[iso] = {
      example: utils.getExampleNumber(iso, false, utils.numberType.MOBILE, false).replace(`+${dial}`, '').trim(),
      starts: starts.size && starts.size <= 4 ? [...starts].sort().join(' أو ') : '',
      digits: lengths.length > 1 ? `${lengths[0]}–${lengths.at(-1)}` : String(lengths[0] || sample.length)
    };
  },

  /** يحوّل input عادي إلى حقل جوال بقائمة دول، ويرجع { value(), isValid(), clear() } */
  attach(input) {
    const iti = intlTelInput(input, {
      initialCountry: Phone.defaultCountry,
      countryOrder: Phone.commonCountries,
      separateDialCode: true,
      strictMode: true,
      dropdownContainer: document.body,
      autoPlaceholder: 'aggressive',
      customPlaceholder: (_, country) => Phone.guide(country.iso2).example || ' ',
      i18n: Phone.arabic()
    });
    // سطر إرشادي ثابت تحت الحقل: يبدأ بكام وكم رقم، ويعدّ الأرقام أثناء الكتابة
    const hint = document.createElement('small');
    hint.className = 'phone-hint';
    input.closest('.form-group')?.append(hint);
    const showHint = () => {
      const { starts, digits } = Phone.guide(iti.getSelectedCountryData().iso2);
      const typed = Phone.clean(input.value).replace(/^0/, '').length;
      const done = typed > 0 && state().ok;
      hint.classList.toggle('is-ok', done);
      hint.innerHTML = done ? `${icon('circle-check')} رقم صحيح` : typed ? `كتبت ${typed} من ${digits} أرقام`
        : [starts && `يبدأ بـ ${starts}`, digits && `${digits} أرقام بدون صفر البداية`].filter(Boolean).join(' • ');
    };
    const state = () => Phone.parse(input.value, iti.getSelectedCountryData().iso2);
    showHint();
    const mark = () => input.classList.toggle('input-error', !state().ok);
    input.addEventListener('blur', mark);
    input.addEventListener('countrychange', () => { if (input.value) mark(); showHint(); });
    input.addEventListener('input', () => { input.classList.remove('input-error'); showHint(); });
    return {
      value: () => state().e164,
      isValid: () => { mark(); return state().ok; },
      clear: () => { iti.setNumber(''); input.classList.remove('input-error'); showHint(); }
    };
  },

  arabic() {
    if (!Phone._i18n) {
      Phone._i18n = {
        selectedCountryAriaLabel: 'الدولة المختارة', noCountrySelected: 'اختر الدولة',
        countryListAriaLabel: 'قائمة الدول', searchPlaceholder: 'ابحث عن الدولة', zeroSearchResults: 'لا نتائج',
        ...Object.fromEntries(intlTelInput.getCountryData().map(c => [c.iso2, Phone.countryName(c.iso2)]))
      };
    }
    return Phone._i18n;
  },

  /** للعرض: رقم من اليسار لليمين */
  html(e164) { return e164 ? `<bdi dir="ltr">${esc(e164)}</bdi>` : '<span class="muted">—</span>'; }
};
