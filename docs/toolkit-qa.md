# Toolkit release verification

A passing schema call establishes that a host can shape a request. It does not establish that the task got done. The results report separates contract checks, local behavior with synthetic data, hosted behavior and file or UI inspection.

## Readiness before the full run

1. Use a clean local environment, a new book and synthetic inputs. Never load production connector credentials into the suite.
2. Stage the private Education build and the synthetic Education/Health book. Verify the signed-in synthetic owner and prepare cleanup before issuing the temporary licence. Preserve the shared-preview permission profile.
3. Verify the Calendar test client is in Testing, bound to its exact local callback, and allowlists only the approved account. Do not grant Calendar consent as part of setup.
4. Record exactly which candidate and hosted revision each result refers to. Do not use a failed check as proof of a different revision.

## Evidence required per case

- Reads: make a fixture where the correct result is known. Compare the returned rows or totals, not just a response status.
- Writes: compare before and after and read back the result through a second call.
- PDF, deck and image jobs: open the file, check the expected content, then inspect the actual rendered page or slide.
- Approval: observe the proposal, use the normal owner control on a synthetic book, verify the resulting state and any supported undo. No real delivery or payments.
- Integration: verify against a supported fixture or a separately authorized test source. Missing configuration is a refusal-path result, not a successful integration.
- Separately count each advertised mode and follow real task sequences across tools. Do not silently mark an action covered because its area suite passed.

The inventory lists the area actions and advertised nested modes plus the approval and file-control cases. It is not a result by itself. Enumerate additional use cases where behavior materially differs, such as split dates, unsupported file types, absent records and expired approvals. Never run the older production walk against a real book when writes are out of scope.
