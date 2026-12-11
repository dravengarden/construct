import { type ArgTarget, acceptsArg, argTargetSchema, scalarSchema } from './canvas-bridge';
import { type JsonRecord, wireName } from './wire';

export { acceptsArg } from './canvas-bridge';

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
export function argTargets(types: Record<string, unknown>, args: JsonRecord): Record<string, ArgTarget> {
  const output: Record<string, ArgTarget> = {};
  for (const key of [...new Set([...Object.keys(types), ...Object.keys(args)])].slice(0, 128)) {
    if (!wireName.safeParse(key).success || !Object.hasOwn(args, key)) continue;
    const arg = object(types[key]),
      raw = arg.control,
      value = args[key];
    const controlConfig = object(raw);
    let control =
      raw === false || raw === null || controlConfig.disable === true
        ? null
        : typeof raw === 'string'
          ? raw
          : (controlConfig.type ??
            (Array.isArray(arg.options)
              ? 'select'
              : typeof value === 'string'
                ? 'text'
                : typeof value === 'number'
                  ? 'number'
                  : typeof value === 'boolean'
                    ? 'boolean'
                    : typeof value === 'object'
                      ? 'object'
                      : null));
    if (!['select', 'radio', 'boolean', 'number', 'range', 'text', 'color', 'object'].includes(String(control)))
      control = null;
    const info = {
      name: (typeof arg.name === 'string' && arg.name ? arg.name : key).slice(0, 256),
      ...(typeof arg.description === 'string' ? { description: arg.description.slice(0, 4096) } : {}),
    };
    const descriptor = argTargetSchema.safeParse({
      ...info,
      control,
      ...((control === 'select' || control === 'radio') &&
      Array.isArray(arg.options) &&
      arg.options.every((o) => scalarSchema.safeParse(o).success)
        ? { options: arg.options }
        : {}),
      ...(control === 'range' || control === 'number'
        ? Object.fromEntries(
            ['min', 'max', 'step'].filter((k) => controlConfig[k] !== undefined).map((k) => [k, controlConfig[k]]),
          )
        : {}),
    });
    const target =
      descriptor.success && acceptsArg(descriptor.data, value) ? descriptor.data : { ...info, control: null };
    Object.defineProperty(output, key, { value: target, enumerable: true, configurable: true, writable: true });
  }
  return output;
}
