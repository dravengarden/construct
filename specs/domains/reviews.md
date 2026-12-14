---
description: Read before changing review files, registration, validation, service APIs, preview capture, or CLI operations.
---

# Review registry and delivery

### req-5bc006: Agent-owned review definition

A JSONC file at an agent-chosen path defines a review with stable id, title,
bare HTTPS Storybook origin, and optional description and boards. Boards
select CSF files or titles, variants select stories in author order; omitted
boards include all boards, drafts first. Validate syntax and shape with
repairable line/column or JSON-path diagnostics and resolve references
against the Storybook index. The published schema and CLI example must agree.
The schema id is `construct/review.schema.json`, with the installed schema
under `share/construct`. Existing review files need no content migration.

- Verified-by: `test:tests/reviewConfig.test.ts::resolves titles, files, variant order, and notes; drafts first when omitted`
- Verified-by: `test:tests/reviewConfig.test.ts::gives AI-repairable errors: paths, unknown keys with suggestions, and hints`
- Verified-by: `test:tests/example.test.ts::the JSON schema parses and lists the same top-level keys`

### req-5bc007: Durable registry and last good view

Register the absolute file path in the service's SQLite registry. Reject
another active file claiming the same id or an id change in a registered
file. Re-read review files and Storybook metadata; report ok, invalid,
missing or unreachable without discarding the last good resolution.
Unregister hides the review. Comments, pins and verdicts are not stored.

- Verified-by: `test:tests/service.test.ts::rejects a second file claiming a registered id`
- Verified-by: `test:tests/service.test.ts::an unreachable Storybook is reported; a new build reloads`

### req-5bc008: Separate reviewer and agent surfaces

The reviewer uses the same-origin HTTP API and event stream; enforce origin,
fetch metadata and CSRF checks. Agent registration, unregistration and
navigation use the Unix socket with kernel-attested peer uid admission,
not a client-supplied identity. The `construct` CLI exposes check,
register, list, show, open and unregister; open returns a shareable HTTPS
URL and a `construct://` deep link and can navigate already-open Hosts.
Keep validation failures machine-readable.

The default agent socket is `/run/construct/agent.sock`.
`CONSTRUCT_SOCKET` overrides this path, with `STORYBOOK_CANVAS_SOCKET`
honored as a fallback.

- Verified-by: `test:tests/service.test.ts::refuses cross-origin, cross-site, and token-less requests`
- Verified-by: `test:tests/service.test.ts::rejects peers outside the uid allowlist`
- Verified-by: `test:tests/service.test.ts::CLI: check, register, list, show, open (navigates), unregister`

### req-5bc009: Device and build consistency

Use per-variant explicit device choices, then story declarations, then
board defaults. Snapshot capture and canvas layout use the same device
selection. Cache snapshots by build, story, device and appearance, and report
source changes (including index changes without a new build id) so the Host
can refresh in place.

- Verified-by: `test:tests/canvas.test.ts::canvas cells follow each variant`
- Verified-by: `test:tests/service.test.ts::pollStorybooks detects /index.json changes even when buildId stays constant`

### req-5bc00a: Review diagnostics

Capture story render failures and console diagnostics during preview
capture. Host and service telemetry is bounded, local and best-effort;
do not include story contents or sensitive fields. Agents can inspect
summaries via the CLI. Store telemetry by default at
`/var/lib/construct/telemetry`, with service names `construct-host` and
`construct` respectively. Each new LogFs generation starts with both
service definitions. Keep the structural event authoritative for queries
and compute. Mark summaries partial when included records lack a matching
service definition. Buffer events within the existing bound during Clio
maintenance and resume in a newer, exclusively created generation.
The interaction sweep in tools/explore.ts
exercises visible controls within a finite action budget; a clean sweep
does not prove unvisited states correct.

- Verified-by: `test:tests/telemetry.test.ts::host batches are validated: closed event names, no secret keys, bounded text`
- Verified-by: `test:tests/telemetry.test.ts::only the structural event determines the Clio event and query code`
- Verified-by: `test:tests/telemetry.test.ts::summaries flag orphaned records while preserving their diagnostics`
- Verified-by: `test:tests/telemetry.test.ts::real Clio maintenance preserves every event and service across generations`
- Verified-by: `test:tests/explore.test.ts::findings group by message and preserve the shortest path with its context`
