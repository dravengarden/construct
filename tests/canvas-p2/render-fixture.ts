import { Database } from 'bun:sqlite';
import path from 'node:path';
import type { RuntimeReceipt } from '../../packages/construct-core/src/canvas-bridge';
import { renderRequestSchema } from '../../packages/construct-core/src/preview-contract';
import type { devHarness } from './dev-harness';
export async function storedRender(f: Awaited<ReturnType<typeof devHarness>>, id: string, input: unknown) {
  const parsed = renderRequestSchema.safeParse(input);
  if (!parsed.success) return { status: 'unavailable' as const };
  const deadline = performance.now() + 90000;
  for (;;) {
    const result = f.renders.batch(id, [parsed.data])?.[0];
    if (!result) return { status: 'unavailable' as const };
    if (result.status === 'pending') {
      if (performance.now() > deadline) throw Error('Render timeout');
      await Bun.sleep(30);
      continue;
    }
    if (result.status !== 'current')
      return { ...result, status: result.status as Exclude<typeof result.status, 'current'> };
    const db = new Database(path.join(f.scratch, 'previews.sqlite'), { readonly: true });
    try {
      const row = db.query<{ receipt: string }, [string]>('SELECT receipt FROM renders WHERE key=?').get(result.key)!;
      const data = f.renders.image(result.tiers.at(-1)!.sha256)!.data;
      return {
        ...result,
        status: 'current' as const,
        receipt: JSON.parse(row.receipt) as RuntimeReceipt,
        image: { base64: Buffer.from(data).toString('base64') },
      };
    } finally {
      db.close();
    }
  }
}
