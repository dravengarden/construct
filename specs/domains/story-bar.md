---
description: Read before changing the story-owned control declaration, validation, extraction cache, or runtime dispatch.
---

# Story Bar

### req-5bc00b: Story-owned static declaration

Legacy business controls travel in `parameters.review.bar`, a static JSON array (atomic parameter replacement); false disables it and
absence selects compatibility controls. New-format CSF 4 uses the same schema in typed literal `parameters.construct.bar` (req-cp1001);
false explicitly disables, omitted inherits or remains absent. The first element is the single Bar root; types are Select, Segmented, Toggle, Stepper,
Action, ActionMenu and Divider.

The shared schema is authoritative: strict type-specific fields, unique element ids, one mount per node, no cycles, at most 64 elements,
depth 3 and 16 KiB per story. ActionMenu contains only Actions; bindings reference one args/settings key, actions reference runtime
actions. No serialized Layer/atom or arbitrary expressions/event handlers/json-render actions. Legacy service/Host validate, only a
reconstructed spec reaches json-render. New-format declarations are validated/indexed by the static parser; the v2 ready/report
state exposes actual allowed arg targets, Fixture/latency/data/failure alternatives, Script and runtime setting/action targets.

Add optional typed `controls` bindings to the existing Fixture/Scene helper's per-level non-serialized loader closure, not
a new serialized annotation or arbitrary top-level field. Each named setting binds a typed read/write of the current Frame Model
or standalone atom; actions bind typed tracked Frame operations. No additional runtime/Layer binding, arbitrary selector, global
store or Live fallback. Preview/meta/story/extend later declarations replace the same whole binding in its namespace.
Setting schema is closed (key, label, select with scalar options, boolean, finite number with optional min/max/positive step,
or bounded text, optional grouping); action schema is key/label and optional group/enabled. Keys use Bar identifiers, unique per
namespace; at most 64 settings, 64 actions, 64 options/setting, label <= 256 chars, with protocol bounds. Use closed setting
descriptors `{ key, label, type, options?, min?, max?, step?, group? }` with type-specific fields, and action descriptors
`{ key, label, group?, enabled? }`. Arg targets derive from actual CSF argTypes/args using the data-only arg type/control
vocabulary (not the v1 envelope); only usable compatible controls enable. Report validated descriptors and applied values;
typed callbacks/atoms never leave the renderer. Missing/invalid targets are disabled or diagnosed, never fabricated by metadata.

Source: `shared/storyBar.ts`.
- Verified-by: `test:tests/story-bar.test.ts::accepts an array, absent and disabled`
- Verified-by: `test:tests/story-bar.test.ts::creates the complete flat json-render spec`
- Verified-by: `check:verify`

### req-5bc00c: Generation-scoped applied state

Legacy inline/overflow controls share one controlled store per generation. Bridge reports update applied state without echo. Only user
writes produce patches, revalidated against live targets and option/range constraints. Require matching origin/build/story/generation
and runtime/story reports before enabling a control; missing targets stay disabled. Serialize settings updates until acknowledged;
discard pending changes and confirmations on generation change. Actions are not replayable.

For v2 the real Host uses one controlled store shared by inline/overflow, scoped to registered session/source/graph,
story, document and ready Frame generation (req-5bc002). Join matching static Bar and actual arg/runtime/Fixture/Script reports;
revalidate live targets, types, options/ranges/step and enabled state at dispatch on both endpoints. Only explicit writes send
commands. Keep one active command and bounded current-generation pending writes, coalescing only value edits, never actions;
serialize through ACKs. Reports and confirmed applied values never echo. Reject wrong origin/identity, stale sequence/receipt,
unknown/disabled target, invalid value or busy generation.
Do not label requested values applied until correlated success; on failure report actual state/error, not a fabricated rollback.

Settings writes use the typed binding in the ready Frame and await bounded work/idle; actions execute once, with request receipt
deduplication, never replayed on retry or replacement. Retain P1 remount/reset for args/Fixture changes (req-cp1002/1005):
only declared inputs carry, not transient setting writes, pending confirmations, action or Script progress. New ready reports reset
the store. Fixture switcher addresses the reported slot and named choice/preset; no implicit overlapping Layers or fallback.
Keep complete legacy behavior.

Source: `host/src/storyBarModel.ts`.
- Verified-by: `test:tests/story-bar.test.ts::reports do not echo, typed writes queue, and a new generation drops pending writes`
- Verified-by: `test:tests/story-bar.test.ts::stepper validates the live range and clamps to a valid step`
- Verified-by: `check:verify`

### req-5bc00d: Build-specific extraction

For legacy publications, extract declarations separately from snapshot scheduling, with bounded headless evaluation. Verify document
build identity, limit payloads in the page to 16 KiB/story and 512 KiB/build and cache validated results by build. Transient errors or
mismatched builds retry, rather than poisoning the cache. The Host fetches the immutable build/story-specific bar; registry updates
notify interested Hosts. The CLI check distinguishes unavailable extraction from validity; bar-catalog prints authoring rules.

For new-format CSF 4, read supplied source ASTs: literal `definePreview({...})`, `preview.meta({...})`, `meta.story({...})` and
`Story.extend({...})` inputs, direct Bar annotations or recognized Fixture/Scene helper spreads per req-cp1001. Read literal
name/Bar fields without evaluating Layer/atom expressions; resolve helper identity syntactically from its named import. Reject
computed/dynamic metadata and ambiguous/overwriting parameter spreads with locations. Apply preview/meta/story/extend precedence,
atomic Bar replacement, schema/bounds and absence/false distinctions. Name/Bar projection must equal both native and portable
effective annotations; no adopter execution/headless evaluation. Legacy extraction/cache and routing are unchanged.

P2 uses that same non-executing parser on explicitly supplied, bounded preview/story texts for each validated dev source
revision (req-cp2001/2). The CLI resolves permitted paths only at the consumer boundary, not in the semantic AST reader.
The service validates the registered index/Bar projection before publishing it, associates it with the exact session/source and
affected graph revision, distinguishes invalid/missing/unavailable and last-good stale data, and rejects mismatched or late
results. The Host enables no control on stale metadata; no separate headless evaluation of new-format annotations.

Source: `service/bars.ts`, `cli/main.ts` (legacy).
- Verified-by: `test:tests/story-bar.test.ts::failed extraction is not cached and retries after backoff without crossing builds`
- Verified-by: `test:tests/story-bar.test.ts::preview bounds the per-story and total payload before CDP`
- Verified-by: `check:verify`
