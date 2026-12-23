# Effect 4 references

Construct pins Effect and the React Atom binding to 4.2.1 (the 4.2 minor),
not the v3 runtime or a community state-store substitute. Consult the
installed types as well as the official v4 reference when an unstable Atom
API differs between minor releases. Run lifetime, missing-service and
browser conformance before upgrading.

- [Getting started with Effect 4](https://effect.website/docs/v4/getting-started)
- [Effect](https://effect.website/docs/v4/api/effect/Effect): explicit result,
  error and environment channels.
- [Context](https://effect.website/docs/v4/api/effect/Context),
  [Layer](https://effect.website/docs/v4/api/effect/Layer) and
  [Scope](https://effect.website/docs/v4/api/effect/Scope): tags, construction
  and resource lifetime.
- [Schema](https://effect.website/docs/v4/api/effect/Schema) and
  [Arbitrary](https://effect.website/docs/v4/api/effect/Arbitrary): domain
  validation, tagged errors and seeded generated data.
- [Atom](https://effect.website/docs/v4/api/effect/reactivity/Atom) and
  [AtomRegistry](https://effect.website/docs/v4/api/effect/reactivity/AtomRegistry):
  framework-independent view Models.
- [React Atom hooks](https://effect.website/docs/v4/api/atom-react/Hooks) and
  [RegistryContext](https://effect.website/docs/v4/api/atom-react/RegistryContext):
  the official Connector binding.
- [Effect v3 to v4 migration guide](https://github.com/Effect-TS/effect/blob/main/MIGRATION.md).

## Construct-specific usage

Define service tags with `Context.Service`; return typed Effect values from
services. A Fixture is an actual Effect Layer built through the verified
[Fixture constructors](../../packages/construct-core/src/fixture.ts).
A Frame owns its Registry and acquisition Scope. Model evaluations have
separate scopes: cancelling a request must not release its Frame's services.
Use the [app runtime](../../packages/construct-runtime/src/app.ts),
[Frame runtime](../../packages/construct-core/src/runtime.ts) and
[work tracker](../../packages/construct-runtime/src/work.ts) rather than
creating an additional runtime, supplying a default Live layer or relying
on synchronous Registry disposal.

For examples and the precise authoring boundary, see
[practice](../practice/README.md).
