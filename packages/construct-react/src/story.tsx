// The React authoring surface: definePreview, preview.meta, meta.story and
// story.extend, with args inferred from the component.
import {
  type ArgsOf,
  type ArgType,
  type BaseContext,
  type Cleanup,
  type ComposedStory,
  composeStory,
  extendLevel,
  type MetaLevel,
  type NamedLevel,
  type PreviewLevel,
  type StoryLevel,
} from '@construct/core/story';
import { type ComponentType, createElement, type ReactElement, type ReactNode, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import type { StoryTools } from './testing';

export type { ArgType, ArgTypes } from '@construct/core/story';

// biome-ignore lint/suspicious/noExplicitAny: the default of an unannotated context accepts any Story's args
export type AnyArgs = any;
export type StoryContext<A = AnyArgs, T = unknown> = BaseContext<A, T, StoryTools>;
/** Renders the decorated Story, optionally with other args. */
export type StoryComponent<A = AnyArgs> = (update?: { readonly args?: Partial<A> }) => ReactElement;
export type Decorator<A = AnyArgs, T = unknown> = (Story: StoryComponent<A>, context: StoryContext<A, T>) => ReactNode;
export type Loader<A = AnyArgs, T = unknown> = (context: StoryContext<A, T>) => unknown;

type Level<A, T> = Omit<
  StoryLevel<StoryContext<A, T>, ReactNode, Decorator<A, T>>,
  'args' | 'argTypes' | 'parameters' | 'render'
> & {
  readonly argTypes?: { readonly [K in keyof A]?: ArgType };
  readonly parameters?: StoryContext<A, T>['parameters'];
  readonly render?: (args: A, context: StoryContext<A, T>) => ReactNode;
};
type Globals<T> = { readonly globals?: Partial<StoryContext<unknown, T>['globals']> };
export type PreviewInput = Level<AnyArgs, unknown> & {
  readonly args?: object;
  readonly initialGlobals?: object;
  readonly beforeAll?: PreviewLevel<StoryContext, ReactNode, Decorator>['beforeAll'];
};
export type MetaInput<T, A, Given extends PropertyKey> = Level<A & ArgsOf<T>, T> &
  Globals<T> & {
    readonly title?: string;
    readonly component?: ComponentType<A>;
    readonly args?: Partial<A & ArgsOf<T>> & { readonly [K in Given]: unknown };
  };
// What the meta gives is optional in its Stories; the rest keeps its modifier.
type Remaining<A, Given extends PropertyKey> = { [K in keyof A as K extends Given ? never : K]: A[K] } & {
  [K in keyof A as K extends Given ? K : never]?: A[K];
};
type NamedInput<T, A> = Level<A, T> & Globals<T> & { readonly name?: string };
export type StoryInput<T, A, Given extends PropertyKey> = NamedInput<T, A> &
  // biome-ignore lint/complexity/noBannedTypes: {} asks whether every remaining arg is optional
  ({} extends Remaining<A, Given> ? { readonly args?: Remaining<A, Given> } : { readonly args: Remaining<A, Given> });
type Fixed<T, A> = NamedInput<T, A> & { readonly args?: Partial<A>; readonly render: () => ReactNode };

export interface Preview<T = unknown> {
  readonly _tag: 'Preview';
  readonly input: PreviewInput;
  /** Declares the parameters, the globals or additional args of every Story. */
  type<R>(): Preview<T & R>;
  meta<A extends object, Given extends PropertyKey = never>(
    input: MetaInput<T, A, Given>,
  ): Meta<T, A & ArgsOf<T>, Given>;
}
export interface Meta<T, A, Given extends PropertyKey = never> {
  readonly _tag: 'Meta';
  readonly input: object;
  readonly preview: Preview<T>;
  /** Declares args that the component does not have. */
  type<R>(): Meta<T & R, A & ArgsOf<R>, Given>;
  /** A Story whose render takes no args needs none. */
  story(input: (() => ReactNode) | Fixed<T, A>): Story<T, A>;
  story(input: StoryInput<T, A, Given>): Story<T, A>;
  // biome-ignore lint/complexity/noBannedTypes: {} asks whether every remaining arg is optional
  story(...input: {} extends Remaining<A, Given> ? [] : [never]): Story<T, A>;
}
export interface Story<T, A> {
  readonly _tag: 'Story';
  readonly input: object;
  readonly meta: { readonly input: object; readonly preview: { readonly input: PreviewInput } };
  readonly composed: {
    readonly args: A;
    readonly parameters: StoryContext<A, T>['parameters'];
    readonly tags: readonly string[];
  };
  extend(input: NamedInput<T, A> & { readonly args?: Partial<A> }): Story<T, A>;
}

type AnyPreview = PreviewLevel<StoryContext, ReactNode, Decorator>;
type AnyMeta = MetaLevel<StoryContext, ReactNode, Decorator>;
type AnyStory = NamedLevel<StoryContext, ReactNode, Decorator>;
export type ReactStory = ComposedStory<StoryContext, ReactNode, Decorator>;
// The runtime reads only the inputs, so a Story with any args fits.
export type StoryFactory = Pick<Story<unknown, unknown>, 'input' | 'meta'>;
export function composeReactStory(story: StoryFactory, exported: string): ReactStory {
  return composeStory(
    story.meta.preview.input as AnyPreview,
    story.meta.input as AnyMeta,
    story.input as AnyStory,
    exported,
  );
}
function makeStory(input: AnyStory, meta: StoryFactory['meta']): Story<unknown, AnyArgs> {
  let composed: ReactStory | undefined;
  return {
    _tag: 'Story',
    input,
    meta,
    get composed() {
      composed ??= composeReactStory({ input, meta }, 'Story');
      return composed;
    },
    extend: (next) => makeStory(extendLevel(input, next as AnyStory), meta),
  };
}
export function definePreview(input: PreviewInput): Preview {
  const preview = {
    _tag: 'Preview',
    input,
    type: () => preview,
    meta(metaInput: object) {
      const meta = {
        _tag: 'Meta',
        input: metaInput,
        preview,
        type: () => meta,
        story: (story: AnyStory | (() => ReactNode) = {}) =>
          makeStory(typeof story === 'function' ? { render: story } : story, meta),
      };
      return meta;
    },
  };
  // The factory types above are the contract; the values carry no types.
  return preview as unknown as Preview;
}

// The context has lazy members; a copy would evaluate them.
function withArgs(context: StoryContext, args: object): StoryContext {
  return Object.create(context, { args: { value: { ...context.args, ...args }, enumerable: true } });
}
// Each decorator receives a component with one identity for the whole mount:
// a decorator that renders again must not remount the Story below it. They are
// made here, once, and never while React renders.
function decorated(story: ReactStory, context: StoryContext): ReactElement {
  const { render, component } = story;
  if (!render && !component) throw new Error(`Story "${story.id}" has neither a render function nor a component`);
  let current = context;
  const leaf = ({ context: value }: { context: StoryContext }) =>
    render ? render(value.args as never, value) : createElement(component as ComponentType, value.args);
  let inner: StoryComponent = (update) => {
    if (update?.args) current = withArgs(current, update.args);
    return createElement(leaf, { context: current });
  };
  for (const decorator of story.decorators) {
    const below = inner;
    inner = (update) => {
      if (update?.args) current = withArgs(current, update.args);
      return decorator(below, current) as ReactElement;
    };
  }
  const outer = inner;
  return createElement(function storyRoot() {
    // Rendering from the top starts from the Story's own args again.
    current = context;
    return outer();
  });
}

function Committed({ done, children }: { done: () => void; children: ReactNode }) {
  useLayoutEffect(done, [done]);
  return children;
}
/** Resolves in the commit that puts the Story on the page. */
export function mountStory(story: ReactStory, context: StoryContext): Promise<Cleanup> {
  return new Promise((resolve, reject) => {
    let settled = false;
    // Errors below the Frame's boundary never get here.
    const root = createRoot(context.canvasElement, {
      onUncaughtError: (error) => {
        if (settled) reportError(error);
        settled = true;
        reject(error);
      },
    });
    const done = () => {
      settled = true;
      resolve(() => root.unmount());
    };
    root.render(<Committed done={done}>{decorated(story, context)}</Committed>);
  });
}
