// logger.js — سجل الأخطاء المركزي
// يلتقط أي خطأ عند العميل ويحفظ: الملف، الكلاس، الدالة، السطر، نوع الـ Exception، والـ stack
// في جدول error_logs. لو المستخدم غير متصل أو لم يسجل دخوله يُحفظ محلياً ويُرسل لاحقاً.

class ErrorLogger {
  static QUEUE_KEY = 'geel-error-queue';
  static MAX_QUEUE = 50;
  static DEDUPE_MS = 10000;
  static LEAVE_MS = 3000;

  constructor() {
    this.user = null;
    this.client = null;
    this.recent = new Map();
    this.leavingAt = 0;

    // المتصفح يقطع الطلبات الجارية عند الانتقال لصفحة أخرى: هذا ليس عطلاً في الشبكة
    for (const event of ['beforeunload', 'pagehide']) window.addEventListener(event, () => { this.leavingAt = Date.now(); });

    window.addEventListener('error', (e) => {
      if (e.target && e.target !== window) {   // فشل تحميل ملف (سكربت/صورة/تنسيق)
        const url = e.target.src || e.target.href || '';
        this.write({ exception_type: 'ResourceError', message: `فشل تحميل الملف: ${url}`, severity: 'warning' });
      } else {
        this.capture(e.error || new Error(e.message), { source: 'window.onerror' },
          { file: ErrorLogger.shortFile(e.filename), line: e.lineno, col: e.colno });
      }
    }, true);
    window.addEventListener('unhandledrejection', (e) => {
      const err = e.reason instanceof Error ? e.reason : new Error(String(e.reason?.message || e.reason));
      this.capture(err, { source: 'unhandledrejection' });
    });
  }

  // ---- الواجهة العامة ----

  /** سجّل خطأ تم التقاطه في try/catch. */
  capture(err, context = {}, fallbackFrame = null) {
    if (!err || err.__logged) return;
    if (ErrorLogger.isDatabaseError(err)) return;   // سُجّل بالفعل من طبقة الاتصال بقاعدة البيانات
    const frame = ErrorLogger.originFrame(err.stack) || fallbackFrame || {};
    this.write({
      exception_type: err.name || 'Error',
      message: err.message || String(err),
      stack: err.stack, frame, context
    });
    try { err.__logged = true; } catch { /* كائن مجمّد */ }
  }

  setUser(profile) {
    this.user = profile;
    this.flush();
  }

  /** يربط السجل بعميل Supabase: أي رد خطأ يُسجَّل باسم الدالة التي طلبته. */
  instrument(client) {
    const rawFrom = client.from.bind(client);
    const rawRpc = client.rpc.bind(client);
    this.client = { insert: (rows) => rawFrom('error_logs').insert(rows) };

    client.from = (table) => this.trace(rawFrom(table), `table:${table}`, new Error().stack);
    client.rpc = (fn, ...args) => this.trace(rawRpc(fn, ...args), `rpc:${fn}`, new Error().stack);
    return client;
  }

  // ---- الداخلي ----

  trace(builder, operation, stack) {
    if (typeof builder.fetch !== 'function') return builder;
    const send = builder.fetch;
    builder.fetch = async (...args) => {
      let res;
      try {
        res = await send(...args);
      } catch (err) {
        if (err.name !== 'AbortError' && Date.now() - this.leavingAt > ErrorLogger.LEAVE_MS) {
          this.write({ exception_type: 'NetworkError', message: err.message, stack, severity: 'warning',
            frame: ErrorLogger.originFrame(stack), context: { operation } });
        }
        throw err;
      }
      if (!res.ok) {
        const body = await res.clone().json().catch(() => ({}));
        if (body.code !== 'PGRST116') {   // "لا يوجد صف" ليست خطأ
          this.write({
            // P0001 = رفض مقصود من قواعد النظام (صلاحيات/تحقق) وليس عطلاً
            exception_type: `DatabaseError ${body.code || res.status}`,
            severity: body.code === 'P0001' ? 'warning' : 'error',
            message: body.message || `HTTP ${res.status}`,
            stack, frame: ErrorLogger.originFrame(stack),
            context: { operation, status: res.status, hint: body.hint || undefined }
          });
        }
      }
      return res;
    };
    return builder;
  }

  write({ exception_type, message, stack = null, frame = null, context = null, severity = 'error' }) {
    const f = frame || {};
    const key = [exception_type, message, f.file, f.line].join('|');
    const now = Date.now();
    if (now - (this.recent.get(key) || 0) < ErrorLogger.DEDUPE_MS) return;
    this.recent.set(key, now);

    console.error(`[${exception_type}] ${message}`, f.file ? `@ ${f.cls ? f.cls + '.' : ''}${f.fn || '?'} (${f.file}:${f.line})` : '');
    this.enqueue({
      occurred_at: new Date(now).toISOString(),
      user_name: this.user?.full_name || null,
      user_role: this.user?.role || null,
      severity,
      page: location.pathname.split('/').pop() || 'login.html',
      file_name: f.file || null,
      class_name: f.cls || null,
      function_name: f.fn || null,
      line_no: f.line || null,
      column_no: f.col || null,
      exception_type,
      message: String(message).slice(0, 2000),
      stack: stack ? String(stack).slice(0, 8000) : null,
      context: context && JSON.stringify(context).length < 3500 ? context : null,
      user_agent: navigator.userAgent.slice(0, 300)
    });
    this.flush();
  }

  readQueue() {
    try { return JSON.parse(localStorage.getItem(ErrorLogger.QUEUE_KEY)) || []; } catch { return []; }
  }
  saveQueue(q) {
    try { localStorage.setItem(ErrorLogger.QUEUE_KEY, JSON.stringify(q.slice(-ErrorLogger.MAX_QUEUE))); } catch { /* التخزين ممتلئ */ }
  }
  enqueue(row) { this.saveQueue([...this.readQueue(), row]); }

  async flush() {
    if (!this.client || !this.user || this.flushing) return;
    const batch = this.readQueue();
    if (!batch.length) return;
    this.flushing = true;
    try {
      const { error } = await this.client.insert(batch);
      if (!error) this.saveQueue(this.readQueue().slice(batch.length));
    } catch { /* سيُعاد الإرسال في الصفحة التالية */ }
    finally { this.flushing = false; }
  }

  static isDatabaseError(err) {
    return err.code !== undefined && err.details !== undefined && err.hint !== undefined;
  }

  static shortFile(url) {
    if (!url) return null;
    return url.startsWith(location.origin) ? decodeURIComponent(url.slice(location.origin.length + 1)).split('?')[0] : url;
  }

  /** أول سطر في الـ stack من ملفات المشروع نفسه (وليس المكتبات أو السجل). */
  static originFrame(stack) {
    for (const line of String(stack || '').split('\n')) {
      // Chrome/Edge:  at async Class.method (url:1:2)   |   Safari/Firefox:  method@url:1:2
      const m = line.match(/^\s*at (?:async )?(?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/) || line.match(/^(.*?)@(.+?):(\d+):(\d+)$/);
      if (!m || !m[2].startsWith(location.origin) || m[2].includes('/core/logger.js')) continue;
      const name = (m[1] || '').replace(/^new /, '').replace(/ \[as .+\]$/, '');
      if (name.endsWith('callRpc')) continue;   // غلاف عام: المهم الدالة التي استدعته
      const dot = name.lastIndexOf('.');
      return {
        file: ErrorLogger.shortFile(m[2]), line: Number(m[3]), col: Number(m[4]),
        cls: dot > 0 ? name.slice(0, dot).replace(/^Function\./, '') : null,
        fn: (dot > 0 ? name.slice(dot + 1) : name) || '(مستوى الملف)'
      };
    }
    return null;
  }
}

const Logger = new ErrorLogger();
