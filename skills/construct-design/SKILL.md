---
name: construct-design
description: Turn a UI design brief into parallel private Variants of real CSF 4 Stories or Scenes, inspect a worktree Canvas, and promote an explicitly selected design with Construct.
---

# Construct design

Use [construct-author](../construct-author/SKILL.md) and the
[Construct practice](../../knowledge/practice/README.md) for the real
Component, Story, Scene, Fixture and Script. Compose with Storybook's
official [write-stories skill](https://storybook.js.org/docs/ai/skills/write-stories).
Use [construct](../construct/SKILL.md) for legacy published Storybook
reviews, not the worktree Canvas workflow.

**Availability:** `construct dev` works on Hawk, where the operator has
configured route access. Elsewhere it fails closed with `GRoutePending`;
complete the offline work and report live review and promotion as pending.
Never enable routing yourself or bypass this with hostname-only routing, a
different renderer parent or fabricated receipts. Large Canvases can load
and pan slowly on a busy host: the Hawk desktop performance trial did not
meet its targets. Tablet, phone and Safari performance is unmeasured.

`construct dev` can report `ready` while a dependency is missing, which
leaves blank or loading Frames. Install the worktree's locked dependencies
first and trust the online check below, not `ready` alone.

## 1. Brief and private alternatives

Work in the owner's selected Git worktree with its locked dependencies
already installed. The project may live below the Git root, for example in
`web/`: Construct reads configuration and dependencies from the nearest
directory above the Canvas with both `package.json` and `tsconfig.json`.
Establish the design question, real base Story/Scene,
representative Fixture inputs and devices. Keep the base visible. Make
genuinely different designs, not duplicate mockup Stories; use args or
named Fixture choices for input-only alternatives.

For parallel work, isolate each Variant's source in its own
`drafts/<brief>/<variant>/` companion directory and one matching
`drafts/<brief>/<variant>.variant.tsx` descriptor. Do not modify shared
production files for a private direction, import another Variant's
companion, or import drafts from production. Replacement modules must
preserve the original module's types and logical layer role. Use imports
that resolve in both the private location and the promoted destination;
do not assume promotion rewrites imports. Keep drafts out of
the production build and default typecheck; check their full scoped
graphs with Construct.

## 2. Declare a Canvas and Variants

Use one default-exported literal `canvas()` call, named relative Story
imports, literal Sections/Frames and literal Variant globs. The glob is
Canvas-relative; descriptor imports and module maps are descriptor-relative.
No computed metadata, dynamic globs or source execution in the indexer.
Module overrides apply per Variant, not as global aliases.

For the real [Task example](../../packages/conformance/example/task.stories.tsx),
use a Canvas such as `example/overview.canvas.ts`:

```ts file=example/overview.canvas.ts
import { canvas, frame, section, variants } from '@construct/core/canvas';
import { Overview, Second } from './task.stories';

export default canvas({
  title: 'Task design brief',
  sections: [
    section(
      'States',
      [
        frame('Overview', Overview, { device: 'iphone18Pro' }),
        frame('Next', Second, { device: 'ipadPro11' }),
      ],
      { flow: ['Overview', 'Next'] },
    ),
    section('Alternatives', [variants(Overview, './drafts/brief/*.variant.tsx')]),
  ],
});
```

For a compact direction, copy the actual
[View](../../packages/conformance/example/task.view.tsx) to
`example/drafts/brief/compact/task.view.tsx` and edit its presentation,
preserving exports and props. Use an existing stable project alias for
shared dependencies. In this example the project's TypeScript config
has `baseUrl: "."` and `paths: { "~/*": ["*"] }`; change the View's Domain
import to `~/example/task.domain`, valid both here and after promotion.
This is an ordinary project alias, not a Variant override. In
`example/drafts/brief/compact.variant.tsx`:

```tsx file=example/drafts/brief/compact.variant.tsx
import { defineVariant } from '@construct/core/variant';
import { Overview } from '../../task.stories';

export default defineVariant(Overview, {
  modules: [{ from: '../../task.view.tsx', to: './compact/task.view.tsx' }],
});
```

An input-only comparison needs no companion source. In
`example/drafts/brief/empty.variant.tsx`:

```tsx file=example/drafts/brief/empty.variant.tsx
import { defineVariant } from '@construct/core/variant';
import { Overview } from '../../task.stories';

export default defineVariant(Overview, { fixture: 'empty' });
```

Use actual declared Fixture names (or a complete slot selection, not
both). A Flow is a literal ordered list of named Scene Frames in a
Section: every nonterminal Scene has a nonempty typed Script, and the
terminal has a typed Script or no play. No hidden play or branching.

## 3. Check and review

First check the actual sources from the worktree:

```sh
construct check example/overview.canvas.ts --offline --json
construct layout example/overview.canvas.ts --json
```

Exit 0 offline means static AST/path/type/authoring pass with
`runtime: "not_run"` and `fullyValid: false`, not renderer validity.
Fix invalid input (exit 2); operational failures (exit 1) are not success.

With route access configured, start `construct dev` as the owner in a foreground terminal. It runs the worktree renderer
and registers the verified session itself; do not use legacy
`construct register` for a Canvas. In another terminal:

```sh
construct check example/overview.canvas.ts --json
construct list --canvas --json
construct show --canvas example/overview.canvas.ts --json
construct open --canvas example/overview.canvas.ts --no-navigate --json
```

Require current `runtime: "pass"` and `fullyValid: true` in the online
check, including per-member ready/idle/document-dispose receipts.
This is mount validity, not a visual verdict or device acceptance.
For a specific Frame, take its opaque id from `show` and use
`open --canvas ... --frame <id>`; use the returned fixed-Host URL
or deep link, never a dev-origin URL. Without `--no-navigate`, `open`
can navigate an already-open Host. Share the link with the brief and
one short rationale per direction when review is requested.

Each Variant initially retains its declared inputs. Explicitly sync
compatible Fixture/preset choices if useful; clear the group override
to restore each declaration. Compare on a common device/appearance
and use correlated scroll sync. Treat mixed, pending, stale or failed
tiles as such. Normal Script play runs once; switch to controlled mode
for Step/Run/Reset. Flows advance only after successful Script completion
and awaited teardown to a fresh Scene, without transient state transfer.

## 4. Iterate in chat and persist layout

Design decisions and feedback belong in chat, not a Host winner or
approval store. Edit only the relevant private sources/descriptors;
the registered dev refreshes affected graphs. Recheck and reopen
before handoff.

Positions live in the sibling `*.canvas.layout.json`; semantic
membership lives in code. Drag to move in the Host, or read
`construct layout <canvas.ts> --json` for current semantic/layout revisions.
An explicit CLI edit uses `--edit --json` with stdin containing
`semanticRevision`, `layoutRevision` and bounded `edits` of
`set-position` or `remove-key` on exact returned semantic keys.
Use the serving owner dev writer, not a manual sidecar overwrite.
On conflict, reread and review the intended edit. Invalid bytes need
an explicitly confirmed full repair using `--repair --confirm --json`,
the current semantic revision, `rawLayoutSha256` and valid `document`.
No offline write/repair or blind retry.

## 5. Promote the selected direction

After explicit selection in chat, plan the exact private descriptor
in its Canvas. For the compact example:

```sh
construct promote example/drafts/brief/compact.variant.tsx --canvas example/overview.canvas.ts
```

The JSON plan does not mutate the worktree. Inspect `status: "planned"`,
`planDigest`, the exact write/delete targets, the current declared
winner and actual unoverridden candidate-base receipts. The candidate
must materialize the selected inputs without a Variant module/args/
Fixture/group override. For an input-only or unmaterialized winner,
`InputPromotionRequired` means provide explicit source mappings that
materialize the selected inputs and obtain a new plan; never automatically
rewrite CSF or silently drop the chosen input.

Only after explicit authorization of that exact plan, set the shell
variable `plan_digest` to its returned `planDigest` and run:

```sh
construct promote example/drafts/brief/compact.variant.tsx --canvas example/overview.canvas.ts --apply --plan-digest "$plan_digest"
```

Apply revalidates hashes, permissions, current source and receipts
under the worktree lock; stale plans or unknown files reject without
deletion. It deletes only the reviewed selected brief's descriptors/
companions and preserves other briefs, layouts and Git state. Do not
delete drafts by hand or implicitly commit/push. If exit 1 accompanies
`status: "applied"` with an unavailable refresh, inspect the actual
result and recheck; do not replay apply. Run the online check again
and verify the actual promoted base without a draft override. Stop
only your own dev; leave route cleanup to its conditional session
lifecycle.

Repository conformance: `nix develop -c just verify-canvas` checks these
source shapes, actual scoped rendering, promotion and Flow behavior
using local test adapters, not external activation. P3 Snapshot,
recording and external capture workflows are outside this skill.
