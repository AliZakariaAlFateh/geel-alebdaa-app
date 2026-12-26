"""مزامنة حضور نظام بصمة الوجه مع منصة جيل الإبداع.

يعمل على نفس الجهاز (أو الشبكة) الموجود عليه نظام البصمة: يقرأ جدول الحضور فقط،
ويرسله للمنصة عبر HTTPS بمفتاح ربط سري. لا يكتب أي شيء في قاعدة بيانات نظام البصمة.

    python sync_attendance.py                 مزامنة اليوم
    python sync_attendance.py 2026-12-24      مزامنة يوم محدد
    python sync_attendance.py --dry-run       عرض ما سيُرسل بدون إرسال
    python sync_attendance.py --inspect       عرض أسماء الجداول والأعمدة فقط (لتجهيز الاستعلام)

لا يُرسل أي شيء إلا إذا كانت "enabled": true في config.json.
"""
import argparse
import datetime as dt
import json
import logging
import re
import sqlite3
import sys
import time
import urllib.error
import urllib.request
from logging.handlers import RotatingFileHandler
from pathlib import Path

HERE = Path(__file__).resolve().parent
BATCH = 500
RETRIES = 4
STATUSES = {"present", "absent", "late", "excused"}

log = logging.getLogger("face-sync")


def setup_logging():
    log.setLevel(logging.INFO)
    fmt = logging.Formatter("%(asctime)s %(levelname)s %(funcName)s:%(lineno)d %(message)s")
    file = RotatingFileHandler(HERE / "sync.log", maxBytes=1_000_000, backupCount=5, encoding="utf-8")
    for handler in (file, logging.StreamHandler()):
        handler.setFormatter(fmt)
        log.addHandler(handler)


def connect(cfg):
    """اتصال للقراءة فقط بقاعدة نظام البصمة."""
    if cfg["driver"] == "sqlite":
        return sqlite3.connect(Path(cfg["connection"]).resolve().as_uri() + "?mode=ro", uri=True)
    import pyodbc  # SQL Server / MySQL / PostgreSQL / Access عبر ODBC
    return pyodbc.connect(cfg["connection"], timeout=15, readonly=True)


def list_tables(cfg):
    """{ الجدول: [أعمدته] } — أسماء فقط، بدون قراءة أي بيانات أو صور."""
    conn = connect(cfg)
    try:
        cur = conn.cursor()
        if cfg["driver"] == "sqlite":
            cur.execute("SELECT m.name, c.name, c.type FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type = 'table'")
        else:
            cur.execute("SELECT TABLE_SCHEMA + '.' + TABLE_NAME, COLUMN_NAME, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS "
                        "ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION" if "SQL Server" in cfg["connection"] else
                        "SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS ORDER BY TABLE_NAME, ORDINAL_POSITION")
        tables = {}
        for table, column, kind in cur.fetchall():
            tables.setdefault(table, []).append(f"{column} ({kind})")
        return tables
    finally:
        conn.close()


def read_rows(cfg, day):
    """ينفذ استعلام الإعدادات. علامة ? = تاريخ اليوم المطلوب."""
    conn = connect(cfg)
    try:
        cur = conn.cursor()
        query = cfg["query"]
        cur.execute(query, [day.isoformat()] * query.count("?"))
        names = [c[0].lower() for c in cur.description]
        return [dict(zip(names, row)) for row in cur.fetchall()]
    finally:
        conn.close()


def to_time(value):
    """وقت الدخول بصيغة HH:MM:SS من datetime / time / نص، أو None."""
    if value in (None, ""):
        return None
    if isinstance(value, (dt.datetime, dt.time)):
        return value.strftime("%H:%M:%S")
    match = re.search(r"(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*([AaPp][Mm])?", str(value))
    if not match:
        raise ValueError(f"وقت غير مفهوم: {value!r}")
    hour, minute, second, half = int(match[1]), int(match[2]), int(match[3] or 0), (match[4] or "").lower()
    if half:
        hour = hour % 12 + (12 if half == "pm" else 0)
    return dt.time(hour, minute, second).strftime("%H:%M:%S")


def normalize(row, day, cfg):
    national_id = str(row.get("national_id") or "").strip()
    if not national_id:
        return None
    check_in = to_time(row.get("check_in"))
    raw = row.get("status")
    status = cfg.get("status_map", {}).get(str(raw), str(raw).lower() if raw is not None else None)
    if status is None:  # النظام لا يسجل حالة: نستنتجها من وقت الدخول
        late_after = to_time(cfg.get("late_after"))
        status = "absent" if not check_in else "late" if late_after and check_in > late_after else "present"
    if status not in STATUSES:
        raise ValueError(f"حالة غير معروفة {raw!r} — أضفها إلى status_map في config.json")
    return {"national_id": national_id, "att_date": day.isoformat(), "status": status, "check_in": check_in}


def send(cfg, rows):
    url = cfg["supabase_url"].rstrip("/") + "/rest/v1/rpc/ingest_gate_attendance"
    body = json.dumps({"p_key": cfg["sync_key"], "p_rows": rows}).encode("utf-8")
    headers = {"Content-Type": "application/json", "apikey": cfg["supabase_anon_key"]}
    for attempt in range(1, RETRIES + 1):
        try:
            request = urllib.request.Request(url, data=body, headers=headers, method="POST")
            with urllib.request.urlopen(request, timeout=30) as res:
                return json.load(res)
        except urllib.error.HTTPError as err:
            detail = err.read().decode("utf-8", "replace")
            if err.code < 500 or attempt == RETRIES:  # خطأ في المفتاح/البيانات: الإعادة لن تفيد
                raise RuntimeError(f"رفض الخادم الطلب ({err.code}): {detail}") from err
        except urllib.error.URLError:
            if attempt == RETRIES:
                raise
        time.sleep(5 * attempt)


def main():
    parser = argparse.ArgumentParser(description="مزامنة حضور بصمة الوجه")
    parser.add_argument("day", nargs="?", type=dt.date.fromisoformat, default=dt.date.today())
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--inspect", action="store_true")
    parser.add_argument("--config", type=Path, default=HERE / "config.json")
    args = parser.parse_args()

    cfg = json.loads(args.config.read_text(encoding="utf-8-sig"))
    if args.inspect:
        for table, columns in list_tables(cfg).items():
            print(f"{table}: {', '.join(columns)}")
        return
    if not args.dry_run and cfg.get("enabled") is not True:
        log.warning('الربط غير مفعّل: لم يُرسل شيء. للتفعيل اجعل "enabled": true في config.json')
        return
    rows = [r for r in (normalize(row, args.day, cfg) for row in read_rows(cfg, args.day)) if r]
    log.info("يوم %s: تمت قراءة %d سجل", args.day, len(rows))
    if args.dry_run:
        print(json.dumps(rows[:10], ensure_ascii=False, indent=2))
        return
    if not rows:
        return
    saved, unmatched = 0, []
    for i in range(0, len(rows), BATCH):
        result = send(cfg, rows[i:i + BATCH])
        saved += result["saved"]
        unmatched += result["unmatched"]
    log.info("تم حفظ %d طالب", saved)
    if unmatched:
        log.warning("%d رقم هوية غير موجود في المنصة: %s", len(unmatched), ", ".join(unmatched[:50]))


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    setup_logging()
    try:
        main()
    except Exception:
        log.exception("فشلت المزامنة")
        sys.exit(1)
