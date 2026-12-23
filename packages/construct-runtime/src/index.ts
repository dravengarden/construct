// The production boundary: everything an adopter's shipped modules import.
// @construct/core re-exports these bindings, so FrameWork, MissingService and
// the persistent-atom registry have one instance in every consumer. Keep zod,
// Storybook, the capture environment and source tooling out of this package.
export * from './app';
export * from './failure';
export * from './work';
