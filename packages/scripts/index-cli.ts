// Compiled offline P1 harness. Production path resolution/registration belongs to P2.
import { readFileSync } from 'node:fs';
import { indexCanvas, indexPreviewAnnotations, indexStoryAnnotations, indexVariant } from '@construct/core/indexer';

try {
  const args = process.argv.slice(2);
  if (args.length === 1) {
    const path = args[0]!;
    console.log(JSON.stringify(indexCanvas(path, readFileSync(path, 'utf8')), null, 2));
  } else if (args.length === 2 && args[0] === '--variant') {
    const path = args[1]!;
    console.log(JSON.stringify(indexVariant(path, readFileSync(path, 'utf8')), null, 2));
  } else if (args.length === 3 && args[0] === '--bars') {
    const preview = args[1]!,
      stories = args[2]!;
    console.log(
      JSON.stringify(
        indexStoryAnnotations(
          stories,
          readFileSync(stories, 'utf8'),
          indexPreviewAnnotations(preview, readFileSync(preview, 'utf8')),
        ),
        null,
        2,
      ),
    );
  } else
    throw new Error('Usage: index-canvas <canvas.ts> | --variant <variant.tsx> | --bars <preview.ts> <stories.ts>');
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
