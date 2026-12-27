// whatsapp.js — فتح محادثة واتساب برسالة جاهزة (wa.me). المستخدم هو من يضغط إرسال داخل واتساب.

const WhatsApp = {
  /** phone بالصيغة الدولية المحفوظة +9665... */
  url: (phone, text) => `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`,
  open(phone, text) { window.open(WhatsApp.url(phone, text), '_blank', 'noopener'); }
};
