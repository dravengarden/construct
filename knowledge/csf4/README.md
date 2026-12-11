# CSF 4 references

Construct uses Storybook 11's actual CSF 4 factories, not a second story
format. Use the official documentation and installed types:

- [CSF 4 API and annotations](https://storybook.js.org/docs/writing-stories/csf/api)
- [CSF 4 upgrade guide](https://storybook.js.org/docs/writing-stories/csf/upgrade)
- [Addon type extension and migration](https://storybook.js.org/docs/addons/addon-migration-guide)
- [Portable stories in Vitest](https://storybook.js.org/docs/api/portable-stories/portable-stories-vitest)
- [Storybook Vitest addon](https://storybook.js.org/docs/writing-tests/integrations/vitest-addon)
- [Storybook visual tests](https://storybook.js.org/docs/writing-tests/visual-testing)
- [Vitest browser visual regression](https://vitest.dev/guide/browser/visual-regression-testing)
- [Official Storybook write-stories skill](https://storybook.js.org/docs/ai/skills/write-stories)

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
disables and omission inherits. Use the [real preview](../../packages/conformance/.storybook/preview.tsx)
and [real stories](../../packages/conformance/example/task.stories.tsx)
as the version-pinned examples.

The [React adapter](../../packages/construct-react/src/session.ts) unwraps
factory input/meta input for `composeStory`, installs preview annotations once,
and separates Frame cleanup from beforeAll's document cleanup. The temporary
empty-story load drain is pinned and tested, not a promise that Storybook has
an upstream disposal API. P1 arg updates reset by remount; no in-place parity
claim is made.
