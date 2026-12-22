"""Rebuild the Pot dashboard dataset from one or more scoreboard CSV exports."""
import argparse
import csv
import hashlib
import json
import math
import os
import tempfile
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path


OUTPUT = Path(__file__).resolve().parents[1] / "dashboard/src/assets/pot-returns/report.json"
COLUMNS = {"sequence", "items", "observed_utc", "link", "snapshot", "collector_id", "session_id"}


def read_rounds(paths):
    rounds = {}
    collectors = set()
    for path in paths:
        with path.open(encoding="utf-8-sig", newline="") as source:
            reader = csv.DictReader(source)
            missing = COLUMNS - set(reader.fieldnames or [])
            if missing:
                raise ValueError(f"{path}: missing columns {', '.join(sorted(missing))}")
            for row in reader:
                try:
                    sequence, items, snapshot = (int(row[key]) for key in ("sequence", "items", "snapshot"))
                    when = datetime.fromisoformat(row["observed_utc"].replace("Z", "+00:00"))
                    if min(sequence, items, snapshot) < 1 or when.utcoffset() is None:
                        raise ValueError("expected positive counts and a timestamp with timezone")
                    if not row["collector_id"] or not row["session_id"] or not row["link"]:
                        raise ValueError("missing collector, session or link")
                    record = (row["collector_id"], row["session_id"], snapshot,
                              when.astimezone(timezone.utc).isoformat(), row["link"], items)
                    collectors.add(record[0])
                    if len(collectors) > 1:
                        raise ValueError("exports from different collectors can contain the same games")
                    if sequence in rounds and rounds[sequence] != record:
                        raise ValueError(f"conflicting records for sequence {sequence}")
                    rounds[sequence] = record
                except (TypeError, AttributeError, ValueError) as error:
                    raise ValueError(f"{path}, line {reader.line_num}: {error}") from error
    if not rounds or min(rounds) != 1 or max(rounds) != len(rounds):
        raise ValueError("supply the full export or all batches covering sequences 1 through the latest")
    return [rounds[k] for k in range(1, len(rounds) + 1)]


def fingerprint(records):
    digest = hashlib.sha256()
    for record in records:
        digest.update((json.dumps(record, separators=(",", ":")) + "\n").encode())
    return digest.hexdigest()


def kernel_weights(maximum, bandwidth):
    # Integrate Gaussian mass over each integer bin. Reflect at 0.5, the
    # lower boundary for positive finishing positions. Leave the upper tail open.
    scale = bandwidth * math.sqrt(2)
    return [(math.erfc((d - 0.5) / scale) - math.erfc((d + 0.5) / scale)) / 2
            for d in range(2 * maximum)]


def best_bandwidth(counts):
    maximum = max(counts)

    def score(h):
        weights = kernel_weights(maximum, h)
        result = 0.0
        for k, count in counts.items():
            # Leave out one ending at k, including its reflected contribution.
            mass = sum((n - (j == k)) * (weights[abs(k - j)] + weights[k + j - 1])
                       for j, n in counts.items())
            if mass <= 0:
                return -math.inf
            result += count * math.log(mass)
        return result

    grid = [0.125]
    while grid[-1] < maximum * 2:
        grid.append(grid[-1] * 2)
    best = max(range(len(grid)), key=lambda i: score(grid[i]))
    low, high = grid[max(0, best - 1)], grid[min(len(grid) - 1, best + 1)]
    for _ in range(42):
        left, right = (2 * low + high) / 3, (low + 2 * high) / 3
        if score(left) >= score(right):
            high = right
        else:
            low = left
    return (low + high) / 2


def build_report(records):
    total = len(records)
    if total < 2:
        raise ValueError("cross-validation needs at least two rounds")
    counts = Counter(record[-1] for record in records)
    maximum = max(counts)
    bandwidth = best_bandwidth(counts)
    weights = kernel_weights(maximum, bandwidth)
    positions = []
    observed_reach = total
    for k in range(1, maximum + 1):
        fitted = sum(n * (weights[abs(k - j)] + weights[k + j - 1]) for j, n in counts.items())
        # Survival at k-0.5, including mass beyond the largest observed ending.
        scale = bandwidth * math.sqrt(2)
        reach = sum(n * (math.erfc((k - 0.5 - j) / scale) + math.erfc((k - 0.5 - (1 - j)) / scale)) / 2
                    for j, n in counts.items())
        win = fitted / reach
        roi = k * win - 1
        positions.append(dict(k=k, f=counts[k], n=observed_reach, fittedEndings=round(fitted, 8),
                              p=round(win * 100, 8), r=round(roi * 100, 8),
                              reach=round(reach / total * 100, 8), net=round(roi * reach / total * 100, 8)))
        observed_reach -= counts[k]
    dates = [record[3][:10] for record in records]
    breaks = {(r[1], r[2]) for r in records if r[4] == "no_overlap"}
    return dict(rounds=total, firstDate=min(dates), lastDate=max(dates), continuityBreaks=len(breaks),
                bandwidth=round(bandwidth, 8), historyDigest=fingerprint(records), positions=positions)


def update(paths, output):
    records = read_rounds(paths)
    if output.exists():
        previous = json.loads(output.read_text(encoding="utf-8"))
        if len(records) < previous["rounds"] or fingerprint(records[:previous["rounds"]]) != previous["historyDigest"]:
            raise ValueError("the input does not include the previously imported history; supply the cumulative export or all batches")
    report = build_report(records)
    with tempfile.NamedTemporaryFile(dir=output.parent, delete=False, mode="w", encoding="utf-8", newline="\n") as file:
        temp = Path(file.name)
    try:
        temp.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n", encoding="utf-8", newline="\n")
        os.replace(temp, output)
    finally:
        temp.unlink(missing_ok=True)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path, nargs="+", help="cumulative export, or all overlapping/incremental batches")
    args = parser.parse_args()
    try:
        report = update(args.csv, OUTPUT)
    except (OSError, ValueError, csv.Error) as error:
        parser.exit(1, f"Import failed: {error}\n")
    print(f"Imported {report['rounds']:,} rounds across {len(report['positions'])} positions into {OUTPUT.name}.")
