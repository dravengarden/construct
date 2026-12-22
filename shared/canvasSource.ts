// Static projection shared by the owner-side resolver and the service's
// supplied-text validator. No imports, builds or filesystem access here.
import { posix as path } from 'node:path';
import {
  type AvaloniaSceneReference,
  avaloniaCanvasManifestSchema,
  expandAvaloniaFrames,
} from '../packages/construct-core/src/avalonia';
import { canonicalJson, type StoryReference } from '../packages/construct-core/src/identity';
import {
  type EffectiveAnnotation,
  indexCanvas,
  indexPreviewAnnotations,
  indexStoryAnnotations,
  indexStoryPreviewModule,
  indexVariant,
  SourceSyntaxError,
} from '../packages/construct-core/src/indexer';
import {
  INDEX_BYTES,
  type LayoutKey,
  type LayoutRead,
  MAX_ENTRIES,
  MAX_VARIANTS,
  utf8Bytes,
} from '../packages/construct-core/src/layout-contract';
import {
  type AvaloniaCanvasSource,
  type AvaloniaIndexedMember,
  type CanvasSource,
  type SourceText,
  sourceTextSchema,
  type WebCanvasSource,
  type WebIndexedMember,
} from '../packages/construct-core/src/registry-contract';
import type { VariantOptionsData } from '../packages/construct-core/src/variant';
import type { MountAssignment } from '../packages/construct-core/src/wire';
import type { DeviceId } from '../packages/device-catalogue/src/index';
import {
  CanvasInputError,
  canvasId,
  entryId,
  hashBytes,
  hashData,
  opaqueId,
  relativeRef,
  safePath,
  type WorktreeIdentity,
} from './canvasPaths';

export interface StaticSourceProvider {
  read(relative: string): SourceText | undefined;
  variants(directory: string): string[];
  // Only the owner-side resolver checks actual override destination files.
  // The service uses the same literal/path grammar on supplied text.
  checkModule?(relative: string): void;
}
export function diagnostic(error: unknown, fallback: string) {
  const relative = error instanceof CanvasInputError || error instanceof SourceSyntaxError ? error.path : fallback;
  return {
    path: (() => {
      try {
        return safePath(relative);
      } catch {
        return fallback;
      }
    })(),
    message: (error instanceof Error ? error.message : String(error)).slice(0, 4096),
    ...(error instanceof SourceSyntaxError ? { line: error.at.line, column: error.at.column } : {}),
  };
}
function required(provider: StaticSourceProvider, relative: string) {
  const value = provider.read(safePath(relative));
  if (!value) throw new CanvasInputError('Missing', relative, 'Referenced source is missing');
  if (!sourceTextSchema.safeParse(value).success || value.path !== relative || hashBytes(value.text) !== value.sha256)
    throw new CanvasInputError('SourceMismatch', relative, 'Source path/hash/size does not match its text');
  return value;
}
function resolveModule(provider: StaticSourceProvider, from: string, specifier: string, kind: 'stories' | 'preview') {
  const relative = relativeRef(from, specifier);
  const suffix = kind === 'stories' ? /\.stories\.[cm]?[jt]sx?$/ : /(?:^|\/)preview\.[cm]?[jt]sx?$/;
  if (relative.split('/').includes('drafts'))
    throw new CanvasInputError('DraftSource', relative, 'Base Story and preview must be outside drafts');
  if (suffix.test(relative)) return required(provider, relative);
  const extensionless =
    kind === 'stories' ? relative.endsWith('.stories') : relative.endsWith('/preview') || relative === 'preview';
  if (!extensionless) throw new CanvasInputError('InvalidSuffix', relative, `Expected literal ${kind} source`);
  const matches = [`${relative}.ts`, `${relative}.tsx`].filter((p) => provider.read(p) !== undefined);
  if (matches.length !== 1)
    throw new CanvasInputError(
      matches.length ? 'AmbiguousReference' : 'Missing',
      relative,
      'Extensionless reference requires exactly one .ts/.tsx source',
    );
  return required(provider, matches[0]!);
}
export function variantMaps(descriptor: string, options: VariantOptionsData) {
  const companion = descriptor.slice(0, -'.variant.tsx'.length);
  const replacements = (options.modules ?? []).map(({ from, to }) => {
    const original = relativeRef(descriptor, from),
      replacement = relativeRef(descriptor, to);
    if (
      !/\.[cm]?tsx?$/.test(original) ||
      !/\.[cm]?tsx?$/.test(replacement) ||
      original.split('/').includes('drafts') ||
      !replacement.startsWith(`${companion}/`)
    )
      throw new CanvasInputError(
        'InvalidOverride',
        descriptor,
        'Map existing source modules outside drafts to compatible TS/TSX files in this Variant companion tree',
      );
    return { from: original, to: replacement };
  });
  if (
    new Set(replacements.map((m) => m.from)).size !== replacements.length ||
    new Set(replacements.map((m) => m.to)).size !== replacements.length
  )
    throw new CanvasInputError('DuplicateOverride', descriptor, 'Duplicate canonical replacement mapping');
  return replacements;
}
const emptyLayout: LayoutRead = { state: 'missing', revision: 'missing', document: { version: 1, positions: [] } };
export function projectCanvas(
  tree: WorktreeIdentity,
  relative: string,
  incarnation: string,
  provider: StaticSourceProvider,
  layout: LayoutRead = emptyLayout,
): WebCanvasSource {
  const id = canvasId(tree, relative);
  const result: WebCanvasSource = {
    id,
    path: relative,
    title: path.basename(relative),
    source: null,
    semanticRevision: hashData([relative, 'missing']),
    layout,
    previews: [],
    stories: [],
    variants: [],
    sections: [],
    members: [],
    status: 'missing',
    diagnostics: [],
  };
  const seen = new Map<string, SourceText>();
  let sourceBytes = 0;
  const collect = (source: SourceText, into: SourceText[]) => {
    if (!seen.has(source.path)) {
      sourceBytes += utf8Bytes(source.text);
      if (sourceBytes > INDEX_BYTES)
        throw new CanvasInputError('OverLimit', relative, 'Canvas source projection exceeds 5 MiB');
      seen.set(source.path, source);
      into.push(source);
    }
    return source;
  };
  try {
    const source = required(provider, relative);
    result.source = source;
    sourceBytes = utf8Bytes(source.text);
    const indexed = indexCanvas(relative, source.text);
    result.title = indexed.title;
    if (
      indexed.sections.length > MAX_ENTRIES ||
      indexed.sections.reduce((n, s) => n + s.entries.length, 0) > MAX_ENTRIES
    )
      throw new CanvasInputError('OverLimit', relative, 'Canvas exceeds 512 semantic entries');
    const storyCache = new Map<
      string,
      { annotations: Record<string, EffectiveAnnotation>; story: SourceText; preview: SourceText }
    >();
    function storyFor(from: string, ref: { module: string; exported: string }) {
      const story = resolveModule(provider, from, ref.module, 'stories');
      let data = storyCache.get(story.path);
      if (!data) {
        const preview = resolveModule(provider, story.path, indexStoryPreviewModule(story.path, story.text), 'preview');
        collect(story, result.stories);
        collect(preview, result.previews);
        data = {
          story,
          preview,
          annotations: indexStoryAnnotations(
            story.path,
            story.text,
            indexPreviewAnnotations(preview.path, preview.text),
          ),
        };
        storyCache.set(story.path, data);
      }
      if (!Object.hasOwn(data.annotations, ref.exported))
        throw new CanvasInputError('MissingStory', story.path, `Named Story export ${ref.exported} is missing`);
      return {
        ref: { module: story.path, exported: ref.exported } satisfies StoryReference,
        story,
        preview: data.preview,
        annotation: data.annotations[ref.exported]!,
      };
    }
    type StoryData = ReturnType<typeof storyFor>;
    function member(
      key: WebIndexedMember['key'],
      title: string,
      story: StoryData,
      device: DeviceId,
      theme: 'light' | 'dark' | null,
      variant: string | null,
      options: VariantOptionsData,
      descriptor?: SourceText,
      problem?: ReturnType<typeof diagnostic>,
      flowRole?: 'nonterminal' | 'terminal',
    ): WebIndexedMember {
      const assignment: MountAssignment = {
        story: opaqueId('story', story.ref),
        playMode: 'auto',
        ...(options.args ? { args: options.args } : {}),
        ...(options.fixture === undefined ? {} : { fixture: options.fixture }),
        ...(options.selection ? { selection: options.selection } : {}),
      };
      const sourceRevision = hashData({
        story: story.ref,
        storyBytes: story.story.sha256,
        previewBytes: story.preview.sha256,
        assignment,
        device,
        theme,
        variant,
        descriptor: descriptor?.sha256 ?? null,
        annotation: story.annotation,
        problem: problem ?? null,
        ...(flowRole ? { flowRole } : {}),
      });
      return {
        id: entryId(id, key),
        key,
        title,
        story: story.ref,
        preview: story.preview.path,
        device,
        theme,
        variant,
        assignment,
        sourceRevision,
        graphId: opaqueId('graph', [
          incarnation,
          story.ref,
          variant,
          variant ? key.slice(0, -1) : null,
          variant && !problem ? variantMaps(variant, options).sort((a, b) => a.from.localeCompare(b.from)) : [],
        ]),
        graphRevision: 1,
        graphDigest: hashData([story.story.sha256, story.preview.sha256, descriptor?.sha256 ?? null]),
        status: problem ? 'invalid' : 'static-only',
        ...(story.annotation.bar === undefined ? {} : { bar: story.annotation.bar }),
        diagnostics: problem ? [problem] : [],
      };
    }
    const semanticSections: unknown[] = [];
    for (const section of indexed.sections) {
      result.sections.push({
        id: entryId(id, ['section', section.title]),
        title: section.title,
        ...(section.flow ? { flow: section.flow } : {}),
      });
      const semanticEntries: unknown[] = [];
      for (const entry of section.entries) {
        const story = storyFor(relative, entry.story);
        if (entry.kind === 'frame') {
          const key: WebIndexedMember['key'] = ['frame', section.title, entry.title];
          const flowIndex = section.flow?.indexOf(entry.title) ?? -1;
          const flowRole =
            flowIndex < 0
              ? undefined
              : flowIndex === section.flow!.length - 1
                ? ('terminal' as const)
                : ('nonterminal' as const);
          const m = member(
            key,
            entry.title,
            story,
            entry.device as DeviceId,
            (entry.theme as 'light' | 'dark' | undefined) ?? null,
            null,
            entry.fixture === undefined ? {} : { fixture: entry.fixture },
            undefined,
            undefined,
            flowRole,
          );
          result.members.push(m);
          semanticEntries.push({ key, story: story.ref, assignment: m.assignment, device: m.device, theme: m.theme });
        } else {
          const group = ['comparison', section.title, story.ref.module, story.ref.exported, entry.glob] as const;
          const base = member([...group, 'base'], 'Base', story, 'desktop-1512', null, null, {});
          result.members.push(base);
          const dir = relativeRef(relative, entry.glob.slice(0, -'/*.variant.tsx'.length));
          const variants = provider.variants(dir).sort();
          if (variants.length > MAX_VARIANTS)
            throw new CanvasInputError('OverLimit', dir, 'Variant group exceeds 128 descriptors');
          if (new Set(variants).size !== variants.length)
            throw new CanvasInputError('DuplicateVariant', dir, 'Duplicate descriptor');
          for (const file of variants) {
            safePath(file);
            if (path.dirname(file) !== dir || !/^[A-Za-z0-9_-]+\.variant\.tsx$/.test(path.basename(file)))
              throw new CanvasInputError('InvalidVariant', file, 'Expected direct literal Variant id');
            let descriptor: SourceText | undefined;
            let options: VariantOptionsData = {};
            let problem: ReturnType<typeof diagnostic> | undefined;
            try {
              descriptor = collect(required(provider, file), result.variants);
              const variant = indexVariant(file, descriptor.text);
              const baseRef = storyFor(file, variant.story).ref;
              if (canonicalJson(baseRef) !== canonicalJson(story.ref))
                throw new CanvasInputError('WrongBase', file, 'Descriptor must reference its group base Story');
              options = variant.options;
              const maps = variantMaps(file, options);
              for (const map of maps) {
                provider.checkModule?.(map.from);
                provider.checkModule?.(map.to);
              }
            } catch (error) {
              if (error instanceof CanvasInputError && error.code === 'OverLimit') throw error;
              options = {};
              problem = diagnostic(error, file);
            }
            result.members.push(
              member(
                [...group, file],
                path.basename(file, '.variant.tsx'),
                story,
                'desktop-1512',
                null,
                file,
                options,
                descriptor,
                problem,
              ),
            );
          }
          semanticEntries.push({ group, members: ['base', ...variants] });
        }
      }
      semanticSections.push({ title: section.title, flow: section.flow ?? null, entries: semanticEntries });
    }
    if (new Set(result.members.map((m) => canonicalJson(m.key))).size !== result.members.length)
      throw new CanvasInputError('AmbiguousMember', relative, 'Duplicate canonical semantic member key');
    result.semanticRevision = hashData({ title: indexed.title, sections: semanticSections });
    result.status = 'static-only';
  } catch (error) {
    result.status =
      error instanceof CanvasInputError && error.code === 'Missing' && result.source === null ? 'missing' : 'invalid';
    result.diagnostics = [diagnostic(error, relative)];
    result.sections = [];
    result.members = [];
    // Source hashes allow the service to distinguish this failure from
    // disappearance without treating a partial AST as a valid document.
    result.semanticRevision = hashData([relative, result.source?.sha256 ?? null, result.diagnostics]);
  }
  return result;
}
export function projectAvaloniaCanvas(
  tree: WorktreeIdentity,
  relative: string,
  project: string,
  incarnation: string,
  source: SourceText | null,
  avaloniaManifest: SourceText | null,
  layout: LayoutRead = emptyLayout,
): AvaloniaCanvasSource {
  safePath(relative);
  safePath(project);
  const id = canvasId(tree, relative);
  const result: AvaloniaCanvasSource = {
    renderer: 'avalonia-wasm',
    overviewMode: 'thumbnail',
    id,
    path: relative,
    project,
    title: path.basename(relative),
    source,
    avaloniaManifest,
    semanticRevision: hashData(['avalonia-wasm', relative, 'missing']),
    layout,
    previews: [],
    stories: [],
    variants: [],
    sections: [],
    members: [],
    status: 'missing',
    diagnostics: [],
  };
  try {
    if (!relative.endsWith('.canvas.cs')) throw new CanvasInputError('InvalidCanvas', relative, 'Expected *.canvas.cs');
    if (!project.endsWith('.csproj')) throw new CanvasInputError('InvalidProject', project, 'Expected *.csproj');
    if (!source) throw new CanvasInputError('Missing', relative, 'Avalonia Canvas source is missing');
    if (
      !sourceTextSchema.safeParse(source).success ||
      source.path !== relative ||
      hashBytes(source.text) !== source.sha256
    )
      throw new CanvasInputError('SourceMismatch', relative, 'Source path/hash/size does not match its text');
    if (!avaloniaManifest)
      throw new CanvasInputError('MissingManifest', relative, 'Avalonia Roslyn manifest is missing');
    if (
      !sourceTextSchema.safeParse(avaloniaManifest).success ||
      safePath(avaloniaManifest.path) !== avaloniaManifest.path ||
      avaloniaManifest.path === relative ||
      hashBytes(avaloniaManifest.text) !== avaloniaManifest.sha256
    )
      throw new CanvasInputError('ManifestMismatch', relative, 'Avalonia manifest path/hash/size does not match text');
    if (utf8Bytes(source.text) + utf8Bytes(avaloniaManifest.text) > INDEX_BYTES)
      throw new CanvasInputError('OverLimit', relative, 'Avalonia Canvas projection exceeds 5 MiB');
    const parsedManifest = avaloniaCanvasManifestSchema.safeParse(JSON.parse(avaloniaManifest.text));
    if (!parsedManifest.success)
      throw new CanvasInputError(
        'InvalidManifest',
        relative,
        parsedManifest.error.issues.map((issue) => issue.message).join('; ') || 'Invalid Avalonia manifest',
      );
    const manifest = parsedManifest.data;
    if (manifest.project !== project)
      throw new CanvasInputError('ProjectMismatch', relative, 'Avalonia manifest project differs from Canvas project');
    if (manifest.canvasPath !== relative)
      throw new CanvasInputError('CanvasMismatch', relative, 'Avalonia manifest canvasPath differs from Canvas path');
    if (manifest.sourceSha256 !== source.sha256)
      throw new CanvasInputError('SourceMismatch', relative, 'Avalonia manifest sourceSha256 does not match raw bytes');

    result.title = manifest.title;
    const expanded = expandAvaloniaFrames(manifest.scenes);
    if (expanded.sections.length > MAX_ENTRIES || expanded.frames.length > MAX_ENTRIES)
      throw new CanvasInputError('OverLimit', relative, 'Avalonia Canvas exceeds 512 semantic entries');
    for (const sectionTitle of expanded.sections) {
      result.sections.push({
        id: entryId(id, ['section', sectionTitle]),
        title: sectionTitle,
      });
    }
    const semanticEntries: unknown[] = [];
    for (const frame of expanded.frames) {
      const key: AvaloniaIndexedMember['key'] = ['frame', frame.section, frame.title];
      const story: AvaloniaSceneReference = { module: relative, exported: frame.sceneId };
      const assignment: MountAssignment = {
        story: opaqueId('story', story),
        playMode: 'auto',
      };
      const sourceRevision = hashData({
        renderer: 'avalonia-wasm',
        project,
        story,
        sourceBytes: source.sha256,
        manifestBytes: avaloniaManifest.sha256,
        assignment,
        device: frame.device,
        theme: frame.theme,
      });
      const member: AvaloniaIndexedMember = {
        renderer: 'avalonia-wasm',
        overviewMode: 'thumbnail',
        id: entryId(id, key),
        key,
        title: frame.title,
        story,
        project,
        device: frame.device,
        theme: frame.theme,
        variant: null,
        assignment,
        sourceRevision,
        graphId: opaqueId('graph', [incarnation, 'avalonia-wasm', project, story]),
        graphRevision: 1,
        graphDigest: hashData([source.sha256, avaloniaManifest.sha256]),
        status: 'static-only',
        diagnostics: [],
      };
      result.members.push(member);
      semanticEntries.push({ key, story, assignment, device: member.device, theme: member.theme });
    }
    if (new Set(result.members.map((m) => canonicalJson(m.key))).size !== result.members.length)
      throw new CanvasInputError('AmbiguousMember', relative, 'Duplicate canonical semantic member key');
    result.semanticRevision = hashData({
      renderer: 'avalonia-wasm',
      project,
      title: manifest.title,
      defaultDevice: manifest.defaultDevice,
      sections: expanded.sections,
      entries: semanticEntries,
    });
    result.status = 'static-only';
  } catch (error) {
    result.status =
      error instanceof CanvasInputError && error.code === 'Missing' && result.source === null ? 'missing' : 'invalid';
    result.diagnostics = [diagnostic(error, relative)];
    result.sections = [];
    result.members = [];
    result.semanticRevision = hashData([
      'avalonia-wasm',
      relative,
      result.source?.sha256 ?? null,
      result.avaloniaManifest?.sha256 ?? null,
      result.diagnostics,
    ]);
  }
  return result;
}
export function semanticKeys(canvas: CanvasSource): LayoutKey[] {
  return [...canvas.sections.map((s) => ['section', s.title] as LayoutKey), ...canvas.members.map((m) => m.key)];
}
