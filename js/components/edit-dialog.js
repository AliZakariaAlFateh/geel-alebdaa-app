// edit-dialog.js — نافذة تعديل عامة لأي صف: الحقول تُعرّف كقائمة، والجوال بالتحقق حسب الدولة

/** onSaved يُستدعى بعد الحفظ لتحديث الشاشة */
async function editItem({ table, id, title, fields, onSaved }) {
  const html = fields.map((f, i) => `
    <div class="form-group">
      <label for="swal-f-${i}">${f.label}</label>
      ${f.type === 'select'
        ? `<select id="swal-f-${i}" class="form-control">
            ${f.options.map(o => `<option value="${o.value}" ${String(f.value) === String(o.value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
          </select>`
        : `<input id="swal-f-${i}" class="form-control" type="${f.type || 'text'}" placeholder=" "
            value="${esc(f.value ?? '')}" ${f.type === 'tel' ? 'dir="ltr"' : ''} min="${f.min ?? ''}" max="${f.max ?? ''}">`}
    </div>
  `).join('');

  const phones = {};
  const r = await Swal2.fire({
    title,
    html,
    didOpen: () => fields.forEach((f, i) => { if (f.type === 'tel') phones[f.key] = Phone.attach($(`swal-f-${i}`)); }),
    showCancelButton: true,
    confirmButtonText: `${icon('floppy-disk')} حفظ`,
    cancelButtonText: 'إلغاء',
    confirmButtonColor: BRAND,
    cancelButtonColor: '#64748b',
    customClass: { popup: 'swal-rtl' },
    preConfirm: () => {
      const values = {};
      for (const [i, f] of fields.entries()) {
        if (phones[f.key] && !phones[f.key].isValid()) {
          Swal2.showValidationMessage(`${f.label}: الرقم غير صحيح للدولة المختارة`);
          return false;
        }
        values[f.key] = phones[f.key] ? phones[f.key].value() : $(`swal-f-${i}`).value.trim();
      }
      return values;
    }
  });

  if (!r.isConfirmed) return;

  loadingDialog('جاري الحفظ...', '');
  const { error } = await _supabase.from(table).update(r.value).eq('id', id).select('id').single();
  await closeDialog();

  if (error) return showError('فشل التعديل', error);
  toast('تم التعديل', 'success');
  await onSaved();
}
