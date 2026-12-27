// app.js — نقطة البداية: يشغّل الصفحة المطلوبة
document.addEventListener('DOMContentLoaded', async () => {
  const pages = {
    login:        () => initLoginPage(),
    developer:    () => new DeveloperPage().init(),
    admin:        () => initAdminPage(),
    dashboard:    () => new GradebookPage().init(),
    attendance:   () => new AttendancePage().init(),
    evaluations:  () => new EvaluationsPage().init(),
    followup:     () => new FollowupPage().init(),
    fees:         () => new FeesPage().init(),
    'shared-certificate': () => initSharedCertificate(),
    certificates: () => initCertificatesPage()
  };
  try {
    await pages[document.body.dataset.page]?.();
  } catch (e) {
    showError('خطأ غير متوقع', e);
  }
});
