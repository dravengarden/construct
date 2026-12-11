---
name: construct-author
description: Author real Construct components, CSF 4 Stories and Scenes, verified Effect Fixtures and typed Scripts with deterministic Frame rendering.
---

# Construct author

Read the [Construct practice](../../knowledge/practice/README.md), the
[Effect 4 references](../../knowledge/effect/README.md) and the
[CSF 4 references](../../knowledge/csf4/README.md). Compose this skill with
Storybook's installed [write-stories skill](https://storybook.js.org/docs/ai/skills/write-stories);
use its native CSF 4 conventions and test tooling, not a parallel story format.
Use Construct Fixtures rather than ad hoc fetch/mock stores for Construct
service dependencies.

1. Find the real Component and its props. Keep Domain, Service, Model,
   Connector and View in their declared import DAG. Keep domain state and
   effects out of Views; only Connectors bind framework Atom hooks.
2. Define one app-runtime module. Seed Live explicitly at the app entry.
   Author a verified Layer Fixture beside its Service, using the Construct
   constructors and composition helpers. No raw or hidden Layer construction,
   manual manifest or default Live fallback. Keep standalone atom seeds
   separate from Layers.
3. Use realistic curated or Schema-generated data with per-entity seeds,
   named latency/empty/huge/failure alternatives and typed error classes.
   Select alternatives before acquisition, never append scoped overrides.
4. Write literal `meta.story({...})` exports; spread `scene(...)` for real
   Connector compositions. Put serializable Bar metadata in the helper's
   literal parameters argument when using a helper.
5. Use typed Script steps in play with stable selectors and bounded idle
   waits. Controlled mounts do not auto-play; reset and arg updates remount.
   Track finite effects and explicitly annotate persistent observations.
6. Run the authoring graph and Biome checks, typecheck and native/portable
   conformance. Do not widen pixel tolerance, auto-update reference
   screenshots, ignore missing services or bypass awaited disposal.

Keep the user's phase boundary: P1 authoring and format only, no new product
Host controls, registration/routing, Variant promotion, Snapshot CLI or
recording workflow. Existing legacy reviews remain compatible.
