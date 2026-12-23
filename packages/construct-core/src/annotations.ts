import type { Bar } from './bar';
import { validateConstructBar } from './bar';
import { type ControlBindings, mergeControls, validateControls } from './controls';
import { type AtomSeed, type ClosedFixture, composeFixtures, InvalidFixture } from './fixture';

export interface ConstructParameters {
  construct?: { fixtureName?: string; bar?: Bar | false };
}
type AuthorParameters = Record<string, unknown> & {
  construct?: { fixtureName?: never; bar?: Bar | false };
};

export interface FixtureDefinition {
  readonly layer: ClosedFixture;
  readonly latency?: Readonly<Record<string, ClosedFixture>>;
  readonly failures?: Readonly<Record<string, ClosedFixture>>;
}
export interface FixtureAnnotation<P extends AuthorParameters = AuthorParameters> {
  readonly fixtureName: string;
  readonly fixtures: ClosedFixture;
  readonly atoms?: readonly AtomSeed[];
  readonly alternatives?: Readonly<Record<string, FixtureDefinition>>;
  readonly latency?: Readonly<Record<string, ClosedFixture>>;
  readonly failures?: Readonly<Record<string, ClosedFixture>>;
  readonly parameters?: P;
  readonly controls?: ControlBindings;
  readonly loaders?: readonly ((context: {
    readonly abortSignal: AbortSignal;
    readonly loaded: object;
  }) => object | Promise<object>)[];
}

const description = 'construct/fixture';
class Contribution {
  constructor(
    readonly annotation: FixtureAnnotation,
    readonly scene: boolean,
  ) {}
}

function name(value: string) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new InvalidFixture({ message: `Invalid Fixture name: ${value}` });
}
function annotate<P extends AuthorParameters>(input: FixtureAnnotation<P>, isScene: boolean) {
  name(input.fixtureName);
  if (input.parameters?.construct && Object.hasOwn(input.parameters.construct, 'fixtureName')) {
    throw new InvalidFixture({ message: 'Fixture name parameter is reserved to the helper' });
  }
  const bar = validateConstructBar(input.parameters?.construct?.bar, input.fixtureName);
  if (bar.state === 'invalid') throw new InvalidFixture({ message: bar.warnings.join('; ') });
  const construct = { ...input.parameters?.construct, fixtureName: input.fixtureName };
  // Omission is inheritance, not an explicit undefined parameter.
  if (construct.bar === undefined) delete construct.bar;
  const freezeOptions = (options?: Readonly<Record<string, ClosedFixture>>) =>
    options === undefined ? undefined : Object.freeze({ ...options });
  const alternatives = Object.freeze(
    Object.fromEntries(
      Object.entries(input.alternatives ?? {}).map(([key, choice]) => [
        key,
        Object.freeze({ ...choice, latency: freezeOptions(choice.latency), failures: freezeOptions(choice.failures) }),
      ]),
    ),
  );
  const annotation = Object.freeze({
    ...input,
    atoms: Object.freeze([...(input.atoms ?? [])]),
    alternatives,
    latency: freezeOptions(input.latency),
    failures: freezeOptions(input.failures),
    controls: validateControls(input.controls),
  });
  return {
    parameters: { ...input.parameters, construct },
    // Fresh symbol per loader occurrence: even reused annotations contribute
    // independently through the native preview/meta/story/extend merge order.
    loaders: [() => ({ [Symbol(description)]: new Contribution(annotation, isScene) }), ...(input.loaders ?? [])],
  };
}

export function fixtureAnnotation<P extends AuthorParameters>(input: FixtureAnnotation<P>) {
  return annotate(input, false);
}
export function scene<P extends AuthorParameters>(input: FixtureAnnotation<P>) {
  return { ...annotate(input, true), tags: ['scene'] };
}
export function hasSceneContribution(loaded: object) {
  return Object.getOwnPropertySymbols(loaded).some((key) => {
    const value: unknown = Reflect.get(loaded, key);
    return key.description === description && value instanceof Contribution && value.scene;
  });
}

export interface FixtureSlot {
  readonly id: string;
  readonly defaultName: string;
  readonly choices: ReadonlyMap<string, FixtureDefinition>;
  readonly atoms: readonly AtomSeed[];
}
function contributions(loaded: object) {
  return Object.getOwnPropertySymbols(loaded)
    .filter((key) => key.description === description)
    .map((key) => {
      const value: unknown = Reflect.get(loaded, key);
      if (!(value instanceof Contribution)) throw new InvalidFixture({ message: 'Invalid Fixture loader payload' });
      return value.annotation;
    });
}
export function collectControls(loaded: object) {
  return mergeControls(contributions(loaded).map((a) => a.controls));
}
export function collectFixtures(loaded: object): readonly FixtureSlot[] {
  return contributions(loaded).map((a, occurrence) => {
    const choices = new Map<string, FixtureDefinition>();
    choices.set(a.fixtureName, { layer: a.fixtures, latency: a.latency, failures: a.failures });
    for (const [key, choice] of Object.entries(a.alternatives ?? {})) {
      name(key);
      if (choices.has(key)) throw new InvalidFixture({ message: `Duplicate Fixture alternative: ${key}` });
      choices.set(key, choice);
    }
    for (const choice of choices.values()) {
      for (const key of [...Object.keys(choice.latency ?? {}), ...Object.keys(choice.failures ?? {})]) name(key);
    }
    // The occurrence is stable in CSF's composed level/loader order.
    return { id: `slot-${occurrence}`, defaultName: a.fixtureName, choices, atoms: a.atoms ?? [] };
  });
}

export type VariantChoice = Readonly<{ kind: 'latency' | 'failure'; name: string }>;
export interface SlotSelection {
  readonly slot: string;
  readonly fixture: string;
  readonly variant?: VariantChoice;
}
export type SelectionCommand =
  | { type: 'setFixture'; slot: string; name: string }
  | { type: 'setLatency' | 'injectFailure'; slot: string; name: string | null };

function invalid(message: string): never {
  throw new InvalidFixture({ message });
}
function choiceFor(slot: FixtureSlot, selection: SlotSelection) {
  return slot.choices.get(selection.fixture) ?? invalid(`Unknown Fixture ${selection.fixture} in ${slot.id}`);
}
export function initialSelection(slots: readonly FixtureSlot[], fixtureName?: string): SlotSelection[] {
  const defaults = slots.map((s) => ({ slot: s.id, fixture: s.defaultName }));
  if (fixtureName === undefined) return defaults;
  const matching = slots.filter((s) => s.choices.has(fixtureName));
  if (matching.length !== 1) return invalid(`Unknown or ambiguous Frame Fixture: ${fixtureName}`);
  return defaults.map((s) => (s.slot === matching[0]!.id ? { ...s, fixture: fixtureName } : s));
}

export function overrideSelection(
  declared: readonly SlotSelection[],
  overrides?: readonly SlotSelection[],
): readonly SlotSelection[] {
  if (!overrides) return declared;
  const patches = new Map(overrides.map((s) => [s.slot, s]));
  if (patches.size !== overrides.length || [...patches.keys()].some((slot) => !declared.some((s) => s.slot === slot)))
    return invalid('Unknown or duplicate group Fixture slot');
  return declared.map((s) => patches.get(s.slot) ?? s);
}

export function resolveSelection(slots: readonly FixtureSlot[], selected: readonly SlotSelection[]) {
  if (selected.length !== slots.length || new Set(selected.map((s) => s.slot)).size !== slots.length)
    return invalid('Incomplete or duplicate Fixture selection');
  const layers = slots.map((slot) => {
    const selection = selected.find((s) => s.slot === slot.id) ?? invalid(`Missing selection: ${slot.id}`);
    const choice = choiceFor(slot, selection);
    if (!selection.variant) return choice.layer;
    const variants = selection.variant.kind === 'latency' ? choice.latency : choice.failures;
    return (
      (variants && Object.hasOwn(variants, selection.variant.name) && variants[selection.variant.name]) ||
      invalid(`Unknown ${selection.variant.kind} alternative: ${selection.variant.name}`)
    );
  });
  const names = slots.map((slot) => selected.find((s) => s.slot === slot.id)!.fixture);
  return { layer: composeFixtures(layers, names), atoms: slots.flatMap((slot) => slot.atoms), selection: selected };
}

// Resolve and validate the *replacement* before the current Frame is retired.
export function selectFixture(
  slots: readonly FixtureSlot[],
  current: readonly SlotSelection[],
  command: SelectionCommand,
) {
  const slot = slots.find((s) => s.id === command.slot) ?? invalid(`Unknown Fixture slot: ${command.slot}`);
  const next = current.map((s): SlotSelection => {
    if (s.slot !== slot.id) return s;
    if (command.type === 'setFixture') return { slot: s.slot, fixture: command.name };
    return {
      slot: s.slot,
      fixture: s.fixture,
      ...(command.name === null
        ? {}
        : { variant: { kind: command.type === 'setLatency' ? 'latency' : 'failure', name: command.name } }),
    };
  });
  return resolveSelection(slots, next);
}

export function fixtureDescriptors(slots: readonly FixtureSlot[]) {
  return slots.map((slot) => ({
    slot: slot.id,
    choices: [...slot.choices].map(([name, choice]) => ({
      name,
      latency: Object.keys(choice.latency ?? {}),
      failures: Object.keys(choice.failures ?? {}),
    })),
  }));
}
