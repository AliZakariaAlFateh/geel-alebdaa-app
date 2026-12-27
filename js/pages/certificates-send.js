// certificates-send.js — إرسال الشهادات لأولياء الأمور بالواتساب
// كل ولي أمر يصله رابط سري لشهادة ابنه يفتحه بدون حساب (certificate.html). ميزة يفعّلها المطوّر.

class CertificateSender {
  static MAX = 200;   // قائمة أطول من فصلين أو ثلاثة لا تُرسل في جلسة واحدة

  /** grades = صفوف الدرجات المعروضة؛ كل طالب يظهر مرة واحدة */
  async open(grades) {
    this.term = $('f-term').value;
    this.exam = $('f-exam').value;
    this.label = [this.term ? termLabel(this.term) : 'كل الترمات', examLabel(this.exam)].filter(Boolean).join(' — ');
    this.students = [...new Map(grades.map(g => [g.student_id, { id: g.student_id, name: g.students?.full_name || '', phone: g.students?.guardian_phone }])).values()];
    if (!this.students.length) return toast('اعرض الشهادات أولاً', 'warning');
    if (this.students.length > CertificateSender.MAX) return toast(`القائمة ${this.students.length} طالب — اختر الفصل أولاً`, 'warning');
    let links;
    try {
      links = await callRpc('get_certificate_links', { p_student_ids: this.students.map(s => s.id), p_term: this.term, p_exam: this.exam });
    } catch (e) { return showError('تعذّر تجهيز الروابط', e); }
    this.students = this.students.map(s => ({ ...s, ...links.find(l => l.student_id === s.id) }));

    const missing = this.students.filter(s => !s.phone).length;
    Swal2.fire({
      title: 'إرسال الشهادات بالواتساب', width: 760, showConfirmButton: false, showCloseButton: true, customClass: { popup: 'swal-rtl' },
      html: `<p class="muted">شهادة كل المواد — ${esc(this.label)}. يفتح واتساب برسالة جاهزة لكل ولي أمر، وأنت تضغط إرسال داخله.</p>
        ${missing ? `<p class="hint">${icon('triangle-exclamation')} ${missing} طالب بدون جوال ولي أمر — أضفه من لوحة التحكم.</p>` : ''}
        <div class="row-actions" style="justify-content:center; margin-bottom:12px;">
          <button type="button" class="btn btn-whatsapp" id="cs-next">${icon('paper-plane')} إرسال التالي</button><b id="cs-progress"></b></div>
        <div class="table-scroll" style="max-height:46vh;"><table class="data-table"><thead><tr><th>الطالب</th><th>جوال ولي الأمر</th><th>الحالة</th><th></th></tr></thead><tbody id="cs-list"></tbody></table></div>`,
      didOpen: () => {
        this.render();
        $('cs-next').onclick = () => this.send(this.students.find(s => s.phone && !s.sent_at));
        $('cs-list').onclick = (e) => {
          const { send, copy } = e.target.closest('button')?.dataset || {};
          if (send) this.send(this.students.find(s => String(s.id) === send));
          if (copy) this.copy(this.students.find(s => String(s.id) === copy));
        };
      }
    });
  }

  render() {
    const reachable = this.students.filter(s => s.phone), sent = reachable.filter(s => s.sent_at);
    $('cs-progress').textContent = `${sent.length} من ${reachable.length}`;
    $('cs-next').disabled = sent.length === reachable.length;
    $('cs-list').innerHTML = this.students.map(s => `<tr><td><b>${esc(s.name)}</b></td><td>${Phone.html(s.phone)}</td>
      <td>${s.sent_at ? `<span class="badge badge-success">فُتحت الرسالة</span><small class="muted row-sub">${fmtShort(new Date(s.sent_at))}</small>` : '<span class="badge badge-partial">لم تُرسل</span>'}</td>
      <td><div class="row-actions">${s.phone ? `<button type="button" class="btn btn-sm btn-whatsapp" data-send="${s.id}">${icon('paper-plane')} ${s.sent_at ? 'إعادة' : 'إرسال'}</button>` : ''}
        <button type="button" class="btn btn-sm btn-ghost" data-copy="${s.id}">${icon('link')} نسخ الرابط</button></div></td></tr>`).join('');
  }

  /** الرمز بعد # لا يصل لسجلات الخادم */
  static link(s) { return `${SITE_URL}certificate.html#${s.token}`; }

  message(s) {
    return `السلام عليكم ورحمة الله وبركاته\nولي أمر الطالب: ${s.name}\nيسر ${Brand.name} إرسال شهادة ${this.term || this.exam ? this.label : 'الطالب'}:\n${CertificateSender.link(s)}\n`
      + 'الرابط خاص بكم وصالح لمدة 90 يوماً، ويمكن حفظ الشهادة منه بصيغة PDF.';
  }

  async send(s) {
    if (!s) return;
    WhatsApp.open(s.phone, this.message(s));   // قبل أي انتظار حتى لا يمنعه المتصفح كنافذة منبثقة
    s.sent_at = new Date().toISOString();
    this.render();
    const { error } = await _supabase.rpc('mark_certificate_sent', { p_token: s.token });
    if (error) Logger.capture(error);
  }

  async copy(s) {
    try { await navigator.clipboard.writeText(CertificateSender.link(s)); } catch { return prompt('انسخ الرابط:', CertificateSender.link(s)); }
    Swal2.isVisible() && ($('cs-progress').textContent = `تم نسخ رابط ${s.name}`);
  }
}
