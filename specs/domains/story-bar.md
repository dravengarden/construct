---
description: Read before changing the story-owned control declaration, validation, extraction cache, or runtime dispatch.
---

# Story Bar

### req-5bc00b: Story-owned static declaration

Business controls travel with published Storybook artifacts as
`parameters.review.bar`, a static JSON array (atomic parameter replacement);
false disables it and absence selects compatibility controls.
The first element is the single Bar root; supported types are Select,
Segmented, Toggle, Stepper, Action, ActionMenu and Divider.

The shared schema is authoritative: strict type-specific fields, unique
element ids, one mount per node, no cycles, at most 64 elements, depth 3
and 16 KiB per story. ActionMenu contains only Actions. Bindings reference
one args or settings key, actions reference runtime actions. No arbitrary
expressions, event handlers or json-render actions are accepted. Service
and Host validate; only a reconstructed spec reaches json-render.

Source: `shared/storyBar.ts`.

- Verified-by: `test:tests/story-bar.test.ts::accepts an array, absent and disabled`
- Verified-by: `test:tests/story-bar.test.ts::creates the complete flat json-render spec`

### req-5bc00c: Generation-scoped applied state

One controlled store per generation serves inline and overflow controls.
Bridge reports update applied state without echo. Only user writes produce
patches, revalidated against live targets and option/range constraints.
Wait for matching origin, build, story, generation and runtime/story
reports before enabling a control; missing targets stay disabled.
Serialize settings updates until acknowledged; discard pending changes and
confirmations on generation change. Actions are not replayable.

Source: `host/src/storyBarModel.ts`.

- Verified-by: `test:tests/story-bar.test.ts::reports do not echo, typed writes queue, and a new generation drops pending writes`
- Verified-by: `test:tests/story-bar.test.ts::stepper validates the live range and clamps to a valid step`

### req-5bc00d: Build-specific extraction

Extract declarations separately from snapshot scheduling, with bounded
headless evaluation. Verify document build identity, limit payloads in the
page to 16 KiB/story and 512 KiB/build and cache validated results by build.
Transient errors or mismatched builds retry, rather than poisoning the
cache. The Host fetches the immutable build/story-specific bar; registry
updates notify interested Hosts. The CLI check distinguishes unavailable
extraction from validity; bar-catalog prints authoring rules.

Source: `service/bars.ts`, `cli/main.ts`.

- Verified-by: `test:tests/story-bar.test.ts::failed extraction is not cached and retries after backoff without crossing builds`
- Verified-by: `test:tests/story-bar.test.ts::preview bounds the per-story and total payload before CDP`
