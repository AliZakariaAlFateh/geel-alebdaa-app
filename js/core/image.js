// image.js — اختيار صورة من الجهاز وتصغيرها قبل الحفظ، فتُحفظ كنص صغير في قاعدة البيانات

const ImageFile = {
  TYPES: ['image/png', 'image/jpeg', 'image/webp'],

  /** يفتح نافذة اختيار ملف ويرجع File أو null */
  pick() {
    return new Promise((resolve) => {
      const input = Object.assign(document.createElement('input'), { type: 'file', accept: ImageFile.TYPES.join() });
      input.onchange = () => resolve(input.files[0] || null);
      input.oncancel = () => resolve(null);
      input.click();
    });
  },

  /** size = أكبر بعد بالبكسل. square = قص مربع من المنتصف. maxChars = حد القاعدة، ونقلل الجودة ثم المقاس حتى ندخل فيه */
  async shrink(file, { size, square = false, maxChars }) {
    if (!ImageFile.TYPES.includes(file.type)) throw new Error('اختر صورة بصيغة PNG أو JPG أو WebP');
    const url = URL.createObjectURL(file);
    try {
      const img = Object.assign(new Image(), { src: url });
      await img.decode().catch(() => { throw new Error('تعذّر قراءة الصورة — الملف تالف أو ليس صورة'); });
      const { naturalWidth: w, naturalHeight: h } = img;
      const side = Math.min(w, h);
      const [sx, sy, sw, sh] = square ? [(w - side) / 2, (h - side) / 2, side, side] : [0, 0, w, h];
      for (let target = size; target >= 64; target = Math.round(target * 0.75)) {
        const scale = Math.min(1, target / Math.max(sw, sh));
        const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(sw * scale), height: Math.round(sh * scale) });
        canvas.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.9, 0.75]) {
          const data = canvas.toDataURL('image/webp', quality);   // متصفح لا يدعم webp يرجع PNG تلقائياً
          if (data.length <= maxChars) return data;
        }
      }
      throw new Error('الصورة كبيرة جداً — اختر صورة أصغر');
    } finally { URL.revokeObjectURL(url); }
  }
};
