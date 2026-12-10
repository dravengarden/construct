import { Schema } from 'effect';

export class ScriptError extends Schema.TaggedError<ScriptError>()('ScriptError', {
  message: Schema.String,
}) {}

export interface ScriptContext {
  readonly loaded: object;
  readonly canvasElement: HTMLElement;
}
export interface ScriptStep<C extends ScriptContext> {
  readonly label: string;
  readonly perform: (context: C, signal: AbortSignal) => void | Promise<void>;
}
export type PlayMode = 'auto' | 'controlled';

export function step<C extends ScriptContext>(label: string, perform: ScriptStep<C>['perform']): ScriptStep<C> {
  return { label, perform };
}

export function click(testId: string): ScriptStep<ScriptContext> {
  return step(`click ${testId}`, (context, signal) => {
    signal.throwIfAborted();
    const elements = [...context.canvasElement.querySelectorAll<HTMLElement>('[data-testid]')].filter(
      (node) => node.dataset.testid === testId,
    );
    if (elements.length !== 1) throw new ScriptError({ message: `Expected one test id: ${testId}` });
    elements[0]!.click();
  });
}

export class ScriptRunner<C extends ScriptContext> {
  private cursor = 0;
  private active = false;
  private failure: string | undefined;
  constructor(
    private readonly steps: readonly ScriptStep<C>[],
    private readonly context: C,
    private readonly awaitIdle: () => Promise<unknown>,
    private readonly signal: AbortSignal,
  ) {}

  state() {
    return { cursor: this.cursor, total: this.steps.length, busy: this.active, error: this.failure };
  }

  private async next() {
    this.signal.throwIfAborted();
    const current = this.steps[this.cursor];
    if (!current) return;
    await current.perform(this.context, this.signal);
    this.signal.throwIfAborted();
    await this.awaitIdle();
    this.signal.throwIfAborted();
    this.cursor++;
  }

  private async perform(all: boolean) {
    if (this.active || this.failure) throw new ScriptError({ message: 'Script is busy or requires reset' });
    this.active = true;
    try {
      do {
        await this.next();
      } while (all && this.cursor < this.steps.length);
    } catch (error) {
      this.failure = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      this.active = false;
    }
    return this.state();
  }
  step() {
    return this.perform(false);
  }
  run() {
    return this.perform(true);
  }
}

export type ScriptHandle = Pick<ScriptRunner<ScriptContext>, 'state' | 'step' | 'run'>;
export interface ScriptBinding {
  readonly mode: PlayMode;
  readonly signal: AbortSignal;
  readonly awaitIdle: () => Promise<unknown>;
  readonly bind: (runner: ScriptHandle) => void;
}
const bindingKey = Symbol('construct/script-frame');
const playKey = Symbol('construct/script-play');

export function bindScript(loaded: object, binding: ScriptBinding) {
  Reflect.set(loaded, bindingKey, binding);
}

export function isScriptPlay(value: unknown): boolean {
  return typeof value === 'function' && Reflect.get(value, playKey) === true;
}

export function scriptPlay<C extends ScriptContext>(...steps: readonly ScriptStep<C>[]) {
  const play = async (context: C) => {
    const binding = Reflect.get(context.loaded, bindingKey) as ScriptBinding | undefined;
    if (!binding) throw new ScriptError({ message: 'Script requires a Construct Frame lifecycle binding' });
    binding.signal.throwIfAborted();
    const runner = new ScriptRunner(steps, context, binding.awaitIdle, binding.signal);
    binding.bind(runner);
    if (binding.mode === 'auto') await runner.run();
  };
  Object.defineProperty(play, playKey, { value: true });
  return play;
}
