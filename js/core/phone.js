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

  /** يحوّل input عادي إلى حقل جوال بقائمة دول، ويرجع { value(), isValid(), clear() } */
  attach(input) {
    const iti = intlTelInput(input, {
      initialCountry: Phone.defaultCountry,
      countryOrder: Phone.commonCountries,
      separateDialCode: true,
      strictMode: true,
      dropdownContainer: document.body,
      i18n: Phone.arabic()
    });
    const state = () => Phone.parse(input.value, iti.getSelectedCountryData().iso2);
    const mark = () => input.classList.toggle('input-error', !state().ok);
    input.addEventListener('blur', mark);
    input.addEventListener('countrychange', () => { if (input.value) mark(); });
    input.addEventListener('input', () => input.classList.remove('input-error'));
    return {
      value: () => state().e164,
      isValid: () => { mark(); return state().ok; },
      clear: () => { iti.setNumber(''); input.classList.remove('input-error'); }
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
