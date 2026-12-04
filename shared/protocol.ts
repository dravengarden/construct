/**
 * Storybook Canvas bridge protocol (`protocol: 1`).
 *
 * Host ↔ story traffic runs on a per-load `MessageChannel`. Every message is
 * schema-checked on receipt: known type, serialized size ≤ 64 KiB, bounded
 * strings. Unknown or malformed messages are dropped.
 *
 * The Storybook Canvas repository keeps a byte-identical copy of this file
 * (`shared/protocol.ts`); both sides pin it with a digest test.
 */

export const BRIDGE_PROTOCOL = 1;
export const MAX_MESSAGE_BYTES = 64 * 1024;
export const MAX_STRING = 4096;
export const MAX_KEYS = 128;

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface ReviewParams {
  question?: string;
  summary?: string;
  devices?: string[];
}

export interface ArgTypeLite {
  name: string;
  control: 'select' | 'radio' | 'boolean' | 'number' | 'range' | 'text' | 'color' | 'object' | null;
  options?: Array<string | number | boolean>;
  min?: number;
  max?: number;
  step?: number;
  description?: string;
}

export interface RuntimeSettingSchema {
  key: string;
  label: string;
  type: 'select' | 'boolean' | 'number' | 'text';
  options?: Array<string | number | boolean>;
  min?: number;
  max?: number;
  step?: number;
  group?: string;
}

export interface RuntimeActionSchema {
  key: string;
  label: string;
  group?: string;
}

export interface RuntimeSchema {
  settings: RuntimeSettingSchema[];
  actions: RuntimeActionSchema[];
}

export interface PickRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export type StoryToHost =
  | {
      type: 'ready';
      buildId: string | null;
      storyId: string;
      protocol: number;
      leader: string;
      /** Optional capabilities (absent on older addons), e.g. `touch`. */
      features?: string[];
    }
  | {
      type: 'story';
      review: ReviewParams | null;
      argTypes: Record<string, ArgTypeLite>;
      appliedArgs: Record<string, Json>;
    }
  | { type: 'runtime'; schema: RuntimeSchema | null; appliedSettings: Record<string, Json> }
  | { type: 'focus'; editable: boolean }
  | { type: 'scheme'; scheme: 'light' | 'dark' }
  | { type: 'keyboard-applied'; overlap: number }
  | { type: 'error'; kind: string; message: string }
  | {
      type: 'pick-result';
      pickId: string;
      selector: string;
      component: string | null;
      text: string;
      rect: PickRect;
    }
  | { type: 'leader' }
  | { type: 'haptic'; ms: number };

export type HostToStory =
  | { type: 'args'; patch: Record<string, Json> }
  | { type: 'runtime-settings'; patch: Record<string, Json> }
  | { type: 'runtime-action'; action: string }
  | { type: 'keyboard'; height: number; accessory: number; animating: boolean }
  | { type: 'pick-start'; pickId: string }
  | { type: 'pick-cancel' }
  | { type: 'flash'; selector: string }
  | { type: 'touch'; enabled: boolean; show: boolean };

export interface InitMessage {
  type: 'sbr-init';
  protocol: number;
  nonce: string;
}

// ---------------------------------------------------------------------------
// Validation helpers

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown, max = MAX_STRING): v is string {
  return typeof v === 'string' && v.length <= max;
}

function num(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function optStr(v: unknown, max = MAX_STRING): boolean {
  return v === undefined || str(v, max);
}

function optNum(v: unknown): boolean {
  return v === undefined || num(v);
}

function isScalar(v: unknown): v is string | number | boolean {
  return typeof v === 'boolean' || num(v) || str(v);
}

/** Bounded JSON value: depth ≤ 8, strings ≤ MAX_STRING, ≤ MAX_KEYS keys per level. */
export function isJson(v: unknown, depth = 0): v is Json {
  if (depth > 8) return false;
  if (v === null || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v === 'string') return v.length <= MAX_STRING;
  if (Array.isArray(v)) return v.length <= MAX_KEYS && v.every((x) => isJson(x, depth + 1));
  if (isRecord(v)) {
    const keys = Object.keys(v);
    return keys.length <= MAX_KEYS && keys.every((k) => k.length <= 256 && isJson(v[k], depth + 1));
  }
  return false;
}

function jsonRecord(v: unknown): v is Record<string, Json> {
  return isRecord(v) && isJson(v);
}

function scalarList(v: unknown): boolean {
  return v === undefined || (Array.isArray(v) && v.length <= MAX_KEYS && v.every(isScalar));
}

const CONTROLS = new Set(['select', 'radio', 'boolean', 'number', 'range', 'text', 'color', 'object']);

function isArgType(v: unknown): v is ArgTypeLite {
  return (
    isRecord(v) &&
    str(v.name, 256) &&
    (v.control === null || (typeof v.control === 'string' && CONTROLS.has(v.control))) &&
    scalarList(v.options) &&
    optNum(v.min) &&
    optNum(v.max) &&
    optNum(v.step) &&
    optStr(v.description)
  );
}

function isReviewParams(v: unknown): v is ReviewParams {
  return (
    isRecord(v) &&
    optStr(v.question) &&
    optStr(v.summary) &&
    (v.devices === undefined ||
      (Array.isArray(v.devices) && v.devices.length <= 16 && v.devices.every((d) => str(d, 64))))
  );
}

const SETTING_TYPES = new Set(['select', 'boolean', 'number', 'text']);

function isRuntimeSchema(v: unknown): v is RuntimeSchema {
  if (!isRecord(v) || !Array.isArray(v.settings) || !Array.isArray(v.actions)) return false;
  if (v.settings.length > MAX_KEYS || v.actions.length > MAX_KEYS) return false;
  return (
    v.settings.every(
      (s) =>
        isRecord(s) &&
        str(s.key, 128) &&
        str(s.label, 256) &&
        typeof s.type === 'string' &&
        SETTING_TYPES.has(s.type) &&
        scalarList(s.options) &&
        optNum(s.min) &&
        optNum(s.max) &&
        optNum(s.step) &&
        optStr(s.group, 128),
    ) &&
    v.actions.every((a) => isRecord(a) && str(a.key, 128) && str(a.label, 256) && optStr(a.group, 128))
  );
}

function isRect(v: unknown): v is PickRect {
  return isRecord(v) && num(v.top) && num(v.left) && num(v.width) && num(v.height);
}

function withinSize(data: unknown): boolean {
  try {
    const s = JSON.stringify(data);
    return typeof s === 'string' && s.length <= MAX_MESSAGE_BYTES;
  } catch {
    return false;
  }
}

/** Validate a story → Host message. Returns null when it must be dropped. */
export function parseStoryMessage(data: unknown): StoryToHost | null {
  if (!isRecord(data) || typeof data.type !== 'string' || !withinSize(data)) return null;
  const d = data;
  switch (d.type) {
    case 'ready':
      return (d.buildId === null || str(d.buildId, 128)) &&
        str(d.storyId, 512) &&
        num(d.protocol) &&
        str(d.leader, 64) &&
        (d.features === undefined ||
          (Array.isArray(d.features) && d.features.length <= 32 && d.features.every((f) => str(f, 64))))
        ? (d as StoryToHost)
        : null;
    case 'story':
      return (d.review === null || isReviewParams(d.review)) &&
        isRecord(d.argTypes) &&
        Object.keys(d.argTypes).length <= MAX_KEYS &&
        Object.values(d.argTypes).every(isArgType) &&
        jsonRecord(d.appliedArgs)
        ? (d as StoryToHost)
        : null;
    case 'runtime':
      return (d.schema === null || isRuntimeSchema(d.schema)) && jsonRecord(d.appliedSettings)
        ? (d as StoryToHost)
        : null;
    case 'focus':
      return typeof d.editable === 'boolean' ? (d as StoryToHost) : null;
    case 'scheme':
      return d.scheme === 'light' || d.scheme === 'dark' ? (d as StoryToHost) : null;
    case 'keyboard-applied':
      return num(d.overlap) && d.overlap >= 0 ? (d as StoryToHost) : null;
    case 'error':
      return str(d.kind, 64) && str(d.message) ? (d as StoryToHost) : null;
    case 'pick-result':
      return str(d.pickId, 64) &&
        str(d.selector, 1024) &&
        (d.component === null || str(d.component, 512)) &&
        str(d.text, 512) &&
        isRect(d.rect)
        ? (d as StoryToHost)
        : null;
    case 'leader':
      return d as StoryToHost;
    case 'haptic':
      return num(d.ms) && d.ms >= 0 && d.ms <= 5000 ? (d as StoryToHost) : null;
    default:
      return null;
  }
}

/** Validate a Host → story message. Returns null when it must be dropped. */
export function parseHostMessage(data: unknown): HostToStory | null {
  if (!isRecord(data) || typeof data.type !== 'string' || !withinSize(data)) return null;
  const d = data;
  switch (d.type) {
    case 'args':
    case 'runtime-settings':
      return jsonRecord(d.patch) ? (d as HostToStory) : null;
    case 'runtime-action':
      return str(d.action, 128) ? (d as HostToStory) : null;
    case 'keyboard':
      return num(d.height) &&
        d.height >= 0 &&
        d.height <= 2000 &&
        num(d.accessory) &&
        d.accessory >= 0 &&
        d.accessory <= 200 &&
        typeof d.animating === 'boolean'
        ? (d as HostToStory)
        : null;
    case 'pick-start':
      return str(d.pickId, 64) ? (d as HostToStory) : null;
    case 'pick-cancel':
      return d as HostToStory;
    case 'flash':
      return str(d.selector, 1024) ? (d as HostToStory) : null;
    case 'touch':
      return typeof d.enabled === 'boolean' && typeof d.show === 'boolean' ? (d as HostToStory) : null;
    default:
      return null;
  }
}

export function isInitMessage(data: unknown): data is InitMessage {
  return (
    isRecord(data) &&
    data.type === 'sbr-init' &&
    data.protocol === BRIDGE_PROTOCOL &&
    str(data.nonce, 128)
  );
}

/** Parse a leader chord such as `Control+Backquote` (modifiers + KeyboardEvent.code). */
export interface LeaderChord {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  code: string;
}

export function parseLeader(raw: string): LeaderChord | null {
  const parts = raw.split('+').map((p) => p.trim());
  const code = parts.pop();
  if (!code || !/^[A-Za-z0-9]{1,32}$/.test(code)) return null;
  const chord: LeaderChord = { ctrl: false, alt: false, shift: false, meta: false, code };
  for (const p of parts) {
    if (p === 'Control' || p === 'Ctrl') chord.ctrl = true;
    else if (p === 'Alt' || p === 'Option') chord.alt = true;
    else if (p === 'Shift') chord.shift = true;
    else if (p === 'Meta' || p === 'Cmd') chord.meta = true;
    else return null;
  }
  return chord;
}

export function matchesLeader(
  chord: LeaderChord,
  e: { ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean; code: string },
): boolean {
  return (
    e.code === chord.code &&
    e.ctrlKey === chord.ctrl &&
    e.altKey === chord.alt &&
    e.shiftKey === chord.shift &&
    e.metaKey === chord.meta
  );
}
