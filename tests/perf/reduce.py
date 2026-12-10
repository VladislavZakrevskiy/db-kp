"""Reduce a k6 JSON stream. Every measured issue fails the gate on every step.

Per-run mode writes result.json and metrics.csv for one (rate, repeat) directory.
Aggregate mode reads every repeat of one run tree, reports median/IQR per step and
fails when the median p95 exceeds the committed baseline by the 1.5x threshold.
"""
import csv
import gzip
import json
import math
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

CYCLE = [
    "schedule",
    "schedule",
    "patient",
    "patient",
    "chart",
    "resultQueue",
    "resultQueue",
    "monthly",
    "book",
    "protocol",
]
READ = {"schedule", "patient", "chart", "resultQueue", "monthly"}
WRITE = {"book", "protocol"}
READ_P95_MS, WRITE_P95_MS = 100, 150
READ_P99_MS, WRITE_P99_MS = 300, 500


def percentile(values, p):
    if not values:
        return None
    values = sorted(values)
    n = (len(values) - 1) * p
    return round(values[math.floor(n)] + (n % 1) * (values[math.ceil(n)] - values[math.floor(n)]), 3)


def slo(op):
    return (READ_P95_MS, READ_P99_MS) if op in READ else (WRITE_P95_MS, WRITE_P99_MS)


def per_run(run, rate, repeat, warm, measure, mode):
    cycle = CYCLE
    ops = list(dict.fromkeys(cycle))
    sent, ok, timeouts, drops = Counter(), Counter(), Counter(), Counter()
    latency, errors = defaultdict(list), defaultdict(Counter)
    with gzip.open(run / "samples.json.gz", "rt") as stream:
        for line in stream:
            event = json.loads(line)
            if event["type"] != "Point":
                continue
            metric, data = event["metric"], event["data"]
            tags = data["tags"]
            if metric == "dropped_iterations":
                phase, lane = tags["scenario"].split("_")
                drops[phase, cycle[int(lane)]] += int(data["value"])
            if metric not in ("mis_sent", "mis_response_ms"):
                continue
            key = (tags["phase"], tags["op"])
            if metric == "mis_sent":
                sent[key] += int(data["value"])
            else:
                latency[key].append(data["value"])
                if tags["result"] == "ok":
                    ok[key] += 1
                else:
                    errors[key][tags["result"]] += 1
                    timeouts[key] += tags["timeout"] == "true"

    # Independent before/after totals, plus attribution through request ID -> appointment -> audit entity.
    def counts(filename):
        return list(map(int, (run / filename).read_text().split()))

    before, after = counts("before.tsv"), counts("after.tsv")
    if len(before) != 6 or len(after) != 6:
        raise ValueError("incomplete database counts")
    deltas = [b - a for a, b in zip(before, after)]
    book = [ok[(p, "book")] for p in ("warmup", "measure")]
    expected = [sum(book), sum(book), book[0], book[1], book[0], book[1]]
    db_ok = deltas == expected
    rows, issues = [], []
    for phase, seconds in [("warmup", warm), ("measure", measure)]:
        n = rate * seconds
        planned = Counter({op: cycle.count(op) * (n // 10) for op in ops}) + Counter(cycle[: n % 10])
        for label in ops + ["ALL"]:
            keys = [(phase, op) for op in (ops if label == "ALL" else [label])]
            ms = [v for key in keys for v in latency[key]]
            codes = sum((errors[key] for key in keys), Counter())
            dispatched = sum(sent[k] for k in keys)
            success = sum(ok[k] for k in keys)
            plan = sum(planned[k[1]] for k in keys)
            r = dict(rate=rate, repeat=repeat, phase=phase, op=label, planned=plan, sent=dispatched,
                     success=success, errors=sum(codes.values()), timeouts=sum(timeouts[k] for k in keys),
                     unfinished=dispatched - len(ms), planned_minus_sent=plan - dispatched,
                     dropped_iterations=sum(drops[k] for k in keys),
                     useful_rps=round(success / seconds, 4), p50_ms=percentile(ms, .5),
                     p95_ms=percentile(ms, .95), p99_ms=percentile(ms, .99),
                     error_codes=json.dumps(codes, sort_keys=True))
            rows.append(r)
            where = f"{rate}rps/{repeat}/{phase}/{label}"
            if r["errors"] or r["timeouts"] or r["unfinished"] or r["dropped_iterations"]:
                issues.append(f"{where}: errors={r['errors']} timeouts={r['timeouts']} "
                              f"unfinished={r['unfinished']} drops={r['dropped_iterations']}")
            if label == "ALL" and phase == "measure" and success < n * .99:
                issues.append(f"{where}: {success}/{n} below 99%")
            if phase == "measure" and label != "ALL":
                p95, p99 = slo(label)
                if not success:
                    issues.append(f"{where}: no successful replies")
                if r["p95_ms"] is None or r["p95_ms"] > p95:
                    issues.append(f"{where}: p95={r['p95_ms']} > {p95} ms")
                if r["p99_ms"] is None or r["p99_ms"] > p99:
                    issues.append(f"{where}: p99={r['p99_ms']} > {p99} ms")
    if not db_ok:
        issues.append(f"appointment/audit deltas {deltas} != {expected}")
    result = dict(target_rate=rate, repeat=repeat, mode=mode, db_expected=expected, db_actual=deltas,
                  db_ok=db_ok, slo=dict(read_p95=READ_P95_MS, write_p95=WRITE_P95_MS,
                                        read_p99=READ_P99_MS, write_p99=WRITE_P99_MS),
                  issues=issues, meets_target=not issues)
    (run / "result.json").write_text(json.dumps(result, indent=2) + "\n")
    with (run / "metrics.csv").open("w", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=rows[0])
        writer.writeheader()
        writer.writerows(rows)
    print(json.dumps(result))
    if issues:
        sys.exit(1)


def aggregate(out):
    values = defaultdict(list)
    run_issues = []
    for result_file in sorted(out.glob("*rps-*/result.json")):
        result = json.loads(result_file.read_text())
        for issue in result.get("issues", []):
            run_issues.append(f"{result_file.parent.name}: {issue}")
    for metrics in sorted(out.glob("*rps-*/metrics.csv")):
        for row in csv.DictReader(metrics.open()):
            if row["phase"] != "measure":
                continue
            key = (int(row["rate"]), row["op"])
            for field in ("p50_ms", "p95_ms", "p99_ms"):
                if row[field] != "":
                    values[key + (field,)].append(float(row[field]))
    steps, issues = [], list(run_issues)
    for rate in sorted({key[0] for key in values}):
        ops = {}
        for op in list(dict.fromkeys(CYCLE)) + ["ALL"]:
            samples = {field: values.get((rate, op, field), []) for field in ("p50_ms", "p95_ms", "p99_ms")}
            if not samples["p95_ms"]:
                continue
            entry = {"repeats": len(samples["p95_ms"])}
            for field in ("p50_ms", "p95_ms", "p99_ms"):
                entry[field] = percentile(samples[field], .5)
                entry[field.replace("_ms", "_iqr_ms")] = round(
                    (percentile(samples[field], .75) or 0) - (percentile(samples[field], .25) or 0), 3)
            if op != "ALL":
                p95, p99 = slo(op)
                if entry["p95_ms"] > p95:
                    issues.append(f"{rate}rps/median/{op}: p95={entry['p95_ms']} > {p95} ms")
                if entry["p99_ms"] > p99:
                    issues.append(f"{rate}rps/median/{op}: p99={entry['p99_ms']} > {p99} ms")
            ops[op] = entry
        steps.append({"rate": rate, "ops": ops})
    baseline_file = out / "baseline.json"
    baseline = json.loads(baseline_file.read_text()) if baseline_file.exists() else None
    if baseline is None:
        issues.append("baseline.json is missing")
    else:
        factor = float(baseline.get("threshold", 1.5))
        for step in steps:
            allowed = baseline.get("p95", {}).get(str(step["rate"]), {})
            for op, limit in allowed.items():
                got = step["ops"].get(op, {}).get("p95_ms")
                if got is None:
                    issues.append(f"{step['rate']}rps/median/{op}: missing in run")
                elif got > float(limit) * factor:
                    issues.append(f"{step['rate']}rps/median/{op}: p95={got} > "
                                  f"{round(float(limit) * factor, 3)} ms ({factor}x baseline {limit})")
    summary = dict(generated_at=datetime.now(timezone.utc).isoformat(), baseline=baseline,
                   steps=steps, issues=issues, meets_target=not issues)
    (out / "summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n")
    print(json.dumps(summary))
    if issues:
        sys.exit(1)


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "aggregate":
        aggregate(Path(sys.argv[2]))
    elif len(sys.argv) == 7:
        run, rate, repeat, warm, measure, mode = sys.argv[1:]
        per_run(Path(run), int(rate), int(repeat), int(warm), int(measure), mode)
    else:
        raise SystemExit("usage: reduce.py <run> <rate> <repeat> <warm> <measure> <mode> | reduce.py aggregate <out>")
