// admin-logs.js — عرض سجل الأخطاء (المدير فقط)

class ErrorLogPanel {
  static LIMIT = 500;

  constructor() {
    this.rows = [];
    ['log-severity', 'log-status'].forEach(id => { $(id).onchange = () => this.load(); });
    $('log-refresh').onclick = () => this.load();
    $('log-download').onclick = () => this.download();
    $('log-clear').onclick = () => this.clearOld();
    $('log-list').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-log]');
      if (btn) this.details(this.rows.find(r => String(r.id) === btn.dataset.log));
    });
  }

  static when(iso) { return new Date(iso).toLocaleString('ar-EG-u-nu-latn', { dateStyle: 'short', timeStyle: 'medium' }); }
  static place(r) { return r.file_name ? `${r.file_name}:${r.line_no}` : '—'; }
  static method(r) { return [r.class_name, r.function_name].filter(Boolean).join('.') || '—'; }

  async load() {
    const root = $('log-list');
    root.innerHTML = emptyState('spinner', 'جاري التحميل...');
    let q = _supabase.from('error_logs').select('*').order('occurred_at', { ascending: false }).limit(ErrorLogPanel.LIMIT);
    if ($('log-severity').value) q = q.eq('severity', $('log-severity').value);
    if ($('log-status').value) q = q.eq('resolved', $('log-status').value === 'resolved');
    const { data, error } = await q;
    if (error) { root.innerHTML = errorHint(error); return; }
    this.rows = data;
    if (!data.length) { root.innerHTML = emptyState('circle-check', 'لا توجد أخطاء مسجلة'); return; }
    root.innerHTML = `
      <table class="data-table">
        <thead><tr><th>الوقت</th><th>النوع</th><th>الرسالة</th><th>الملف / الكلاس والدالة</th><th>المستخدم</th><th></th></tr></thead>
        <tbody>${data.map(r => `
          <tr class="${r.resolved ? 'is-resolved' : ''}">
            <td>${ErrorLogPanel.when(r.occurred_at)}</td>
            <td><span class="badge badge-${r.severity === 'error' ? 'danger' : 'warning'}">${esc(r.exception_type)}</span></td>
            <td class="cell-clip" title="${esc(r.message)}">${esc(r.message)}</td>
            <td><bdi dir="ltr"><code>${esc(ErrorLogPanel.place(r))}</code></bdi><br>
              <bdi dir="ltr"><code>${esc(ErrorLogPanel.method(r))}</code></bdi></td>
            <td>${esc(r.user_name || '')} <small class="muted">${esc(ROLE_LABELS[r.user_role] || '')}</small></td>
            <td><button type="button" class="btn btn-sm btn-secondary" data-log="${r.id}">تفاصيل</button></td>
          </tr>`).join('')}</tbody>
      </table>`;
  }

  async details(r) {
    const line = (k, v) => v ? `<tr><th>${k}</th><td><bdi>${esc(v)}</bdi></td></tr>` : '';
    const res = await Swal2.fire({
      title: 'تفاصيل الخطأ', width: 820, showCancelButton: true, cancelButtonText: 'إغلاق', reverseButtons: true,
      confirmButtonText: r.resolved ? 'إعادة فتح' : 'تم الحل', confirmButtonColor: BRAND,
      customClass: { popup: 'swal-rtl' },
      html: `<table class="data-table log-details"><tbody>
          ${line('الرسالة', r.message)}${line('نوع الـ Exception', r.exception_type)}${line('الملف', ErrorLogPanel.place(r))}
          ${line('الكلاس', r.class_name)}${line('الدالة', r.function_name)}${line('الصفحة', r.page)}
          ${line('العملية', r.context?.operation)}${line('الوقت', ErrorLogPanel.when(r.occurred_at))}
          ${line('المستخدم', r.user_name)}${line('المتصفح', r.user_agent)}
        </tbody></table>${r.stack ? `<pre class="log-stack" dir="ltr">${esc(r.stack)}</pre>` : ''}`
    });
    if (!res.isConfirmed) return;
    const { error } = await _supabase.from('error_logs').update({ resolved: !r.resolved }).eq('id', r.id);
    if (error) return showError('فشل التحديث', error);
    this.load();
  }

  /** ملف errors.log نصي — مناسب للإرسال للمطور */
  download() {
    if (!this.rows.length) return toast('لا توجد أخطاء للتنزيل', 'warning');
    const text = this.rows.map(r => [
      `[${r.occurred_at}] ${r.severity.toUpperCase()} ${r.exception_type}: ${r.message}`,
      `  file: ${ErrorLogPanel.place(r)} | method: ${ErrorLogPanel.method(r)} | page: ${r.page} | user: ${r.user_name || '-'} (${r.user_role || '-'})`,
      r.context ? `  context: ${JSON.stringify(r.context)}` : '',
      r.stack ? r.stack.split('\n').map(l => `    ${l}`).join('\n') : ''
    ].filter(Boolean).join('\n')).join('\n\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    a.download = `errors-${todayISO()}.log`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async clearOld() {
    if (!await confirmDialog('تنظيف السجل؟', 'سيتم حذف الأخطاء المحلولة، وكل ما هو أقدم من 90 يوماً.')) return;
    const limit = addDays(new Date(), -90).toISOString();
    const { error } = await _supabase.from('error_logs').delete().or(`resolved.eq.true,occurred_at.lt.${limit}`);
    if (error) return showError('فشل التنظيف', error);
    toast('تم تنظيف السجل', 'success');
    this.load();
  }
}
