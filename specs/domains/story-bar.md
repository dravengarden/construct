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
reconstructed spec reaches json-render. P1 validates/indexes new-format declarations, and v2 exposes allowed names/targets and applied
args, Fixture, latency/data/failure alternatives and Script state. Generic settings/actions declarations remain metadata-only in P1;
their new-format dispatch, compatibility controls and Story Bar UI are P2 work, not a P1 promise.

Source: `shared/storyBar.ts`.
- Verified-by: `test:tests/story-bar.test.ts::accepts an array, absent and disabled`
- Verified-by: `test:tests/story-bar.test.ts::creates the complete flat json-render spec`
- Verified-by: `check:verify`

### req-5bc00c: Generation-scoped applied state

Legacy inline/overflow controls share one controlled store per generation. Bridge reports update applied state without echo. Only user
writes produce patches, revalidated against live targets and option/range constraints. Require matching origin/build/story/generation
and runtime/story reports before enabling a control; missing targets stay disabled. Serialize settings updates until acknowledged;
discard pending changes and confirmations on generation change. Actions are not replayable.

For P1 v2, the two-endpoint harness keeps applied args, selected Fixture alternatives and Script state scoped to document and Frame
generation (req-5bc002). Only explicit valid commands against currently reported targets can change state; reports never echo.
Replacement carries only declared input selections, never pending/one-shot Script operations; discard retired-generation results.
Unsupported generic settings/actions never dispatch or receive a success ACK. New-format inline/overflow stores and generic control
dispatch are P2; retain the complete legacy behavior.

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

Source: `service/bars.ts`, `cli/main.ts` (legacy).
- Verified-by: `test:tests/story-bar.test.ts::failed extraction is not cached and retries after backoff without crossing builds`
- Verified-by: `test:tests/story-bar.test.ts::preview bounds the per-story and total payload before CDP`
- Verified-by: `check:verify`
