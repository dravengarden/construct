# CSF 4 authoring shape

Construct Stories have the shape of Storybook's Component Story Format 4, and
nothing else of Storybook: `definePreview`, `preview.meta`, `meta.story` and
`story.extend` come from `@construct/react/story`, and no Storybook package is
installed, built or run. Do not add `storybook` or an `@storybook/*` package to
make a Story work.

- [CSF 4 API and annotations](https://storybook.js.org/docs/writing-stories/csf/api)
  describes the shape. Read it for the ideas, and the
  [types of Construct](../../packages/construct-react/src/story.tsx) for what exists.
- [Testing Library queries](https://testing-library.com/docs/queries/about) and
  [user-event](https://testing-library.com/docs/user-event/intro) are the
  `canvas` and `userEvent` of a `play` function.
- [Vitest browser visual regression](https://vitest.dev/guide/browser/visual-regression-testing)

## What a Story can declare

`render` or the `component` of its meta, `args`, `argTypes`, `parameters`,
`globals` (`initialGlobals` in the preview), `tags`, `decorators`, `loaders`,
`beforeEach`, `afterEach` and `play`; the preview also `beforeAll`. The levels
are preview, meta, Story and each `extend`:

| Annotation | Across the levels |
|---|---|
| `args`, `globals` | A later level replaces a key. |
| `parameters`, `argTypes` | Plain objects merge deeply; an array or another value replaces. `undefined` inherits. |
| `tags` | Added; `'!tag'` removes one. |
| `loaders` | Preview first. Those of one level run in parallel. |
| `beforeEach` | Preview first. A returned function is the cleanup; cleanups run in reverse. |
| `afterEach` | Story first. |
| `decorators` | The Story's are innermost, the preview's outermost. |
| `play`, `render` | The nearest one. `extend` replaces it. |

The id and the name of a Story follow the same rules as in Storybook, so
existing ids stay valid. There are no addons, toolbars, `globalTypes`, inferred
`argTypes` or `useArgs`. Give an interactive value to a Model or to a control
of the Bar instead.

## Construct annotations

Use `definePreview(...).type<{ parameters: ConstructParameters }>()`
and the literal `preview.meta` / `meta.story` / named Story `.extend`
shape. Spread `scene(...)` inside the literal story so that native args
and play contextual types remain intact. Use the helper's own literal
parameters argument for Bar metadata; do not overwrite its parameters
with a second top-level property.

The [typed annotation helpers](../../packages/construct-core/src/annotations.ts)
put Layer, provenance and atom seeds in non-serialized loader closures.
The Fixture name is serializable. Bar arrays replace atomically; false
disables and omission inherits. Use the [real preview](../../packages/conformance/.construct/preview.tsx)
and [real stories](../../packages/conformance/example/task.stories.tsx)
as the version-pinned examples.

One [run of a Story](../../packages/construct-core/src/story.ts) owns its
loaders, hooks, render, play and cleanups, in an interactive Frame and in a
page of a built site alike. Disposing it runs every cleanup once, also when
one fails. The document's `beforeAll` cleanup is separate. An update of args
remounts. The [recorded reference](../../packages/evidence/csf-reference.json)
holds the lifecycle that Storybook 11.0.4 had; the gate compares both with it.
