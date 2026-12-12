"""Write docs/database_inventory.csv and the per-table appendix of docs/DATABASE_INVENTORY.md (DBL-01).

Usage (any migrated database; sizes are only meaningful on one with realistic data):
  PSQL=psql PGHOST=... PGDATABASE=... python3 tools/db-inventory/generate.py [--no-measure]

The summary at the top of docs/DATABASE_INVENTORY.md is written by hand; this script replaces everything after the
line "<!-- generated: tables -->". It stops with an error if a table has no annotation or an annotation names a table
the database does not have, so the inventory cannot silently miss a table.
"""

from __future__ import annotations

import csv
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import annotations as ann  # noqa: E402
import catalog as cat  # noqa: E402

ROOT = cat.ROOT
CSV_PATH = ROOT / "docs" / "database_inventory.csv"
MD_PATH = ROOT / "docs" / "DATABASE_INVENTORY.md"
MARK = "<!-- generated: tables -->"
CON = {"p": "PK", "u": "UNIQUE", "f": "FK", "x": "EXCLUDE"}
LARGE = ("jsonb", "json", "text", "bytea", "[]")


def kb(n: int) -> str:
    return f"{n / 1024:.0f} kB" if n < 1024 * 1024 else f"{n / 1024 / 1024:.1f} MB"


def deps(t: dict) -> str:
    parts = []
    for c in t["constraints"] or []:
        if c["type"] == "f":
            parts.append("FK " + c["def"].replace("FOREIGN KEY ", "").replace(" REFERENCES ", " → "))
        elif c["type"] in "ux":
            parts.append(f"{CON[c['type']]} {c['def'].split('(', 1)[-1].rstrip(')')}")
    if t["referenced_by"]:
        parts.append("被引用：" + ", ".join(t["referenced_by"]))
    if t["triggers"]:
        parts.append("觸發器：" + ", ".join(t["triggers"]))
    rls = "RLS 強制" if t["rls_forced"] else "RLS" if t["rls"] else "無 RLS"
    if t["policies"]:
        rls += "（" + ", ".join(t["policies"]) + "）"
    parts.append(rls)
    if t["grants"]:
        parts.append("權限：" + "; ".join(f"{r}={p}" for r, p in sorted(t["grants"].items())))
    if t["unlogged"]:
        parts.append("UNLOGGED")
    return " | ".join(parts)


def refs_text(lst: list[str]) -> str:
    return "; ".join(lst) if lst else "（程式內沒有）"


def main() -> None:
    tables = cat.catalog(measure_rows="--no-measure" not in sys.argv)
    names = [f"{t['schema']}.{t['table']}" for t in tables]
    missing = sorted(set(names) - set(ann.ANNOTATIONS))
    extra = sorted(set(ann.ANNOTATIONS) - set(names))
    if missing or extra:
        sys.exit(f"annotations out of date. missing: {missing} unknown: {extra}")
    classes = {"KEEP", "COMPACT", "AGGREGATE", "TTL", "CACHE", "REMOVE"}
    bad = sorted(n for n, a in ann.ANNOTATIONS.items() if a["decision"] not in classes)
    unexplained = sorted(n for n, a in ann.ANNOTATIONS.items()
                         if a["decision"] in ("KEEP", "COMPACT") and not ann.KEEP_REASONS.get(n))
    if bad or unexplained:
        sys.exit(f"decision not one of {sorted(classes)}: {bad}; KEEP/COMPACT without a reason: {unexplained}")
    refs = cat.code_refs(names)

    rows = []
    for t, n in zip(tables, names):
        a = ann.ANNOTATIONS[n]
        cols = t["columns"] or []
        large = [c["name"] for c in cols if any(k in c["type"] for k in LARGE)]
        rows.append({
            "schema": t["schema"], "table": t["table"],
            "columns": ", ".join(f"{c['name']} {c['type']}{'' if c['nullable'] else ' NOT NULL'}" for c in cols),
            "large_columns": ", ".join(large),
            "purpose": a["purpose"], "source": a["source"],
            "readers": refs_text(refs[n]["read"]), "writers": refs_text(refs[n]["write"]),
            "frequency": a["frequency"],
            "est_rows": t["est_rows"], "avg_row_bytes": t.get("avg_row_bytes") or "",
            "table_bytes": t["table_bytes"], "index_bytes": t["index_bytes"], "toast_bytes": t["toast_bytes"],
            "duplicate": a["duplicate"], "derivable": a["derivable"], "long_term": a["long_term"],
            "dependencies": deps(t), "impact": a["impact"], "retention": a["retention"],
            "condition": a["condition"], "method": a["method"], "backup": a["backup"], "privacy": a["privacy"],
            "sensitive": a["sensitive"], "decision": a["decision"], "status": a["status"],
            "evidence": a["evidence"], "keep_reason": ann.KEEP_REASONS.get(n, ""),
        })

    with CSV_PATH.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
        for asset in ann.OTHER_ASSETS:
            name, kind, purpose, writer, growth, retention, decision, status, evidence = asset
            w.writerow({"schema": kind, "table": name, "purpose": purpose, "source": writer, "frequency": growth,
                        "retention": retention, "decision": decision, "status": status, "evidence": evidence})

    out = [MARK, "", "## 附錄 A：每張資料表", ""]
    out.append("大小與列數取自本機負載測試資料庫（不是正式環境）。讀寫位置由 `tools/db-inventory/catalog.py` 掃描程式碼"
               "（不含測試）。欄位編號對應 Owner 規格第 3 節的 20 項。")
    out.append("")
    for r in rows:
        out += [
            f"### `{r['schema']}.{r['table']}` — {r['decision']}（{r['status']}）",
            "",
            f"1. **欄位**：{r['columns']}",
            f"2. **目的**：{r['purpose']}",
            f"3. **來源**：{r['source']}",
            f"4. **讀取**：{r['readers']}",
            f"5. **寫入**：{r['writers']}",
            f"6. **寫入頻率**：{r['frequency']}",
            f"7. **每列平均**：{r['avg_row_bytes'] or '—'} 位元組（{r['est_rows']} 列）",
            f"8. **容量**：表 {kb(r['table_bytes'])}、索引 {kb(r['index_bytes'])}、TOAST {kb(r['toast_bytes'])}",
            f"9. **重複**：{r['duplicate']}",
            f"10. **可推導**：{r['derivable']}",
            f"11. **長期保存**：{r['long_term']}"
            + (f"（保留理由：{r['keep_reason']}）" if r["keep_reason"] else ""),
            f"12. **依賴**：{r['dependencies']}",
            f"13. **清理影響**：{r['impact']}",
            f"14. **保存期限**：{r['retention']}",
            f"15. **清理條件**：{r['condition']}",
            f"16. **清理方式**：{r['method']}",
            f"17. **備份／封存**：{r['backup']}",
            f"18. **隱私／刪帳號**：{r['privacy']}",
            f"19. **財務／安全／排名／稽核**：{r['sensitive']}",
            f"20. **決策與證據**：{r['decision']}，{r['status']}" + (f"；{r['evidence']}" if r["evidence"] else ""),
            "",
        ]
    out += ["## 附錄 B：遊戲資料庫以外的資料", "",
            "| 資產 | 類型 | 目的 | 寫入 | 成長 | 目前保存 | 決策 | 狀態 | 證據 |",
            "| --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
    for a in ann.OTHER_ASSETS:
        out.append("| " + " | ".join(x.replace("|", "／") for x in a) + " |")
    out.append("")

    md = MD_PATH.read_text(encoding="utf-8") if MD_PATH.exists() else MARK + "\n"
    head = md.split(MARK, 1)[0]
    MD_PATH.write_text(head + "\n".join(out), encoding="utf-8")
    # the repo's format check covers docs; keep the generated file in the same style
    subprocess.run(["pnpm", "exec", "prettier", "--write", str(MD_PATH)], cwd=ROOT, check=False, capture_output=True)
    counts: dict[str, int] = {}
    for r in rows:
        counts[r["decision"]] = counts.get(r["decision"], 0) + 1
    print(f"{len(rows)} tables, {len(ann.OTHER_ASSETS)} other assets; decisions: {counts}")


if __name__ == "__main__":
    main()
