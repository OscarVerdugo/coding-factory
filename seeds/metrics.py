"""Coding-factory metrics from metrics-log.csv.

Run: python3 c7_coding_factory/examples/metrics.py c7_coding_factory/metrics-log.csv
Only standard library, so it runs anywhere.
"""
import csv
import sys
from collections import defaultdict
from datetime import date


def to_bool(value: str) -> bool | None:
    value = value.strip().lower()
    return {"y": True, "n": False}.get(value)


def to_float(value: str) -> float | None:
    value = value.strip().replace("est", "").strip()
    return float(value) if value else None


def iso_week(day: str) -> str:
    year, week, _ = date.fromisoformat(day).isocalendar()
    return f"{year}-W{week:02d}"


def mean(values: list[float]) -> float:
    return sum(values) / len(values) if values else 0.0


def main(path: str) -> None:
    with open(path, newline="", encoding="utf-8") as f:
        rows = [r for r in csv.DictReader(f) if r.get("date")]

    if not rows:
        print("No tasks logged yet.")
        return

    by_week: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in rows:
        by_week[iso_week(row["date"])].append(row)

    print(f"{'week':<10}{'tasks':>6}{'CI 1st pass':>13}{'review rnds':>13}{'my min/task':>13}{'$/task':>9}")
    for week, items in sorted(by_week.items()):
        ci = [b for r in items if (b := to_bool(r["ci_first_pass"])) is not None]
        rounds = [v for r in items if (v := to_float(r["review_rounds"])) is not None]
        mine = [v for r in items if (v := to_float(r["my_minutes"])) is not None]
        cost = [v for r in items if (v := to_float(r["cost_usd"])) is not None]
        ci_rate = f"{100 * sum(ci) / len(ci):.0f}%" if ci else "-"
        print(f"{week:<10}{len(items):>6}{ci_rate:>13}{mean(rounds):>13.1f}{mean(mine):>13.0f}{mean(cost):>9.2f}")

    defects = [b for r in rows if (b := to_bool(r["defect_after_merge"])) is not None]
    if defects:
        print(f"\nDefect rate after merge: {100 * sum(defects) / len(defects):.0f}% of {len(defects)} tasks")

    by_risk: dict[str, list[float]] = defaultdict(list)
    for r in rows:
        if (v := to_float(r["review_rounds"])) is not None:
            by_risk[r["risk"].strip() or "?"].append(v)
    print("Review rounds by risk:", {k: round(mean(v), 1) for k, v in by_risk.items()})

    lessons = [r["lesson"] for r in rows if r.get("lesson", "").strip()]
    if lessons:
        print("\nLatest lessons:")
        for lesson in lessons[-5:]:
            print(f"  - {lesson}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "metrics-log.csv")
