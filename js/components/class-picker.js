// class-picker.js — اختيار (المرحلة / الصف / الفصل / المادة)
// المعلم يرى فصوله ومواده المسندة فقط، والخيار الوحيد يُحدد تلقائياً،
// ويتذكر آخر اختيار أثناء التنقل بين الصفحات.

class ClassPicker {
  static MEMORY_KEY = 'geel-class-picker';

  /**
   * ids: { stage, grade, cls, subject } — onChange(key) يُستدعى بعد أي تغيير
   * canChange(key) (اختياري): لو رجّع false يعود الاختيار السابق كما كان
   */
  constructor({ ids, staff, subjectPlaceholder = 'اختر المادة', onChange, canChange = async () => true }) {
    this.el = Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, $(id)]));
    this.staff = staff;
    this.subjectPlaceholder = subjectPlaceholder;
    this.onChange = onChange;
    this.canChange = canChange;
  }

  get classId() { return this.el.cls.value; }
  get subjectId() { return this.el.subject.value; }
  get subject() { return this.data.subjects.find(s => String(s.id) === this.subjectId) || null; }
  get className() {
    return ['stage', 'grade', 'cls'].map(k => this.el[k].selectedOptions[0]?.text).join(' / ');
  }
  get hasAssignments() { return this.staff || this.data.links.length > 0; }

  async load() {
    const get = async (query) => { const { data, error } = await query; if (error) throw error; return data; };
    const [stages, grades, classes, subjects, links] = await Promise.all([
      get(_supabase.from('stages').select('id, name').order('sort_order')),
      get(_supabase.from('grade_levels').select('id, name, stage_id').order('sort_order')),
      get(_supabase.from('classes').select('id, name, grade_level_id').order('name')),
      get(_supabase.from('subjects').select('*').order('name')),
      // سياسة الحماية ترجع للمعلم إسناداته فقط
      this.staff ? [] : get(_supabase.from('teacher_class_subjects').select('class_id, subject_id'))
    ]);
    if (this.staff) {
      this.data = { stages, grades, classes, subjects, links };
    } else {
      const myClasses = classes.filter(c => links.some(l => l.class_id === c.id));
      const myGrades = grades.filter(g => myClasses.some(c => c.grade_level_id === g.id));
      this.data = {
        links, subjects, classes: myClasses, grades: myGrades,
        stages: stages.filter(s => myGrades.some(g => g.stage_id === s.id))
      };
    }

    this.select(this.recall());
    this.remember();
    ['stage', 'grade', 'cls', 'subject'].forEach(k => this.el[k].addEventListener('change', async () => {
      if (!await this.canChange(k)) { this.select(this.recall()); return; }
      this.refresh(k);
      this.remember();
      this.onChange(k);
    }));
  }

  /** يفتح فصلاً ومادة محددين (رابط من صفحة أخرى) */
  show(classId, subjectId) {
    const cls = this.data.classes.find(c => String(c.id) === String(classId));
    const grade = cls && this.data.grades.find(g => g.id === cls.grade_level_id);
    if (!grade) return;
    this.select({ stage: grade.stage_id, grade: grade.id, cls: cls.id, subject: subjectId });
    this.remember();
  }

  select(want) {
    this.fill('stage', this.data.stages, 'اختر المرحلة', want.stage);
    this.refresh('stage', want);
  }

  /** يعيد ملء القوائم التابعة للقائمة التي تغيرت */
  refresh(changed, want = {}) {
    const { grades, classes, subjects, links } = this.data;
    const same = (a, b) => String(a) === String(b);
    if (changed === 'stage') {
      this.fill('grade', grades.filter(g => same(g.stage_id, this.el.stage.value)), 'اختر الصف', want.grade);
    }
    if (changed === 'stage' || changed === 'grade') {
      this.fill('cls', classes.filter(c => same(c.grade_level_id, this.el.grade.value)), 'اختر الفصل', want.cls);
    }
    if (changed !== 'subject') {
      const allowed = this.staff ? subjects
        : subjects.filter(s => links.some(l => same(l.class_id, this.classId) && l.subject_id === s.id));
      this.fill('subject', allowed, this.subjectPlaceholder, want.subject || this.subjectId);
    }
  }

  fill(key, items, placeholder, wanted) {
    const el = this.el[key];
    fillSelect(el, items, { placeholder });
    if (wanted && items.some(i => String(i.id) === String(wanted))) el.value = wanted;
    else if (items.length === 1 && !(key === 'subject' && this.staff)) el.value = items[0].id;
  }

  remember() {
    sessionStorage.setItem(ClassPicker.MEMORY_KEY,
      JSON.stringify(Object.fromEntries(Object.entries(this.el).map(([k, el]) => [k, el.value]))));
  }
  recall() {
    try { return JSON.parse(sessionStorage.getItem(ClassPicker.MEMORY_KEY)) || {}; } catch { return {}; }
  }
}
