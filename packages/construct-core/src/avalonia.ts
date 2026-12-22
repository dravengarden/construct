// Closed schemas and pure projections for single-declaration C# Avalonia
// WebAssembly Canvases (*.canvas.cs). Shared across CLI, service, and Host.
import { z } from 'zod';
import { type DeviceId, deviceFor, isDeviceId } from '../../device-catalogue/src/index';
import type { CanvasMountAssignment } from './assignment';
import { canonicalJson, digestSchema, relativePathSchema } from './identity';
import { MAX_CANVASES, MAX_ENTRIES } from './layout-contract';

export const AVALONIA_VERIFIER_DEADLINE_MS = 25_000;
export const AVALONIA_PREVIEW_MAX_EDGE = 1920;
export const AVALONIA_PREVIEW_BYTES = 1024 * 1024;
export const AVALONIA_PREVIEW_POLICY_VERSION = 2;

export const avaloniaSceneIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
export type AvaloniaSceneId = z.infer<typeof avaloniaSceneIdSchema>;

export const avaloniaCanvasPathSchema = relativePathSchema.refine((p) => p.endsWith('.canvas.cs'));
export const avaloniaProjectPathSchema = relativePathSchema.refine((p) => p.endsWith('.csproj'));

export const avaloniaSceneReferenceSchema = z.strictObject({
  module: avaloniaCanvasPathSchema,
  exported: avaloniaSceneIdSchema,
});
export type AvaloniaSceneReference = z.infer<typeof avaloniaSceneReferenceSchema>;

export function isDesktopDeviceId(value: unknown): value is DeviceId {
  return isDeviceId(value) && deviceFor(value).kind === 'desktop';
}
export const desktopDeviceIdSchema = z.custom<DeviceId>(isDesktopDeviceId);

export const avaloniaThemeModeSchema = z.enum(['inherit', 'light', 'dark', 'light-and-dark']);
export type AvaloniaThemeMode = z.infer<typeof avaloniaThemeModeSchema>;

export const avaloniaSceneManifestEntrySchema = z.strictObject({
  id: avaloniaSceneIdSchema,
  section: z.string().min(1).max(256),
  title: z.string().min(1).max(256),
  device: desktopDeviceIdSchema,
  theme: avaloniaThemeModeSchema,
  line: z.number().int().positive(),
  column: z.number().int().positive(),
});
export type AvaloniaSceneManifestEntry = z.infer<typeof avaloniaSceneManifestEntrySchema>;

export interface ExpandedAvaloniaFrame {
  readonly sceneId: AvaloniaSceneId;
  readonly section: string;
  readonly title: string;
  readonly device: DeviceId;
  readonly theme: 'light' | 'dark' | null;
}

export function expandAvaloniaFrames(scenes: readonly AvaloniaSceneManifestEntry[]): {
  sections: string[];
  frames: ExpandedAvaloniaFrame[];
} {
  const sections: string[] = [];
  const seenSections = new Set<string>();
  const frames: ExpandedAvaloniaFrame[] = [];
  for (const scene of scenes) {
    if (!seenSections.has(scene.section)) {
      seenSections.add(scene.section);
      sections.push(scene.section);
    }
    if (scene.theme === 'light-and-dark') {
      frames.push(
        {
          sceneId: scene.id,
          section: scene.section,
          title: `${scene.title} · Light`,
          device: scene.device,
          theme: 'light',
        },
        {
          sceneId: scene.id,
          section: scene.section,
          title: `${scene.title} · Dark`,
          device: scene.device,
          theme: 'dark',
        },
      );
    } else {
      frames.push({
        sceneId: scene.id,
        section: scene.section,
        title: scene.title,
        device: scene.device,
        theme: scene.theme === 'inherit' ? null : scene.theme,
      });
    }
  }
  return { sections, frames };
}

export const avaloniaCanvasManifestSchema = z
  .strictObject({
    version: z.literal(1),
    project: avaloniaProjectPathSchema,
    canvasPath: avaloniaCanvasPathSchema,
    sourceSha256: digestSchema,
    title: z.string().min(1).max(256),
    defaultDevice: desktopDeviceIdSchema,
    scenes: z.array(avaloniaSceneManifestEntrySchema).max(MAX_ENTRIES),
  })
  .superRefine((data, ctx) => {
    const ids = new Set<string>();
    for (const scene of data.scenes) {
      if (ids.has(scene.id)) ctx.addIssue({ code: 'custom', message: `Duplicate Avalonia scene id: ${scene.id}` });
      ids.add(scene.id);
    }
    const { frames } = expandAvaloniaFrames(data.scenes);
    if (frames.length > MAX_ENTRIES)
      ctx.addIssue({ code: 'custom', message: `Expanded Avalonia frames exceed ${MAX_ENTRIES}` });
    const frameKeys = new Set<string>();
    for (const frame of frames) {
      const key = canonicalJson([frame.section, frame.title]);
      if (frameKeys.has(key))
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate expanded Avalonia frame: ${frame.section} / ${frame.title}`,
        });
      frameKeys.add(key);
    }
  });
export type AvaloniaCanvasManifest = z.infer<typeof avaloniaCanvasManifestSchema>;

export const avaloniaProjectManifestSchema = z
  .strictObject({
    version: z.literal(1),
    project: avaloniaProjectPathSchema,
    canvases: z.array(avaloniaCanvasManifestSchema).max(MAX_CANVASES),
  })
  .superRefine((data, ctx) => {
    const paths = new Set<string>();
    for (const canvas of data.canvases) {
      if (canvas.project !== data.project)
        ctx.addIssue({ code: 'custom', message: `Canvas project mismatch: ${canvas.canvasPath}` });
      if (paths.has(canvas.canvasPath))
        ctx.addIssue({ code: 'custom', message: `Duplicate Avalonia canvas path: ${canvas.canvasPath}` });
      paths.add(canvas.canvasPath);
    }
  });
export type AvaloniaProjectManifest = z.infer<typeof avaloniaProjectManifestSchema>;

export function isAvaloniaBootValid(boot: { device: DeviceId; orientation: string; shell: string }): boolean {
  return isDesktopDeviceId(boot.device) && boot.orientation === 'portrait' && boot.shell === 'browser';
}

export function isAvaloniaAssignmentValid(assignment: CanvasMountAssignment): boolean {
  if (assignment.playMode !== 'auto') return false;
  if (assignment.fixture !== undefined) return false;
  if (assignment.selection !== undefined) return false;
  if (assignment.selectionOverrides !== undefined) return false;
  if (assignment.args !== undefined && Object.keys(assignment.args).length > 0) return false;
  if (assignment.globals !== undefined && Object.keys(assignment.globals).length > 0) return false;
  return true;
}

export const avaloniaAssetEntrySchema = z.strictObject({
  path: relativePathSchema,
  sha256: digestSchema,
  size: z.number().int().nonnegative(),
  contentType: z.string().min(1).max(128),
  delivery: z.enum(['generation', 'blob']),
  integrity: z.string().min(1).max(256).optional(),
});
export type AvaloniaAssetEntry = z.infer<typeof avaloniaAssetEntrySchema>;

export const avaloniaGenerationAssetsSchema = z.strictObject({
  version: z.literal(1),
  projectId: z.string().min(1).max(128),
  generation: z.number().int().positive(),
  assets: z.array(avaloniaAssetEntrySchema).max(4096),
});
export type AvaloniaGenerationAssets = z.infer<typeof avaloniaGenerationAssetsSchema>;
