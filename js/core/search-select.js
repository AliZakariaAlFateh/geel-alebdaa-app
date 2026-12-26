// search-select.js — بحث داخل كل القوائم المنسدلة في النظام
// يعمل تلقائياً على أي <select class="form-control"> حتى لو أُضيف لاحقاً (نوافذ، جداول).
// الـ select الأصلي يبقى مصدر القيمة؛ نستبدل النافذة المنسدلة فقط بقائمة فيها بحث وتمرير ناعم.

const SearchSelect = {
  current: null,   // { select, panel, input, list, items, active }

  init() {
    const target = (e) => { const s = e.target.closest?.('select.form-control'); return s && !s.multiple && !s.disabled ? s : null; };

    document.addEventListener('mousedown', (e) => {
      const select = target(e);
      if (select && e.button === 0) { e.preventDefault(); SearchSelect.toggle(select); }
      else if (SearchSelect.current && !SearchSelect.current.panel.contains(e.target)) SearchSelect.close();
    }, true);

    // اللمس: نمنع قائمة الجوال الأصلية عند النقر، ونترك السحب للتمرير
    let start = null;
    document.addEventListener('touchstart', (e) => { start = target(e) && [e.touches[0].clientX, e.touches[0].clientY]; }, { passive: true, capture: true });
    document.addEventListener('touchend', (e) => {
      const select = target(e), t = e.changedTouches[0];
      if (!select || !start || Math.hypot(t.clientX - start[0], t.clientY - start[1]) > 10) return;
      e.preventDefault();
      SearchSelect.toggle(select);
    }, { passive: false, capture: true });

    document.addEventListener('keydown', (e) => {
      const select = target(e);
      if (!select || e.ctrlKey || e.metaKey || e.altKey) return;
      const typed = e.key.length === 1 && e.key !== ' ';
      if (!typed && !['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      SearchSelect.open(select, typed ? e.key : '');
    }, true);

    window.addEventListener('scroll', (e) => { if (!SearchSelect.current?.panel.contains(e.target)) SearchSelect.place(); }, true);
    window.addEventListener('resize', () => SearchSelect.place());
  },

  toggle(select) {
    if (SearchSelect.current?.select === select) SearchSelect.close(true);
    else SearchSelect.open(select);
  },

  open(select, query = '') {
    SearchSelect.close();
    const label = select.closest('.form-group')?.querySelector('label')?.textContent || '';
    const panel = document.createElement('div');
    panel.className = 'select-panel';
    panel.innerHTML = `
      <div class="select-search">${icon('magnifying-glass')}
        <input type="text" role="combobox" aria-expanded="true" aria-controls="select-list" aria-label="بحث: ${esc(label)}"
          placeholder="ابحث..." autocomplete="off" spellcheck="false"></div>
      <ul class="select-list" id="select-list" role="listbox" aria-label="${esc(label)}"></ul>`;
    document.body.append(panel);

    // "اختر..." مجرد دعوة للاختيار، فلا تظهر كخيار
    const items = [...select.options].filter(o => !o.disabled && !o.hasAttribute('data-prompt'))
      .map(option => ({ option, text: option.text, key: normalizeText(option.text) }));
    const cur = SearchSelect.current = { select, panel, items, active: -1, input: panel.querySelector('input'), list: panel.querySelector('ul') };
    select.classList.add('is-open');
    select.closest('.form-group')?.classList.add('is-open');

    cur.input.value = query;
    cur.input.oninput = () => SearchSelect.render();
    panel.onkeydown = (e) => SearchSelect.onKey(e);
    cur.list.onclick = (e) => { const li = e.target.closest('[data-i]'); if (li) SearchSelect.choose(Number(li.dataset.i)); };
    cur.list.onmousemove = (e) => { const li = e.target.closest('[data-i]'); if (li) SearchSelect.setActive([...cur.list.children].indexOf(li), false); };
    SearchSelect.render();
    SearchSelect.place();
    cur.input.focus({ preventScroll: true });
  },

  render() {
    const { select, input, list, items } = SearchSelect.current;
    const query = normalizeText(input.value);
    const words = query.split(' ').filter(Boolean);
    // المطابق للعبارة كاملة أولاً، ثم المطابق لكلماتها متفرقة
    const shown = items.map((item, i) => ({ ...item, i })).filter(item => words.every(w => item.key.includes(w)))
      .sort((a, b) => b.key.includes(query) - a.key.includes(query));
    list.innerHTML = shown.map((item, n) => {
      const chosen = item.option.index === select.selectedIndex;
      return `<li role="option" id="select-opt-${n}" data-i="${item.i}" aria-selected="${chosen}">
        <span>${esc(item.text)}</span>${chosen ? icon('check') : ''}</li>`;
    }).join('') || '<li class="select-empty">لا نتائج مطابقة</li>';
    const chosenAt = shown.findIndex(item => item.option.index === select.selectedIndex);
    SearchSelect.current.active = -1;
    if (shown.length) SearchSelect.setActive(words.length || chosenAt < 0 ? 0 : chosenAt, true, 'instant');
  },

  setActive(n, scroll = true, behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth') {
    const cur = SearchSelect.current;
    cur.list.querySelector('.is-active')?.classList.remove('is-active');
    const li = cur.list.children[n];
    if (!li?.dataset.i) return;
    cur.active = n;
    li.classList.add('is-active');
    cur.input.setAttribute('aria-activedescendant', li.id);
    if (scroll) cur.list.scrollTo({ top: li.offsetTop - (cur.list.clientHeight - li.offsetHeight) / 2, behavior });
  },

  onKey(e) {
    e.stopPropagation();   // حتى لا تُغلق نافذة التعديل خلف القائمة
    const cur = SearchSelect.current;
    const count = cur.list.querySelectorAll('[data-i]').length;
    const move = { ArrowDown: 1, ArrowUp: -1, PageDown: 7, PageUp: -7 }[e.key];
    if (move) { e.preventDefault(); if (count) SearchSelect.setActive(Math.max(0, Math.min(count - 1, cur.active + move))); }
    else if (e.key === 'Enter') { e.preventDefault(); const li = cur.list.children[cur.active]; if (li?.dataset.i) SearchSelect.choose(Number(li.dataset.i)); }
    else if (e.key === 'Escape') { e.preventDefault(); SearchSelect.close(true); }
    else if (e.key === 'Tab') SearchSelect.close(true);
  },

  choose(i) {
    const { select, items } = SearchSelect.current;
    const changed = select.selectedIndex !== items[i].option.index;
    select.selectedIndex = items[i].option.index;
    SearchSelect.close(true);
    if (!changed) return;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  },

  close(refocus = false) {
    const cur = SearchSelect.current;
    if (!cur) return;
    SearchSelect.current = null;
    cur.panel.remove();
    cur.select.classList.remove('is-open');
    cur.select.closest('.form-group')?.classList.remove('is-open');
    if (refocus) cur.select.focus({ preventScroll: true });
  },

  /** يلاحق مكان الحقل أثناء التمرير، ويفتح لأعلى لو المساحة تحته ضيقة */
  place() {
    const cur = SearchSelect.current;
    if (!cur) return;
    const r = cur.select.getBoundingClientRect();
    if (!cur.select.isConnected || !r.width || r.bottom < 0 || r.top > innerHeight) return SearchSelect.close();
    const { style } = cur.panel;
    const width = Math.min(Math.max(r.width, 310), innerWidth - 16);
    const below = innerHeight - r.bottom - 12, above = r.top - 12;
    const up = below < 240 && above > below;
    style.width = `${width}px`;
    style.left = `${Math.max(8, Math.min(r.right - width, innerWidth - width - 8))}px`;
    style.maxHeight = `${Math.min(330, up ? above : below)}px`;
    style.top = up ? 'auto' : `${r.bottom + 4}px`;
    style.bottom = up ? `${innerHeight - r.top + 4}px` : 'auto';
  }
};

SearchSelect.init();
