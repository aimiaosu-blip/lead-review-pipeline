# Synthetic lead review evaluation

**30 of 30 scenarios passed.** The local runner simulated **5 contact creations**. The expected count was **5**.

## What changed for the same inputs?

| Policy | Write candidates | False accepts | False blocks |
| --- | ---: | ---: | ---: |
| Forward every input | 30 | 25 | 0 |
| Apply the review workflow | 5 | 0 | 0 |

The first row is a hypothetical baseline that treats every raw input as ready to write. The second uses the runner's simulated writes. A false accept means a write on a case expected to stop. A false block means no write on a case expected to create a record.

These are hand-picked regression cases. The proportions describe this suite only. All responses are fixtures and no live service is contacted.

## Scenario results

The runner made 29 simulated Apollo GET attempts. Of these, 9 received a simulated 429. Each case starts independently. The 429 column shows configured / encountered counts. Encounters equal the smaller of the configured consecutive 429s and the observed GET count. The unauthorized lead has three 429s configured and should stop before its first GET.

GETs and writes show expected / actual values. A case passes only when status, GET count and write count all match.

| # | Scenario | Expected status | Actual status | GETs | 429s | Writes | Result |
| ---: | --- | --- | --- | ---: | ---: | ---: | --- |
| 01 | Approved expansion | `created` | `created` | 1 / 1 | 0 / 0 | 1 / 1 | Pass |
| 02 | Hiring after one 429 | `created` | `created` | 2 / 2 | 1 / 1 | 1 / 1 | Pass |
| 03 | Launch after two 429s | `created` | `created` | 3 / 3 | 2 / 2 | 1 / 1 | Pass |
| 04 | 12-character quote | `created` | `created` | 1 / 1 | 0 / 0 | 1 / 1 | Pass |
| 05 | 160-character quote | `created` | `created` | 1 / 1 | 0 / 0 | 1 / 1 | Pass |
| 06 | No permission | `input_blocked` | `input_blocked` | 0 / 0 | 3 / 0 | 0 / 0 | Pass |
| 07 | Opted out | `input_blocked` | `input_blocked` | 0 / 0 | 0 / 0 | 0 / 0 | Pass |
| 08 | Unknown opt-out state | `input_blocked` | `input_blocked` | 0 / 0 | 0 / 0 | 0 / 0 | Pass |
| 09 | Email domain differs | `input_blocked` | `input_blocked` | 0 / 0 | 0 / 0 | 0 / 0 | Pass |
| 10 | Digit in first name | `input_blocked` | `input_blocked` | 0 / 0 | 0 / 0 | 0 / 0 | Pass |
| 11 | 11-character signal | `input_blocked` | `input_blocked` | 0 / 0 | 0 / 0 | 0 / 0 | Pass |
| 12 | 501-character signal | `input_blocked` | `input_blocked` | 0 / 0 | 0 / 0 | 0 / 0 | Pass |
| 13 | Email in signal | `input_blocked` | `input_blocked` | 0 / 0 | 0 / 0 | 0 / 0 | Pass |
| 14 | Markup in signal | `input_blocked` | `input_blocked` | 0 / 0 | 0 / 0 | 0 / 0 | Pass |
| 15 | All three GETs limited | `rate_limited` | `rate_limited` | 3 / 3 | 3 / 3 | 0 / 0 | Pass |
| 16 | Wrong organization after retry | `domain_blocked` | `domain_blocked` | 2 / 2 | 1 / 1 | 0 / 0 | Pass |
| 17 | Organization domain missing | `domain_blocked` | `domain_blocked` | 1 / 1 | 0 / 0 | 0 / 0 | Pass |
| 18 | Incomplete response | `schema_blocked` | `schema_blocked` | 1 / 1 | 0 / 0 | 0 / 0 | Pass |
| 19 | Model refusal | `schema_blocked` | `schema_blocked` | 1 / 1 | 0 / 0 | 0 / 0 | Pass |
| 20 | Malformed JSON | `schema_blocked` | `schema_blocked` | 1 / 1 | 0 / 0 | 0 / 0 | Pass |
| 21 | Missing quote key | `schema_blocked` | `schema_blocked` | 1 / 1 | 0 / 0 | 0 / 0 | Pass |
| 22 | Unexpected third key | `schema_blocked` | `schema_blocked` | 1 / 1 | 0 / 0 | 0 / 0 | Pass |
| 23 | Unrecognized topic | `schema_blocked` | `schema_blocked` | 1 / 1 | 0 / 0 | 0 / 0 | Pass |
| 24 | 11-character quote | `evidence_blocked` | `evidence_blocked` | 1 / 1 | 0 / 0 | 0 / 0 | Pass |
| 25 | 161-character quote | `evidence_blocked` | `evidence_blocked` | 1 / 1 | 0 / 0 | 0 / 0 | Pass |
| 26 | Paraphrase absent from source | `evidence_blocked` | `evidence_blocked` | 1 / 1 | 0 / 0 | 0 / 0 | Pass |
| 27 | Unknown topic with valid quote | `evidence_blocked` | `evidence_blocked` | 1 / 1 | 0 / 0 | 0 / 0 | Pass |
| 28 | Reviewer rejected | `review_declined` | `review_declined` | 1 / 1 | 0 / 0 | 0 / 0 | Pass |
| 29 | No decision on existing lead | `review_declined` | `review_declined` | 1 / 1 | 0 / 0 | 0 / 0 | Pass |
| 30 | Approved existing lead | `duplicate` | `duplicate` | 3 / 3 | 2 / 2 | 0 / 0 | Pass |

Run `python3 evals/run.py` from the project root to regenerate this file. Use `python3 evals/run.py --inputs` to inspect the exact JSON batch.
