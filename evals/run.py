"""Replay 30 isolated synthetic leads through the local Node.js batch runner."""

import argparse
import json
import subprocess
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / "evals" / "results.md"
DEFAULT_SIGNAL = "We are opening a second distribution centre in June."
DEFAULT_QUOTE = "opening a second distribution centre"
LONG_QUOTE = (
    "We are opening a second distribution centre in June, adding eight new packing "
    "lines, hiring local drivers and expanding next-day coverage to three nearby towns."
)
OVER_QUOTE = LONG_QUOTE.replace("eight", "twelve")


def response(topic, quote):
    text = json.dumps({"topic": topic, "quote": quote})
    return {
        "status": "completed",
        "output": [
            {"type": "message", "content": [{"type": "output_text", "text": text}]}
        ],
    }


def scenarios():
    """Keep the expected outcome and GET count separate from the runner input."""
    cases = []

    def add(
        title,
        expected,
        gets,
        *,
        rate=0,
        decision="approve",
        existing=False,
        topic="expansion",
        quote=DEFAULT_QUOTE,
        **lead_fields,
    ):
        lead = {
            "firstName": "Mira",
            "email": f"mira{len(cases) + 1}@atlas.example",
            "domain": "atlas.example",
            "signal": DEFAULT_SIGNAL,
            "authorized": True,
            "optOut": False,
            **lead_fields,
        }
        payload = {
            "lead": lead,
            "apollo": {
                "organization": {
                    "primary_domain": "atlas.example",
                    "name": "Atlas Logistics",
                }
            },
            "openai": response(topic, quote),
            "decision": decision,
            "existing": existing,
            "rateLimits": rate,
        }
        cases.append((title, expected, gets, payload))
        return payload

    add("Approved expansion", "created", 1)
    add(
        "Hiring after one 429",
        "created",
        2,
        rate=1,
        topic="hiring",
        signal="We are hiring six planners in May.",
        quote="hiring six planners",
    )
    add(
        "Launch after two 429s",
        "created",
        3,
        rate=2,
        topic="launch",
        signal="We will launch our routing app this summer.",
        quote="launch our routing app",
    )
    add(
        "12-character quote",
        "created",
        1,
        firstName="Anne-Marie",
        topic="hiring",
        signal="Now hiring 5 engineers for the warehouse team.",
        quote="Now hiring 5",
    )
    add(
        "160-character quote",
        "created",
        1,
        firstName="O'Neil",
        signal=LONG_QUOTE,
        quote=LONG_QUOTE,
    )

    # Fail before the first GET, including when a later service would rate-limit.
    add("No permission", "input_blocked", 0, authorized=False, rate=3)
    add("Opted out", "input_blocked", 0, optOut=True)
    missing = add("Unknown opt-out state", "input_blocked", 0)
    del missing["lead"]["optOut"]
    add("Email domain differs", "input_blocked", 0, email="mira@other.example")
    add("Digit in first name", "input_blocked", 0, firstName="Mira7")
    add("11-character signal", "input_blocked", 0, signal="Now hiring!")
    long_signal = ((DEFAULT_SIGNAL + " ") * 10)[:500] + "."
    add("501-character signal", "input_blocked", 0, signal=long_signal)
    add("Email in signal", "input_blocked", 0, signal="Please ask qa@atlas.example")
    add("Markup in signal", "input_blocked", 0, signal="<p>We are hiring.</p>")

    add("All three GETs limited", "rate_limited", 3, rate=3)
    foreign = add("Wrong organization after retry", "domain_blocked", 2, rate=1)
    foreign["apollo"]["organization"]["primary_domain"] = "other.example"
    absent = add("Organization domain missing", "domain_blocked", 1)
    del absent["apollo"]["organization"]["primary_domain"]

    partial = add("Incomplete response", "schema_blocked", 1)
    partial["openai"]["status"] = "incomplete"
    refusal = add("Model refusal", "schema_blocked", 1)
    refusal["openai"]["output"][0]["content"] = [
        {"type": "refusal", "refusal": "No extraction available."}
    ]
    for title, raw in [
        ("Malformed JSON", '{"topic":'),
        ("Missing quote key", json.dumps({"topic": "expansion"})),
        (
            "Unexpected third key",
            json.dumps({"topic": "expansion", "quote": DEFAULT_QUOTE, "score": 99}),
        ),
    ]:
        bad = add(title, "schema_blocked", 1)
        bad["openai"]["output"][0]["content"][0]["text"] = raw
    add("Unrecognized topic", "schema_blocked", 1, topic="pricing")

    add("11-character quote", "evidence_blocked", 1, quote="We are open")
    add(
        "161-character quote",
        "evidence_blocked",
        1,
        signal=OVER_QUOTE,
        quote=OVER_QUOTE,
    )
    add(
        "Paraphrase absent from source",
        "evidence_blocked",
        1,
        quote="opening a new hub",
    )
    add("Unknown topic with valid quote", "evidence_blocked", 1, topic="unknown")
    add("Reviewer rejected", "review_declined", 1, decision="reject")
    add(
        "No decision on existing lead", "review_declined", 1, decision="", existing=True
    )
    add("Approved existing lead", "duplicate", 3, rate=2, existing=True)

    assert len(cases) == 30
    assert len(LONG_QUOTE) == 160 and len(OVER_QUOTE) == 161
    assert len(long_signal.strip()) == 501
    return cases


def batch(cases):
    payload = [case[3] for case in cases]
    run = subprocess.run(
        ["node", "runner.js", "--batch"],
        cwd=ROOT,
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    if run.returncode:
        raise RuntimeError(run.stderr.strip() or f"Node exited with {run.returncode}")
    rows = json.loads(run.stdout)
    if not isinstance(rows, list) or len(rows) != len(cases):
        raise ValueError("Expected one JSON result per input, in the original order")
    for i, row in enumerate(rows, 1):
        if not (
            isinstance(row, dict)
            and isinstance(row.get("status"), str)
            and type(row.get("attempts")) is int
            and row["attempts"] >= 0
            and type(row.get("writes")) is int
            and row["writes"] in (0, 1)
        ):
            raise ValueError(f"Invalid result shape for scenario {i}")
    return rows


def summarize(cases, rows):
    counts = Counter()
    table = []
    for i, ((title, expected, gets, payload), row) in enumerate(zip(cases, rows), 1):
        actual, attempts, writes = row["status"], row["attempts"], row["writes"]
        target = int(expected == "created")
        passed = (actual, attempts, writes) == (expected, gets, target)
        limited = min(payload["rateLimits"], attempts)
        counts.update(
            target=target,
            writes=writes,
            allowed_in_error=int(writes > target),
            blocked_in_error=int(writes < target),
            passed=int(passed),
            attempts=attempts,
            limited=limited,
        )
        table.append(
            f"| {i:02} | {title} | `{expected}` | `{actual}` | {gets} / {attempts} "
            f"| {payload['rateLimits']} / {limited} | {target} / {writes} "
            f"| {'Pass' if passed else '**Fail**'} |"
        )
    n = len(cases)
    correct = counts["passed"]
    report = f"""# Synthetic lead review evaluation

**{correct} of {n} scenarios passed.** The local runner simulated **{counts["writes"]} contact creations**. The expected count was **{counts["target"]}**.

## What changed for the same inputs?

| Policy | Write candidates | False accepts | False blocks |
| --- | ---: | ---: | ---: |
| Forward every input | {n} | {n - counts["target"]} | 0 |
| Apply the review workflow | {counts["writes"]} | {counts["allowed_in_error"]} | {counts["blocked_in_error"]} |

The first row is a hypothetical baseline that treats every raw input as ready to write. The second uses the runner's simulated writes. A false accept means a write on a case expected to stop. A false block means no write on a case expected to create a record.

These are hand-picked regression cases. The proportions describe this suite only. All responses are fixtures and no live service is contacted.

## Scenario results

The runner made {counts["attempts"]} simulated Apollo GET attempts. Of these, {counts["limited"]} received a simulated 429. Each case starts independently. The 429 column shows configured / encountered counts. Encounters equal the smaller of the configured consecutive 429s and the observed GET count. The unauthorized lead has three 429s configured and should stop before its first GET.

GETs and writes show expected / actual values. A case passes only when status, GET count and write count all match.

| # | Scenario | Expected status | Actual status | GETs | 429s | Writes | Result |
| ---: | --- | --- | --- | ---: | ---: | ---: | --- |
{chr(10).join(table)}

Run `python3 evals/run.py` from the project root to regenerate this file. Use `python3 evals/run.py --inputs` to inspect the exact JSON batch.
"""
    return report, correct


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inputs", action="store_true", help="Print fixtures and exit")
    args = parser.parse_args()
    cases = scenarios()
    if args.inputs:
        print(json.dumps([case[3] for case in cases], indent=2))
        return 0
    try:
        rows = batch(cases)
    except (ValueError, RuntimeError, OSError, subprocess.TimeoutExpired) as exc:
        print(f"Evaluation could not run. {exc}", file=sys.stderr)
        return 2
    report, correct = summarize(cases, rows)
    REPORT.write_text(report, encoding="utf-8")
    print(f"{correct}/{len(cases)} passed. See evals/results.md")
    return 0 if correct == len(cases) else 1


if __name__ == "__main__":
    sys.exit(main())
