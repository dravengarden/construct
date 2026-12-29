# Construct authoring practice

## Layers

| Module | Responsibility |
|---|---|
| `*.domain.ts` | Schema types, tagged errors, pure functions. |
| `*.service.ts` | Context tags and Effect interfaces. |
| `*.live.ts` / `*.fixtures.ts` | Live and verified Fixture Layers. |
| `*.model.ts` | Atoms on the one app runtime. |
| `*.connector.tsx` | Read/write Atoms and map results to view props. |
| `*.view.tsx` | Pure props-to-markup components. |
| `*.frame.tsx` | Props and slots in, markup and DOM behavior out: focus, gestures, measurement, portals. |

Use the Model for domain state and effects, not React View hooks. Views can
keep named ephemeral open/focus/IME/observer UI state, refs and ids. A View
may import another View and Domain types, never a Connector, Frame, Service,
Model, API client, or data-side-effect global. It does not read React context
either, whether by `useContext`, `<Context.Consumer>` or `contextType`.

The app's [runtime module](../../packages/conformance/example/app-runtime.ts)
calls `defineAppRuntime` once. The app entry explicitly calls
`application.seedLive(registry, live)`; a Frame seeds its selected verified
Layer and standalone atom seeds. Never supply an implicit Live fallback.
Expected domain errors become ordinary view props; a missing service becomes
a tagged MissingService render failure.

### Frame components

Bottom sheets, dialogs, navigation shells and lightboxes know nothing about the
application, but own real DOM behavior. Such a component is a *Frame*,
`*.frame.tsx`. (A Canvas also has Frames; those are the device frames around a
Story.) See the [example](../../packages/tests/consumer/src/sheet.frame.tsx)
and its [Scenes](../../packages/tests/consumer/stories/sheet.stories.tsx).

- It takes props, callbacks and slots (`ReactNode`).
- It may use refs, effects, portals, and React context between itself and its
  descendants. A descendant that reads the context is a Frame too. The context
  itself may live in a plain module, which is then held to the same rules.
- It imports Views, other Frames and Domain types. It never imports a Model,
  Service, Fixture, Connector, Effect, an atom binding or a data library, and
  uses no network or storage.
- Connectors, other Frames, composition roots, stories and tests import it.

A View does not import a Frame. A View is a pure function of its props, so it
renders the same anywhere; a Frame inside it would bring focus, portals and
context along. The Connector composes the two instead:
`<Sheet open={open} onClose={close}><SettingsView {...settings} /></Sheet>`.

A Frame is not a place to avoid the Model. Ask who needs the state:

| State | Owner |
|---|---|
| Which sheet is open, the selected tab, the chosen detent that is restored later | A Model. It reaches the Frame as props, and changes leave it through callbacks. |
| The drag offset, the measured height, which element had the focus | The Frame. |

The checker cannot see the meaning of a value, so the names of `useState`,
`useReducer` and `useSyncExternalStore` results must say which DOM state they
hold: `dragOffset`, `measuredHeight`, `isDragging`. `selectedTab` is rejected.
Renaming application state to pass is the wrong fix; move it to a Model.

### Features that need each other

The import graph has no edges between two Models, two Fixtures or two
Connectors. That is intended, not a gap: a feature is replaceable, testable and
renderable alone only while its layers do not reach into another feature's.

| You want | Write |
|---|---|
| A Model that needs another feature's data | Read the other feature's Service in this Model. The Service is the feature's public interface; state that both features share belongs in it, for example as a stream. |
| A screen that shows two features' state | One Connector that reads both Models. |
| A Fixture that needs another feature's Services | One Fixture per feature, combined in the story or test with `mergeFixtures`. |
| A Connector inside another feature's layout | A slot: the outer Connector and View take a `ReactNode` prop. The composition root passes the inner Connector in; a Scene does the same in `render: () => <Shell player={<PlayerConnector />} />`. |

Effect finds a Service by its key alone. Two branches that each declare
`Context.Service<…>()('app/NativeRelease')` in a file of their own merge without
a conflict and typecheck, and at run time the Layer merged last replaces the
other. The checker therefore rejects a key that is declared in more than one
place below the root and names both files. Import the one Service, or give each
its own key; a key that contains the feature's name avoids the clash.

- The key is read from literals, concatenations, templates and constants,
  including a constant imported directly from a local module.
- A key that is computed any other way, such as in a factory function, is not
  compared. It does not fail; every run lists it with its file and line.
- Two test files may use the same key, because they never run together. A test
  and the application may not.
- Merging Fixtures of two different Services with one key fails at once, also
  when the key is computed. Merged Live Layers cannot be checked this way: a
  Layer keeps only the key. The static check is what protects them.

Two kinds of component legitimately have no layer. The *composition root*
(the app's root component) imports Connectors and fills their slots. An
*engine host* is a provider that owns an imperative element, such as an audio
element, and publishes it to a Service. Keep both small, name them without a
layer suffix and [record them](#components-without-a-layer).

### Atoms and user gestures

`AppRuntime.fn` is not guaranteed to run synchronously. Its Effect runs in the
setter's call stack only when the app Layer is already built and nothing before
the call suspends. Work that must happen inside a user gesture, such as
starting audio playback on iOS, must not depend on that. Give the Service a
plain function for it, expose the Service through a Model atom, and let the
Connector call the function directly in the event handler. Use `AppRuntime.fn`
for the state that follows.

Atoms compare values with `Object.is`. A write or a recomputed value with a
new object identity notifies every subscriber even when its content is equal.
Keep identities stable, or give the atom an equality:
`Atom.make(value).pipe(Atom.withEquality(equals))`.

Production modules import `defineAppRuntime`, `tracked`, `trackedStream`,
`persistent` and `MissingService` from `@construct/runtime`, and Connectors
import `useConstructResult` and `useScrollSurface` from
`@construct/runtime/react`. That package carries only Effect and the React atom binding. `@construct/core` and
`@construct/react` re-export the same bindings but also load schemas,
the Story runtime and the capture environment, so import them only from Fixtures,
Stories, Canvases and preview configuration. `useScrollSurface` names a
scroll container for synchronized Variant comparison; outside a Construct
Frame it does nothing.

## Real examples

These files are type-checked and rendered through the same
exports in an interactive Frame and in a built site:

- [Pure View](../../packages/conformance/example/task.view.tsx)
  and [pure story without Bar](../../packages/conformance/example/plain.stories.tsx).
- [Domain](../../packages/conformance/example/task.domain.ts),
  [Service](../../packages/conformance/example/task.service.ts),
  [Model](../../packages/conformance/example/task.model.ts) and
  [Connectors](../../packages/conformance/example/task.connector.tsx):
  async data, ordinary failure state and full Scene.
- [Fixtures](../../packages/conformance/example/task.fixtures.ts) and
  [Stories and Scenes](../../packages/conformance/example/task.stories.tsx).
- [Semantic Canvas](../../packages/conformance/example/overview.canvas.ts):
  static named Story imports, literal device/Fixture/theme fields, literal
  Variant globs (no expansion or layout writes in P1).

A Scene mounts Connectors, not a View redrawn from mock data. It may also mount
a Frame directly, with the same Fixtures, controls and Canvas support; use
`emptyFixture()` when its slots need no Service. Inside a Frame's slot, and only
there, a Scene may place a View. Write a pure Story directly on a View when no
Connectors are needed. Use the parent's
vocabulary: Story, Fixture, Scene, Script, Canvas, Section, Frame, Variant,
Snapshot.

## Fixtures and Scripts

Use `valueFixture` for already-available pure service values and
`effectFixture` for effectful/scoped acquisition. Combine them with
`mergeFixtures`, `provideFixture` and `provideMergeFixtures`. The actual
Layer and its sealed provenance are produced together. Raw Layers,
caller-written manifests and hidden raw Layer builds in provider bodies
are unsupported. Provider construction is inert; resourceful key overlaps
are rejected before acquisition. The static authoring checker verifies
the local import/construction boundary; it does not claim to introspect
arbitrary Effect or third-party code.

A later annotation (preview, meta, story, extend) replaces a Service of an
earlier one only when both use `valueFixture`. An `effectFixture` would be
acquired even though its value is never used, so an overlap with one is an
error that names both Fixtures. A preview default that stories may override is
therefore a `valueFixture`; its value can hold Effects, because only the
acquisition counts. Provide a scoped resource in the metas or stories that need
it.

Each annotation contributes a named slot. Select a declared Fixture or
latency/failure alternative for that slot before acquiring it. Empty/huge
are named Fixture choices; presets replace, not append. Generate data with
`generateEntity` from Schema and Story id, Fixture name and entity path.
Use `seed(atom, value)` separately for standalone UI atoms; the Frame
retains seeds through async setup and resets them on remount.

Use `scriptPlay` with typed steps and stable accessible selectors or test ids.
Normal mounts execute play once; controlled Construct
mounts bind its context without executing steps. Run/step use that runner
and await idle; reset/update remount with the current declared inputs,
not transient state. Update is not an in-place render promise.

A story that shows nothing on purpose, such as a closed dialog, declares it with
the tag `renders-nothing`; the [story check](#check-every-story) rejects an
undeclared empty story and a declared one that shows content. Next to
`scene(...)`, whose own tag it would replace, write both:
`tags: ['scene', 'renders-nothing']`.

## Test one feature

`application.seedLive` requires every Service of the app. A test of one feature
uses `seedTest`, which accepts any part of them:

```ts
import { seedTest, valueFixture } from '@construct/core';

const registry = AtomRegistry.make();
seedTest(application, registry, valueFixture(Items, { load: Effect.succeed([]) }));
registry.mount(items);
```

Combine several Services with `mergeFixtures`, or a list of Fixtures with
`composeFixtures([a, b])`, where a later one replaces a value of an earlier one.
Both keep the types of their members, so the result fits `seedTest`,
`seedLive`, `provideFixture` and an annotation without a cast. A known error
must be one that the application declares. A `ClosedFixture`, the erased type of
a Fixture in a list or a catalogue, is accepted as it is. A tracked read of any other
Service fails with the tagged `MissingService` and its key; there is no Live
fallback, and tests still cannot import `*.live.ts`.

## Deterministic environment

Install the [environment prelude](../../packages/conformance/native-prelude.ts)
as the first side-effect import in native preview configuration, before
any adopter modules. The Vite entry installs the prelude before the dynamic
story graph import. Both native lifecycle and portable lifecycle use the
bounded driver for timer-based promises and release. Do not use an
independent fake clock.

Use tracked effects/streams at Model and Service boundaries; explicitly
mark persistent subscriptions and their atom nodes. Persistent work does
not block idle; finite child work still does. Idle observes tracked finite
work, pending atoms, task/commit turns, fonts, images and supported animations.
Capture requires fresh documents. Default CSS animations/transition end
immediately; explicitly named finite CSS opt-ins are driven by virtual time.
On a Canvas and in a built site, idle waits for a finite animation but not for a
CSS animation without an end, such as a spinner or the focus ripple of a
component library: it has no settled state. An endless script animation
(`element.animate`) blocks idle, and the `IdleTimeout` names it; use CSS or
give it an end. A named opt-in must be finite in every mode.
Use the environment's locale/timezone formatting defaults (Intl and
locale-sensitive formatting), actual viewport and theme; do not assume
browser-local calendar getters emulate another OS timezone. Unsupported
settings are errors. The [device catalogue](../../packages/device-catalogue/src/index.ts)
provides shared viewport/safe-area/keyboard calculations, not a new keyboard
wire path. Frame dispose awaits evaluations and Scope; document dispose
also awaits beforeAll release before clean navigation.

## Check the structure

Run the reusable [Biome overrides](../../packages/biome.authoring.json)
and [import graph checker](../../packages/construct-core/src/authoring.ts).
The checker follows local aliases, reexports, type-only edges and script
blocks in Vue/Svelte files. Use named local UI state and observer-only
View effects so the allowed boundary is statically checkable. Effectful
Model atoms/functions use the shared AppRuntime and tracked boundary.
Do not construct Layers inside Models or hide construction in Fixture
dependencies. Keep `drafts/` out of production imports and default builds.
The checker treats a runtime helper from `@construct/runtime` and its
`@construct/core` re-export alike; `scene` and Fixture helpers come only from
`@construct/core`.

## Adopt in another repository

`just pack` writes `construct-runtime`, `construct-core`, `construct-react`
and `construct-device-catalogue` tarballs plus `SHA256SUMS`. List every
package you use by URL; the Construct packages are peers of each other, so
an omitted one is not fetched for you:

```json
{
  "dependencies": {
    "@construct/runtime": "https://…/construct-runtime-0.4.0.tgz",
    "@effect/atom-react": "4.2.1",
    "effect": "4.2.1"
  },
  "devDependencies": {
    "@construct/core": "https://…/construct-core-0.4.0.tgz",
    "@construct/device-catalogue": "https://…/construct-device-catalogue-0.4.0.tgz",
    "@construct/react": "https://…/construct-react-0.4.0.tgz",
    "vite": "8.4.2"
  }
}
```

The authoring gate needs no Construct service:

```sh
construct-authoring --root . --tsconfig tsconfig.json --baseline authoring-baseline.json
```

Without `--baseline` every diagnostic fails. With it, the committed file is a
ratchet over the number of diagnostics per file and message, so moving code
within a file changes nothing. New diagnostics fail. Fixed ones also fail
until `--update` shrinks the file, and `--update` refuses to add any unless
`--allow-growth` is also given (needed once, to create the file). Replacing
one diagnostic with an identical one in the same file is not detected.
Exit codes are 0 pass, 1 diagnostics or stale baseline, 2 usage or input error.

A relative import and an alias of the same file are the same edge. Code outside
`--root` cannot be checked, so importing it is a diagnostic, except that
stories and tests may import the preview configuration (`.construct/`)
beside the root. Import the preview relatively in stories: the Canvas index
reads that import literally and accepts no alias.

Exclude generated or vendored code explicitly, one `--exclude <path>` per file
or directory below the root. There are no patterns: every run prints each
excluded path with its number of files, and a path that matches nothing is an
error. An import of an excluded file counts as a package import, unless its
name declares a layer.

#### Components without a layer

A `.tsx`, `.jsx`, `.vue` or `.svelte` file without a layer suffix has no layer
rules of its own. The checker reports how many there are. To keep the list
short on purpose, commit a record and pass `--unlayered unlayered.json`:

```json
{
  "version": 1,
  "components": [
    { "path": "app-shell.tsx", "reason": "Composition root: fills the player slot." },
    { "path": "audio-host.tsx", "reason": "Engine host: owns the audio element and publishes to Playback." }
  ]
}
```

A component that is not in the record fails, and so does an entry whose file is
gone or has gained a layer. `--update` removes stale entries but never adds
one, because only a person can give the reason. Record a component that you
have not migrated yet the same way.

### Build the site of a repository

`construct-build` writes every Story as a page of a static site, which the
check below and a Construct review read. It needs only Vite:

```sh
construct-build --stories src --out out/site --public out/stage:/app
```

- `--stories` is a directory with `*.stories.tsx` files and can be repeated.
  `.construct/preview.ts(x)` below `--root` (the current directory) is the
  preview. An optional `.construct/vite.config.ts` adds plugins and aliases; the
  build does not read the configuration of your application.
- `--public <from>:<at>` copies a directory of static files to a path of the site.
- The site has `iframe.html?id=<story>`, a plain list in `index.html`, and
  `construct.json`: the Stories, the devices that Canvas documents declare for
  them, and a build id that changes exactly when a served byte changes. Nothing
  has to run the site to know what is in it.
- `--serve <port>` instead of `--out` serves the same pages from their sources on
  127.0.0.1, and a change reloads them.
- Every Story file is a chunk of its own, and the testing tools load only for a
  Story with a `play` function.

### Check every story

Two branches can each pass their gates and still break a story together: a
Connector starts to read a Service that another feature's stories do not
provide. Typecheck cannot see it, because a story erases the requirement. Build
the site and render everything:

```sh
construct-build --stories src --out out/site
construct-stories --site out/site --chromium "$(command -v chromium)"
```

```text
FAIL shell--default (Shell / Default)
  missing Service: app/Player, read by "read player"
Construct stories: FAIL, 41 of 42 stories passed, 9.8 s.
```

It serves the directory on loopback, runs stories in parallel, each in its own
browser context, and fails on a render error, an uncaught error, a console
error, a failed play function or story report, a missing Service, or an
undeclared empty story. A missing Service is reported even when the Connector
shows the failure as an ordinary state; this needs `reactLifecycle` in the
preview. A story that shows a loading state on purpose is judged after
`--settle` seconds, and the output lists the work that was still pending.
Endless CSS animations are accepted and listed as `Endless animation, not waited
for`, so one that you did not intend is visible.

#### On the devices that a Canvas declares

Without more, every story is rendered in a window of 1280x800, where content for
narrow screens does not exist. Do not declare such a story empty. Give it a
Canvas Frame with its device, and pass the Canvas documents:

```sh
construct-stories --site out/site --chromium "$(command -v chromium)" --canvas src
```

```text
FAIL shell--menu on iphone18Pro (Shell / Menu)
  missing Service: app/Player, read by "read player"
Shows nothing here, but on another device: shell--toolbar on desktop-1512
Rendered on: default window (39), iphone18Pro (3), desktop-1512 (1)
```

- `--canvas` takes a `*.canvas.ts` file or a directory to search, and can be
  repeated. Run it in the directory where the site was built. A Frame whose
  story is not in the site is an error, never a silent fallback.
- A story is rendered once for **every** distinct combination of device and
  settings that its Frames declare, and must pass in each. It is then not rendered in the default window; declare
  a desktop device to keep a wide rendering. Other stories use the default.
- The device comes from the catalogue: its web view, screen size, pixel ratio,
  touch, and the `pointer` and `hover` media features. Without settings it is
  held upright and shows a browser. The user agent stays that of the browser.
  The `fixture` of a Frame, and Variants, are not applied.
- The default window has no pointer at all: neither `(pointer: fine)` nor
  `(hover: hover)` matches. A desktop device has a mouse.
- A story may show nothing on one device if it shows something on another; the
  output lists where. `renders-nothing` still means nothing on all of them.
- `--timeout` applies to each rendering, `--jobs` and `--total-timeout` to all of
  them together. `--json` has one result per rendering, with its `device` and
  `settings`.

#### Orientation, shell, theme, text size and motion

A Frame can declare more than its device:

```ts
frame('Home screen', Player, { device: 'iphone18Pro', shell: 'pwa' }),
frame('Turned, large text', Player, {
  device: 'iphone18Pro',
  orientation: 'landscape',
  theme: 'dark',
  textScale: 1.5,
  reducedMotion: true,
}),
```

```text
Rendered on: iphone18Pro pwa (1), iphone18Pro landscape dark text-1.5 reduced-motion (1)
```

| Field | Values | What the check applies |
|---|---|---|
| `orientation` | `portrait`, `landscape` | Web view, screen, `orientation` and `screen.orientation`. A desktop has none. |
| `shell` | `browser`, `pwa` (home screen), `native` (web view of an app) | Size of the web view and its safe area |
| `theme` | `light`, `dark` | `prefers-color-scheme` |
| `textScale` | 0.5 to 4 | The browser's default font size, see below |
| `reducedMotion` | `true`, `false` | `prefers-reduced-motion: reduce` |

An omitted field and its default (`portrait`, `browser`, `light`, 1, `false`) are
the same rendering. All of them also reach same-origin pages in an `iframe`. The
interactive Canvas applies only `theme`: there the reviewer chooses the
orientation and the shell, and text size and motion are those of their browser.

- **Theme.** The check changes the media feature, nothing else. An environment
  prelude that always passes `theme: 'light'` keeps `color-scheme: light`; pass
  `pageTheme()` there, as the
  [consumer fixture](../../packages/tests/consumer/.construct/environment.ts) does. A frame inside the review page cannot
  set that feature for a story of another origin. The review page and its
  pictures therefore open a story with `?theme=dark&kind=phone` as well; `pageTheme()`
  takes the address before the media feature. `kind` is `phone`, `tablet` or
  `desktop`, for an application that chooses its layout by the pointer.
- **Text size.** `textScale: 1.5` is what a reader gets who sets the browser's
  default font size to 24 px. It scales `rem` and `em` sizes that start from the
  default, the keywords such as `medium`, form controls and unstyled text, and
  `em` in media queries. Sizes are rounded to whole pixels of the default size. It does
  not scale text in `px`, or anything below a root font size in `px`. It is not
  page zoom, not Android's enlargement of all text, and not iOS Dynamic Type
  (`-apple-system-body`), and `env(preferred-text-scale)` stays 1.
- **Shell.** `(display-mode: standalone)` does not match and `navigator.standalone`
  is not set, because Chromium cannot emulate them. No status bar, browser bar or
  home indicator is drawn, and no keyboard is shown.

#### Safe areas

With an `orientation` or a `shell`, the check gives the page the safe area of
that web view from the catalogue, in standard CSS and in same-origin pages in an
`iframe`:

```css
padding-bottom: env(safe-area-inset-bottom);
```

A real device reports these insets only to a page with `viewport-fit=cover` in
its viewport tag, and otherwise keeps the page out of the area. The check always
reports them, so it does not find a missing tag. A tablet browser has a safe area
too. A Frame gets it by naming the shell, `shell: 'browser'`; without any of the
two fields the insets stay 0.

In the interactive Canvas a Frame is an `iframe` in the reviewer's browser, and no
page can set `env()` for another one. It is 0 there, and the insets are the
variables `--construct-safe-area-top`, `-right`, `-bottom` and `-left` on the root
element. The check sets them as well. To see the safe area in both, and on a
device, write once in the adopter's CSS:

```css
:root { --safe-bottom: var(--construct-safe-area-bottom, env(safe-area-inset-bottom, 0px)); }
```

A page in an `iframe` inside the story does not inherit variables. In the
interactive Canvas it has no safe area unless the story copies them.

#### Pictures

```sh
construct-stories --site out/site --chromium "$(command -v chromium)" \
  --canvas src --pictures out/pictures
```

This writes one PNG per rendering, of the web view at the pixel ratio of the
device: `<story>@<device>[@<setting>]….png`, for example
`shell--menu@iphone18Pro@landscape@dark.png`, or `shell--menu@default.png` for the
default window. In `--json` the name is `picture.file` of the result. Use them for
review, or as input to a comparison of your own; the command compares nothing.

- The directory is created if needed. Nothing is written outside it: a story whose
  id contains a path is an error, and a link with the name of a picture is
  replaced, not followed. Pictures that this run will write are removed first;
  other files stay.
- A picture is taken after the story was judged, also of a failed story. A story
  that did not finish has none, and the last line counts them.
- For the picture, endless animations are held at their first frame, finite ones
  are finished, and the text caret is hidden, also in same-origin pages in an
  `iframe`. Nothing else is held: a video, an animated image, a canvas, a clock or
  random data differs between runs. A picture that still changed after five
  seconds is listed, and has `picture.stable: false`.
- The same build, browser, fonts and platform give the same bytes. Another browser
  version or machine may not.
- The browser runs with fixed color and font rasterization, so text can be placed
  slightly differently than without `--pictures`.

#### Limits

`--timeout` limits one story and `--total-timeout` the run; stories that were
not reached fail it.

`--idle-timeout` is the real time that one page may take to become idle after each
step of a Script. The work of a step itself is only limited by `--timeout`. The
default of 6 seconds is enough for a single page. The same-origin pages of a story share one thread and start one after
the other, so a board of 40 pages can need more, and all the more when other
stories run at the same time:

```sh
construct-stories --site out/site --chromium "$(command -v chromium)" \
  --idle-timeout 20
```

It applies to the story and to every page in it, and must be less than `--timeout`
(30 by default), which you may have to raise too. It is only a limit: a story that
is ready earlier does not wait for it, and a page that never becomes idle fails
after it, with the work it was waiting for. It does not change virtual time. The
site must be built with version 0.3.1 or later.

The browser is any Chromium or Chrome; the command
downloads nothing. In a container without sandbox support add
`--chromium-arg=--no-sandbox`. The browser writes only below one directory
that the command creates in `TMPDIR` and removes after the browser has exited.
That path must be short enough for a Unix socket; a longer one is an error that
says so. Exit codes are 0 pass, 1 failing stories, 2 usage, input or browser
error.

### Lint and example

Run the View and layer import rules with
`biome lint --config-path node_modules/@construct/core/biome.authoring.json src`.
The [consumer fixture](../../packages/tests/consumer/README.md) is a complete
small adopter that the gate installs, typechecks and builds this way.

The P1 gate is `nix develop -c just verify-format`. Its compiled index
harness is built by `bun run build:index` in the locked packages workspace;
`dist/index-canvas conformance/example/overview.canvas.ts` emits references
and source locations without loading the imported Stories.

This practice covers authoring and runtime conformance. Per-worktree dev
server registration, Host Canvas layout, Variant comparison, generic
settings/action controls and keyboard dispatch are part of the worktree
Canvas; see the [construct-design skill](../../skills/construct-design/SKILL.md). Product Snapshot/interaction
workflows, visual diff and external capture belong to P3. Do not rewrite old
published reviews or v1 bridge behavior.
