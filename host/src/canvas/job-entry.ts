// Internal one-use Host-origin parent. No adopter DOM reads, no public
// control/navigation API, and no renderer-origin exception.
import {
  CanvasConnection,
  CanvasConnectionError,
  sameIdentity,
} from '../../../packages/construct-core/src/canvas-client';
import { decodeFrameUrl } from '../../../packages/construct-core/src/frame-request';
import { canonicalJson, normalizeBoot } from '../../../packages/construct-core/src/identity';
import { type VerificationResult, verificationJobSchema } from '../../../packages/construct-core/src/verification-job';

declare global {
  interface Window {
    __constructJobResult?: VerificationResult;
    __constructJobFrozen?: {
      jobId: string;
      documentId: string;
      generation: number;
      clock: { date: number; performance: number; steps: number };
    };
    __constructJobContinue?: string;
  }
}
async function run() {
  const config = verificationJobSchema.parse(
    JSON.parse(document.getElementById('construct-job')?.textContent ?? 'null'),
  );
  let connection: CanvasConnection | undefined;
  try {
    const address = await decodeFrameUrl(new URL(config.url));
    if (
      !address ||
      !sameIdentity(address.identity, config.identity) ||
      new URL(config.url).origin !== config.origin ||
      canonicalJson(address.boot) !== canonicalJson(normalizeBoot(config.boot))
    )
      throw new CanvasConnectionError(
        'IdentityMismatch',
        'Internal job address/boot does not match registered admission',
      );
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    iframe.referrerPolicy = 'no-referrer';
    iframe.style.width = `${config.boot.viewport.width}px`;
    iframe.style.height = `${config.boot.viewport.height}px`;
    connection = new CanvasConnection(iframe, config, config.deadlineMs, config.documentId);
    iframe.src = config.url;
    document.body.append(iframe);
    await connection.ready;
    await connection.awaitIdle();
    if (config.mode === 'preview') {
      if (config.boot.mode !== 'capture')
        throw new CanvasConnectionError('CaptureMode', 'Preview requires deterministic capture mode', 'invalid');
      const state = await connection.freeze();
      window.__constructJobFrozen = {
        jobId: config.jobId,
        documentId: config.documentId,
        generation: connection.generation,
        clock: state.clock,
      };
      // The private browser runner takes pixels from the frozen iframe,
      // then releases the parent to await the real document cleanup.
      const deadline = performance.now() + config.deadlineMs;
      while (window.__constructJobContinue !== config.jobId) {
        if (performance.now() >= deadline)
          throw new CanvasConnectionError('CaptureTimeout', 'Internal thumbnail capture deadline');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
    await connection.disposeDocument();
    window.__constructJobResult = { jobId: config.jobId, status: 'pass', receipt: await connection.receipt() };
  } catch (error) {
    if (connection) {
      try {
        await connection.disposeDocument();
      } catch {
        /* Failed slot is never a successful cleanup. */
      } finally {
        connection.discard();
      }
    }
    window.__constructJobResult = {
      jobId: config.jobId,
      status: error instanceof CanvasConnectionError && error.kind === 'invalid' ? 'fail' : 'unavailable',
      error: {
        tag: error instanceof CanvasConnectionError ? error.tag : 'VerifierError',
        message: (error instanceof Error ? error.message : String(error)).slice(0, 4096),
      },
    };
  }
}
void run().catch((error) => {
  document.body.textContent = String(error);
});
