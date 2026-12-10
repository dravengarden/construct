// Value-level DSL for the renderer. The separate indexer reads syntax, not these functions.
export interface FrameOptions {
  readonly device: 'phone' | 'tablet' | 'desktop';
  readonly fixture?: string;
}

export function frame(title: string, story: object, options: FrameOptions) {
  return { kind: 'frame' as const, title, story, options };
}

export function variants(story: object, glob: string) {
  return { kind: 'variants' as const, story, glob };
}

export function section(title: string, children: readonly (ReturnType<typeof frame> | ReturnType<typeof variants>)[]) {
  return { title, children };
}

export function canvas(document: { title: string; sections: readonly ReturnType<typeof section>[] }) {
  return document;
}
