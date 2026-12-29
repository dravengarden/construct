// Construct's Story runtime. The authoring shape is CSF 4's (preview, meta,
// story, extend); composition and the run are Construct's own. No renderer or
// framework is imported here: an adapter supplies `mount` and the test tools.
import { storyId, storyName } from './story-id';

export { storyId, storyName } from './story-id';

type OneOrMany<T> = T | readonly T[];
type Loose = { readonly [key: string]: unknown };
type Field<T, K extends string> = T extends { readonly [P in K]: infer V } ? V : unknown;
// What a preview's or a meta's `.type<...>()` declares.
export type ParametersOf<T> = Field<T, 'parameters'> & Loose;
export type GlobalsOf<T> = Field<T, 'globals'> & Loose;
export type ArgsOf<T> = Field<T, 'args'>;

export interface ArgType {
  readonly name?: string;
  readonly description?: string;
  readonly type?: string | { readonly name: string };
  readonly control?: string | false | null | { readonly type?: string; readonly [key: string]: unknown };
  readonly options?: readonly unknown[];
  // Args stay JSON on the wire; the Story receives the mapped value.
  readonly mapping?: Readonly<Record<string, unknown>>;
}
export type ArgTypes = Readonly<Record<string, ArgType>>;

// Queries bound to the Frame's root, and a user. The adapter owns the types.
export interface AnyTools {
  readonly canvas: unknown;
  readonly userEvent: unknown;
}
export interface BaseContext<A, T, Tools extends AnyTools> {
  readonly id: string;
  readonly title: string;
  readonly name: string;
  readonly component: unknown;
  readonly tags: readonly string[];
  readonly parameters: ParametersOf<T>;
  readonly globals: GlobalsOf<T>;
  readonly argTypes: ArgTypes;
  readonly args: A;
  readonly loaded: Record<string, unknown>;
  readonly abortSignal: AbortSignal;
  readonly canvasElement: HTMLElement;
  // Available in play, and in afterEach of a Story with a play function.
  readonly canvas: Tools['canvas'];
  readonly userEvent: Tools['userEvent'];
}
export type Cleanup = () => unknown;
// biome-ignore lint/suspicious/noConfusingVoidType: a hook may simply return nothing
type HookResult = void | Cleanup;
export interface StoryLevel<C, Node, Decorator> {
  readonly args?: object;
  readonly argTypes?: { readonly [key: string]: ArgType | undefined };
  readonly parameters?: object;
  readonly tags?: readonly string[];
  readonly loaders?: OneOrMany<(context: C) => unknown>;
  readonly beforeEach?: OneOrMany<(context: C) => HookResult | Promise<HookResult>>;
  readonly afterEach?: OneOrMany<(context: C) => unknown>;
  readonly decorators?: OneOrMany<Decorator>;
  // biome-ignore lint/suspicious/noExplicitAny: args are checked by the adapter's factory types
  readonly render?: (args: any, context: C) => Node;
  readonly play?: (context: C) => unknown;
}
export interface PreviewLevel<C, Node, Decorator> extends StoryLevel<C, Node, Decorator> {
  readonly initialGlobals?: object;
  readonly beforeAll?: () => HookResult | Promise<HookResult>;
}
export interface MetaLevel<C, Node, Decorator> extends StoryLevel<C, Node, Decorator> {
  readonly title?: string;
  readonly component?: unknown;
  readonly globals?: object;
}
export interface NamedLevel<C, Node, Decorator> extends StoryLevel<C, Node, Decorator> {
  readonly name?: string;
  readonly globals?: object;
}

function list<T>(value: OneOrMany<T> | undefined): readonly T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value as T];
}
function plain(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
// Plain objects merge key by key; a later array or scalar replaces. An
// undefined value is omission and inherits.
export function mergeParameters(...sets: readonly (object | undefined)[]): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const set of sets)
    for (const [key, value] of Object.entries(set ?? {})) {
      if (value === undefined) continue;
      const earlier = Object.hasOwn(result, key) ? result[key] : undefined;
      Object.defineProperty(result, key, {
        value: plain(value) && plain(earlier) ? mergeParameters(earlier, value) : value,
        configurable: true,
        enumerable: true,
        writable: true,
      });
    }
  return result;
}
// `!tag` at a later level removes an earlier tag.
function mergeTags(...levels: readonly (readonly string[] | undefined)[]) {
  const tags = new Set<string>();
  for (const tag of levels.flatMap((level) => level ?? [])) {
    if (tag.startsWith('!')) tags.delete(tag.slice(1));
    else tags.add(tag);
  }
  return [...tags];
}
function normalizeArgTypes(types: Record<string, unknown>): ArgTypes {
  return Object.fromEntries(
    Object.entries(types).map(([key, value]) => {
      const type = value as ArgType;
      return [key, typeof type.type === 'string' ? { ...type, type: { name: type.type } } : type];
    }),
  );
}

// One Story derived from another. Hooks append, data merges, the rest replaces.
export function extendLevel<C, Node, Decorator>(
  base: NamedLevel<C, Node, Decorator>,
  next: NamedLevel<C, Node, Decorator>,
): NamedLevel<C, Node, Decorator> {
  const joined: Record<string, unknown> = {};
  for (const key of ['loaders', 'beforeEach', 'afterEach', 'decorators', 'tags'] as const) {
    const values = [...list<unknown>(base[key]), ...list<unknown>(next[key])];
    if (values.length) joined[key] = values;
  }
  return {
    ...base,
    ...next,
    args: { ...base.args, ...next.args },
    argTypes: normalizeArgTypes(mergeParameters(base.argTypes, next.argTypes)),
    parameters: mergeParameters(base.parameters, next.parameters),
    globals: { ...base.globals, ...next.globals },
    ...joined,
  };
}

export interface ComposedStory<C, Node, Decorator> {
  readonly id: string;
  readonly title: string;
  readonly name: string;
  readonly component: unknown;
  readonly tags: readonly string[];
  readonly parameters: Record<string, unknown>;
  readonly args: Record<string, unknown>;
  readonly argTypes: ArgTypes;
  readonly globals: Record<string, unknown>;
  readonly play: ((context: C) => unknown) | undefined;
  readonly render: ((args: never, context: C) => Node) | undefined;
  // Innermost first: the Story's own, then its meta's, then the preview's.
  readonly decorators: readonly Decorator[];
  readonly loaders: readonly (readonly ((context: C) => unknown)[])[];
  readonly beforeEach: readonly ((context: C) => HookResult | Promise<HookResult>)[];
  readonly afterEach: readonly ((context: C) => unknown)[];
}
export function composeStory<C, Node, Decorator>(
  preview: PreviewLevel<C, Node, Decorator>,
  meta: MetaLevel<C, Node, Decorator>,
  story: NamedLevel<C, Node, Decorator>,
  exported: string,
): ComposedStory<C, Node, Decorator> {
  const title = meta.title ?? 'Story';
  const levels = [preview, meta, story] as const;
  return {
    id: storyId(title, exported),
    title,
    name: story.name ?? storyName(exported),
    component: meta.component,
    tags: mergeTags(preview.tags, meta.tags, story.tags),
    parameters: mergeParameters(...levels.map((level) => level.parameters)),
    args: { ...preview.args, ...meta.args, ...story.args },
    argTypes: normalizeArgTypes(mergeParameters(...levels.map((level) => level.argTypes))),
    globals: { ...preview.initialGlobals, ...meta.globals, ...story.globals },
    play: story.play ?? meta.play,
    render: story.render ?? meta.render ?? preview.render,
    decorators: [...list(story.decorators), ...list(meta.decorators), ...list(preview.decorators)],
    loaders: levels.map((level) => list(level.loaders)),
    beforeEach: levels.flatMap((level) => list(level.beforeEach)),
    afterEach: levels.flatMap((level) => list(level.afterEach)).reverse(),
  };
}
function mapArgs(args: Record<string, unknown>, types: ArgTypes) {
  return Object.fromEntries(
    Object.entries(args).map(([key, value]) => {
      const mapping = types[key]?.mapping;
      if (!mapping) return [key, value];
      const map = (item: unknown) =>
        (typeof item === 'string' || typeof item === 'number') && Object.hasOwn(mapping, item) ? mapping[item] : item;
      return [key, Array.isArray(value) ? value.map(map) : map(value)];
    }),
  );
}

export type StoryPhase = 'loading' | 'preparing' | 'rendering' | 'playing' | 'finishing' | 'finished';
export interface StoryRun {
  phase(): StoryPhase;
  // Settles when afterEach has finished, or when an abort stopped the run.
  readonly finished: Promise<void>;
  // Runs every cleanup of this run once, latest first. A failing cleanup does
  // not keep the others from running.
  dispose(): Promise<void>;
}
export interface RunOptions<C, Node, Decorator, Tools extends AnyTools> {
  readonly canvasElement: HTMLElement;
  readonly args: Record<string, unknown>;
  readonly globals: Record<string, unknown>;
  readonly abortSignal: AbortSignal;
  // Resolves when the Story is on the page; returns its unmount.
  mount(story: ComposedStory<C, Node, Decorator>, context: C): Promise<Cleanup>;
  // Loaded only for a Story with a play function.
  tools(root: HTMLElement): Promise<Tools>;
}
export function runStory<C, Node, Decorator, Tools extends AnyTools>(
  story: ComposedStory<C, Node, Decorator>,
  options: RunOptions<C, Node, Decorator, Tools>,
): StoryRun {
  const { abortSignal, canvasElement } = options;
  // Owned by this run. Two documents, or two runs, never share a list.
  const cleanups: Cleanup[] = [];
  let tools: Tools | undefined;
  let phase: StoryPhase = 'loading';
  const need = (name: string) => {
    if (!tools) throw new Error(`context.${name} is only available in play, and the Story "${story.id}" is not there`);
    return tools;
  };
  const context = {
    id: story.id,
    title: story.title,
    name: story.name,
    component: story.component,
    tags: story.tags,
    parameters: story.parameters,
    globals: options.globals,
    argTypes: story.argTypes,
    args: mapArgs(options.args, story.argTypes),
    loaded: {} as Record<string, unknown>,
    abortSignal,
    canvasElement,
    get canvas() {
      return need('canvas').canvas;
    },
    get userEvent() {
      return need('userEvent').userEvent;
    },
  };
  const typed = context as unknown as C;
  async function run() {
    // The levels are ordered; the loaders of one level run together. Merge in
    // the declared order, so that symbol-keyed Fixture payloads keep theirs.
    for (const loaders of story.loaders) {
      if (abortSignal.aborted) return;
      Object.assign(context.loaded, ...(await Promise.all(loaders.map((load) => load(typed)))));
    }
    phase = 'preparing';
    for (const hook of story.beforeEach) {
      if (abortSignal.aborted) return;
      const cleanup = await hook(typed);
      if (cleanup) cleanups.push(cleanup);
    }
    if (abortSignal.aborted) return;
    phase = 'rendering';
    // The import may overlap the first render.
    const loading = story.play ? options.tools(canvasElement) : undefined;
    loading?.catch(() => {});
    cleanups.push(await options.mount(story, typed));
    if (story.play) {
      tools = await loading;
      if (abortSignal.aborted) return;
      phase = 'playing';
      await story.play(typed);
    }
    phase = 'finishing';
    for (const hook of story.afterEach) {
      if (abortSignal.aborted) return;
      await hook(typed);
    }
    phase = 'finished';
  }
  const finished = run();
  let disposal: Promise<void> | undefined;
  return {
    phase: () => phase,
    finished,
    dispose: () => {
      disposal ??= (async () => {
        await finished.catch(() => {});
        const errors: unknown[] = [];
        for (const cleanup of cleanups.splice(0).reverse()) {
          try {
            await cleanup();
          } catch (error) {
            errors.push(error);
          }
        }
        if (errors.length === 1) throw errors[0];
        if (errors.length) throw new AggregateError(errors, 'Several Story cleanups failed');
      })();
      return disposal;
    },
  };
}
