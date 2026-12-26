# الربط مع نظام بصمة الوجه (SmartAttendanceDB)

> **الحالة: جاهز وغير مفعّل.** المنصة تعمل بدونه بالكامل. لا يُرسل البرنامج أي شيء حتى يوجد `config.json`
> وفيه `"enabled": true`. الاستعلام في `config.example.json` مثال مؤقت حتى نعرف جداول SmartAttendanceDB الحقيقية.

## لماذا بهذه الطريقة؟

نظام البصمة داخل شبكة المدرسة، والمنصة على الإنترنت. لو المنصة هي التي "تسحب"، لازم نفتح
قاعدة بيانات المدرسة للإنترنت، وهذا خطر أمني. الأفضل أن **يرسل** جهاز البصمة الحضور للمنصة:

- لا نفتح أي منفذ في شبكة المدرسة، والبرنامج يقرأ جدول الحضور فقط (بدون كتابة).
- يتكرر كل 10 دقائق من 7:05 إلى 9:00، فالطالب المتأخر تتحدث حالته تلقائياً.
- لو انقطع الإنترنت تعوّضه المحاولة التالية، وكل محاولة مسجلة في `sync.log`.

الحضور المُرسل هو حضور **البوابة**: يعبّئ الحالة مبدئياً للمعلم في كل حصة، والمعلم يؤكد أو يعدّل ثم يحفظ،
لأن الطالب قد يحضر الصباح ويغيب عن حصة معينة.

## التركيب (مرة واحدة على جهاز نظام البصمة)

1. ثبّت Python 3.10 أو أحدث، ثم: `pip install pyodbc` (غير مطلوب لو قاعدة البيانات SQLite).
2. انسخ `config.example.json` باسم `config.json` وعدّل:
   - `sync_key`: من لوحة التحكم ← الإعدادات ← إنشاء مفتاح الربط.
   - `connection` و `driver`: ‏`odbc` لـ SQL Server / MySQL / PostgreSQL، أو `sqlite` مع مسار الملف.
   - `query`: استعلام يرجع `national_id` و `status` و `check_in`، وعلامة `?` مكان التاريخ.
     لو النظام لا يسجل حالة، احذف `status` من الاستعلام وتُستنتج من وقت الدخول و `late_after`.
   - لمعرفة أسماء الجداول والأعمدة: `python sync_attendance.py --inspect` (أسماء فقط، بدون بيانات أو صور الطلاب).
3. جرّب بدون إرسال: `python sync_attendance.py --dry-run`، ثم اجعل `"enabled": true` وأرسل: `python sync_attendance.py`
4. اجعلها تلقائية (PowerShell كمسؤول، من داخل هذا المجلد):

```powershell
$action = New-ScheduledTaskAction -Execute (Get-Command python).Source -Argument "sync_attendance.py" -WorkingDirectory (Get-Location).Path
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday,Monday,Tuesday,Wednesday,Thursday -At 7:05am
$trigger.Repetition = (New-ScheduledTaskTrigger -Once -At 7:05am -RepetitionInterval (New-TimeSpan -Minutes 10) -RepetitionDuration (New-TimeSpan -Hours 2)).Repetition
Register-ScheduledTask -TaskName "Geel Face Sync" -Action $action -Trigger $trigger -Description "مزامنة حضور بصمة الوجه"
```

## ملاحظات

- الربط بين النظامين برقم الهوية، فلازم يكون مسجلاً لكل طالب في المنصة.
- `config.json` يحتوي مفتاحاً سرياً — لا ترفعه على GitHub (مستثنى في `.gitignore`).
