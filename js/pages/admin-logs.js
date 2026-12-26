// admin-logs.js — عرض سجل الأخطاء (للمطوّر فقط)

class ErrorLogPanel {
  static LIMIT = 500;

  constructor() {
    this.rows = [];
    this.table = new DataTable('log-list', {
      name: 'logs', title: 'سجل الأخطاء', search: 'بحث في السجل', empty: ['circle-check', 'لا توجد أخطاء مسجلة'],
      rowClass: r => (r.resolved ? 'is-resolved' : ''),
      columns: [
        { label: 'الوقت', value: r => ErrorLogPanel.when(r.occurred_at) },
        { label: 'النوع', value: r => r.exception_type,
          html: r => `<span class="badge badge-${r.severity === 'error' ? 'danger' : 'warning'}">${esc(r.exception_type)}</span>` },
        { label: 'الرسالة', value: r => r.message, html: r => `<div class="cell-clip" title="${esc(r.message)}">${esc(r.message)}</div>` },
        { label: 'الملف', value: ErrorLogPanel.place, html: r => `<bdi dir="ltr"><code>${esc(ErrorLogPanel.place(r))}</code></bdi>` },
        { label: 'الكلاس والدالة', value: ErrorLogPanel.method, html: r => `<bdi dir="ltr"><code>${esc(ErrorLogPanel.method(r))}</code></bdi>` },
        { label: 'المستخدم', value: r => [r.user_name, ROLE_LABELS[r.user_role]].filter(Boolean).join(' — ') }
      ],
      actions: r => `<button type="button" class="btn btn-sm btn-secondary" data-log="${r.id}">${icon('eye')} التفاصيل</button>`
    });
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
    this.table.message(emptyState('spinner', 'جاري التحميل...'));
    let q = _supabase.from('error_logs').select('*').order('occurred_at', { ascending: false }).limit(ErrorLogPanel.LIMIT);
    if ($('log-severity').value) q = q.eq('severity', $('log-severity').value);
    if ($('log-status').value) q = q.eq('resolved', $('log-status').value === 'resolved');
    const { data, error } = await q;
    if (error) return this.table.message(errorHint(error));
    this.rows = data;
    this.table.setRows(data);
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
