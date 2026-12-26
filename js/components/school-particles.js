// school-particles.js — جزيئات تفاعلية خلف شاشة الدخول: كتب وأقلام وطلاب تربطها شبكة.
// حركة المؤشر تمد خيوطاً لما حولها، والضغط مع السحب يجذب الشبكة خلفه.

class SchoolParticles {
  // رموز Font Awesome: طالب، كتاب مفتوح، قبعة تخرج، قلم، كتاب، مصباح، ذرّة، نجمة
  static GLYPHS = ['\uf501', '\uf518', '\uf19d', '\uf303', '\uf02d', '\uf0eb', '\uf5d2', '\uf005'];
  static LINK = 130;          // أقصى مسافة بين نقطتين متصلتين
  static HOVER = 190;         // مدى خيوط المؤشر
  static GRAB = 340;          // مدى الجذب أثناء الضغط

  /** @param quiet عنصر النص الذي تخفت الرموز خلفه حتى يظل مقروءاً */
  constructor(canvas, quiet) {
    this.canvas = canvas;
    this.quiet = quiet;
    this.ctx = canvas.getContext('2d');
    this.pointer = { x: 0, y: 0, active: false, down: false };
    this.calm = matchMedia('(prefers-reduced-motion: reduce)');
    this.frame = this.frame.bind(this);
  }

  async start() {
    await document.fonts.load('900 20px "Font Awesome 6 Free"', SchoolParticles.GLYPHS[0]).catch(() => {});
    this.readColors();
    this.resize();
    this.bind();
    this.run();
  }

  bind() {
    const move = (e) => { Object.assign(this.pointer, { x: e.clientX, y: e.clientY, active: true }); };
    window.addEventListener('resize', () => { this.resize(); this.run(); });
    window.addEventListener('themechange', () => { this.readColors(); this.run(); });
    document.addEventListener('visibilitychange', () => this.run());
    this.calm.addEventListener('change', () => this.run());
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.login-card')) return;
      move(e);
      this.pointer.down = true;
      this.burst(e.clientX, e.clientY);
    });
    const release = (e) => { this.pointer.down = false; if (e.pointerType !== 'mouse') this.pointer.active = false; };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    document.documentElement.addEventListener('pointerleave', () => { this.pointer.active = this.pointer.down = false; });
  }

  readColors() {
    const css = getComputedStyle(document.documentElement);
    this.line = css.getPropertyValue('--particle').trim();
    this.accent = css.getPropertyValue('--particle-accent').trim();
  }

  resize() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const { innerWidth: w, innerHeight: h } = window;
    this.canvas.width = w * ratio; this.canvas.height = h * ratio;
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const old = this.width;
    const count = Math.round(Math.min(95, Math.max(32, w * h / 13500)));
    if (!old || count !== this.items.length) this.items = Array.from({ length: count }, (_, i) => this.create(i, w, h));
    else this.items.forEach(p => { p.x *= w / old; p.y *= h / this.height; });
    this.width = w; this.height = h;
    this.quietBox = this.quiet.getBoundingClientRect();
  }

  isQuiet({ x, y }) {
    const b = this.quietBox;
    return x > b.left - 16 && x < b.right + 16 && y > b.top - 10 && y < b.bottom + 10;
  }

  create(i, w, h) {
    const angle = Math.random() * Math.PI * 2, speed = .12 + Math.random() * .22;
    const p = { x: Math.random() * w, y: Math.random() * h, hx: Math.cos(angle) * speed, hy: Math.sin(angle) * speed, vx: 0, vy: 0, accent: i % 3 === 0,
      rest: 45 + Math.random() * 190 };   // بعدها عن المؤشر أثناء السحب، فتبقى الشبكة مفرودة
    // كل ثالث نقطة رمز تعليمي، والباقي نقاط تكمل الشبكة
    if (i % 3 === 0) Object.assign(p, { glyph: SchoolParticles.GLYPHS[(i / 3) % SchoolParticles.GLYPHS.length], size: 17 + Math.random() * 13, tilt: (Math.random() - .5) * .5 });
    else p.size = 1.4 + Math.random() * 1.8;
    return p;
  }

  /** دفعة خفيفة للخارج عند الضغط */
  burst(x, y) {
    for (const p of this.items) {
      const dx = p.x - x, dy = p.y - y, d = Math.hypot(dx, dy) || 1;
      if (d < 150) { const push = (1 - d / 150) * 5; p.vx += dx / d * push; p.vy += dy / d * push; }
    }
  }

  run() {
    cancelAnimationFrame(this.request);
    if (document.hidden) return;
    if (this.calm.matches) return this.draw();
    this.request = requestAnimationFrame(this.frame);
  }

  frame() {
    this.move();
    this.draw();
    this.request = requestAnimationFrame(this.frame);
  }

  move() {
    const { x, y, active, down } = this.pointer;
    for (const p of this.items) {
      if (active && down) {
        const dx = x - p.x, dy = y - p.y, d = Math.hypot(dx, dy) || 1;
        if (d < SchoolParticles.GRAB) { const pull = (d - p.rest) * .006; p.vx += dx / d * pull; p.vy += dy / d * pull; }
      }
      p.vx *= .94; p.vy *= .94;
      p.x += p.hx + p.vx; p.y += p.hy + p.vy;
      const edge = 30;
      if (p.x < -edge) p.x = this.width + edge; else if (p.x > this.width + edge) p.x = -edge;
      if (p.y < -edge) p.y = this.height + edge; else if (p.y > this.height + edge) p.y = -edge;
    }
  }

  draw() {
    const { ctx, items, pointer } = this;
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.lineWidth = 1;
    ctx.strokeStyle = this.line;
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) this.link(items[i], items[j], SchoolParticles.LINK, .34);
    }
    if (pointer.active && !this.calm.matches) {
      ctx.strokeStyle = this.accent;
      ctx.lineWidth = pointer.down ? 1.6 : 1.1;
      for (const p of items) this.link(pointer, p, pointer.down ? SchoolParticles.GRAB : SchoolParticles.HOVER, .85);
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const p of items) {
      ctx.fillStyle = p.accent ? this.accent : this.line;
      ctx.globalAlpha = p.glyph ? (this.isQuiet(p) ? .16 : .82) : .7;
      if (p.glyph) {
        ctx.save();
        ctx.translate(p.x, p.y); ctx.rotate(p.tilt);
        ctx.font = `900 ${p.size}px "Font Awesome 6 Free"`;
        ctx.fillText(p.glyph, 0, 0);
        ctx.restore();
      } else { ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, 7); ctx.fill(); }
    }
    ctx.globalAlpha = 1;
  }

  link(a, b, max, alpha) {
    const dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy;
    if (d2 > max * max) return;
    this.ctx.globalAlpha = (1 - Math.sqrt(d2) / max) * alpha;
    this.ctx.beginPath(); this.ctx.moveTo(a.x, a.y); this.ctx.lineTo(b.x, b.y); this.ctx.stroke();
  }
}
