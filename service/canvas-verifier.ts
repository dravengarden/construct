import fs from 'node:fs';
import { admissionFor, defaultBoot } from '../packages/construct-core/src/admission';

export { admissionFor, defaultBoot } from '../packages/construct-core/src/admission';

import path from 'node:path';
import {
  AVALONIA_PREVIEW_MAX_EDGE,
  AVALONIA_VERIFIER_DEADLINE_MS,
  isAvaloniaAssignmentValid,
  isAvaloniaBootValid,
} from '../packages/construct-core/src/avalonia';
import { type MemberCheck, verifiedReceiptIdentity } from '../packages/construct-core/src/canvas-bridge';
import { type FrameAdmission, matchesAssignment, sameIdentity } from '../packages/construct-core/src/canvas-client';
import { type BootEnvironment, canonicalJson } from '../packages/construct-core/src/identity';
import type { PreviewImage, PreviewRequest } from '../packages/construct-core/src/preview-contract';
import { isAvaloniaMember } from '../packages/construct-core/src/registry-contract';
import {
  previewVerificationResultSchema,
  type VerificationJob,
  verificationJobSchema,
  verificationResultSchema,
} from '../packages/construct-core/src/verification-job';
import type { CanvasRegistry } from './canvas-registry';
import { CaptureLane } from './capture-lane';
import { CaptureQueue } from './capture-queue';
import { captureImages } from './render-images';

type Images = Awaited<ReturnType<typeof captureImages>>;

export interface IssuedJob {
  url: string;
  config: VerificationJob;
  render?: boolean;
  output?: Images;
}
export type JobRunner = (job: IssuedJob) => Promise<unknown>;
type StoredJob = { config: VerificationJob; expiresAt: number; consumed: boolean };
const JOB_PATH = '/__construct/internal/v2/job/';
export class InternalCanvasJobs {
  private jobs = new Map<string, StoredJob>();
  constructor(
    readonly hostOrigin: string,
    readonly hostDir: string | null,
  ) {}
  issue(admission: FrameAdmission, deadlineMs = 15000, mode: VerificationJob['mode'] = 'check'): IssuedJob {
    if (admission.origin === this.hostOrigin) throw new Error('Renderer must have a distinct admitted origin');
    for (const [id, job] of this.jobs) if (job.expiresAt <= performance.now()) this.jobs.delete(id);
    if (this.jobs.size >= 4) throw new Error('Internal renderer job limit reached');
    const jobId = crypto.randomUUID();
    const config = verificationJobSchema.parse({
      ...admission,
      jobId,
      documentId: crypto.randomUUID(),
      deadlineMs,
      mode,
    });
    if (Buffer.byteLength(canonicalJson(config)) > 65536) throw new Error('Internal job exceeds bound');
    this.jobs.set(jobId, {
      config,
      expiresAt: performance.now() + deadlineMs * (mode === 'preview' ? 3 : 2) + 5000,
      consumed: false,
    });
    return { url: new URL(`${JOB_PATH}${jobId}`, this.hostOrigin).toString(), config };
  }
  consumed(jobId: string) {
    return this.jobs.get(jobId)?.consumed === true;
  }
  release(jobId: string) {
    this.jobs.delete(jobId);
  }
  serve(url: URL) {
    const match = /^\/__construct\/internal\/v2\/job\/([a-f0-9-]{36})$/.exec(url.pathname);
    if (!match || url.search || url.host !== new URL(this.hostOrigin).host)
      return new Response('Not found', { status: 404 });
    const job = this.jobs.get(match[1]!);
    if (!job || job.consumed || job.expiresAt <= performance.now() || !this.hostDir)
      return new Response('Not found', { status: 404 });
    job.consumed = true;
    const template = fs.readFileSync(path.join(this.hostDir, 'canvas-job.html'), 'utf8');
    const marker = '<script type="application/json" id="construct-job"></script>';
    if (!template.includes(marker)) throw new Error('Internal Host parent template missing');
    const data = JSON.stringify(job.config).replaceAll('<', '\\u003c');
    const html = template.replace(marker, `<script type="application/json" id="construct-job">${data}</script>`);
    const csp = [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      `frame-src ${job.config.origin}`,
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ].join('; ');
    return new Response(html, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': csp,
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      },
    });
  }
}
export async function runCdpVerification(cdpUrl: string, job: IssuedJob) {
  const lane = new CaptureLane(cdpUrl, () => {});
  try {
    return await runLane(lane, job);
  } finally {
    await lane.close();
  }
}
function runLane(lane: CaptureLane, job: IssuedJob) {
  return lane.run(job, async (cdp, session, signal) => {
    const { boot } = job.config;
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: boot.viewport.width, height: boot.viewport.height, deviceScaleFactor: boot.viewport.dpr, mobile: false },
      session,
    );
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: boot.timeZone }, session);
    await cdp.send('Emulation.setLocaleOverride', { locale: boot.locale }, session);
    // Fixed internal Host parent, never the renderer URL.
    await cdp.send('Page.navigate', { url: job.url }, session);
    let image: PreviewImage | undefined;
    for (;;) {
      signal.throwIfAborted();
      if (job.config.mode === 'preview' && !image && !job.output) {
        const frozen = (await cdp.send(
          'Runtime.evaluate',
          { expression: 'window.__constructJobFrozen ?? null', returnByValue: true },
          session,
        )) as { result?: { value?: { jobId: string; documentId: string; generation: number } } };
        if (
          frozen.result?.value?.jobId === job.config.jobId &&
          frozen.result.value.documentId === job.config.documentId
        ) {
          try {
            if (job.render) job.output = await captureImages(cdp, session, boot.viewport);
            else {
              const maxEdge = job.config.overviewMode === 'thumbnail' ? AVALONIA_PREVIEW_MAX_EDGE : 512;
              const shot = (await cdp.send(
                'Page.captureScreenshot',
                {
                  format: 'png',
                  captureBeyondViewport: false,
                  clip: {
                    x: 0,
                    y: 0,
                    width: boot.viewport.width,
                    height: boot.viewport.height,
                    scale: Math.min(
                      1,
                      maxEdge / (Math.max(boot.viewport.width, boot.viewport.height) * boot.viewport.dpr),
                    ),
                  },
                },
                session,
              )) as { data: string };
              image = { mime: 'image/png', base64: shot.data };
            }
          } finally {
            await cdp.send(
              'Runtime.evaluate',
              { expression: `window.__constructJobContinue = ${JSON.stringify(job.config.jobId)}` },
              session,
            );
          }
        }
      }
      const result = (await cdp.send(
        'Runtime.evaluate',
        { expression: 'window.__constructJobResult ?? null', returnByValue: true },
        session,
      )) as { result?: { value?: unknown } };
      if (result.result?.value) {
        const value = result.result.value;
        return job.config.mode === 'preview' &&
          image &&
          typeof value === 'object' &&
          Reflect.get(value, 'status') === 'pass'
          ? { ...value, image }
          : value;
      }
      await Bun.sleep(50);
    }
  });
}
function notPass(
  memberId: string,
  runtime: 'not_run' | 'unavailable' | 'fail',
  message: string,
  staticState: 'pass' | 'fail' = 'pass',
): MemberCheck {
  return { memberId, static: staticState, runtime, diagnostics: [message.slice(0, 4096)] };
}
export class CanvasVerifier {
  readonly jobs: InternalCanvasJobs;
  readonly queue = new CaptureQueue();
  private lanes: CaptureLane[] = [];
  environment: (digest: string) => void = () => {};
  close() {
    this.queue.close();
    return Promise.all(this.lanes.map((l) => l.close()));
  }
  constructor(
    readonly registry: CanvasRegistry,
    hostOrigin: string,
    hostDir: string | null,
    readonly runner: JobRunner | null,
    cdpUrl?: string | null,
  ) {
    if (!runner && cdpUrl)
      this.lanes = Array.from({ length: 3 }, () => new CaptureLane(cdpUrl, (d) => this.environment(d)));
    this.jobs = new InternalCanvasJobs(hostOrigin, hostDir);
  }
  probeEnvironment() {
    if (!this.lanes.length) return;
    this.queue.enqueue({
      id: 'probe',
      key: 'probe',
      priority: 1,
      cancel: () => {},
      run: async (slot) => {
        try {
          await this.lanes[slot]!.probe(this.jobs.hostOrigin);
        } catch {
          // Use the last persisted digest until a capture reconnects.
        }
      },
    });
  }
  async verify(id: string, memberId: string, boot?: BootEnvironment): Promise<MemberCheck> {
    return (await this.schedule(id, memberId, boot)).check;
  }
  capture(id: string, request: PreviewRequest) {
    return this.schedule(id, request.memberId, request.boot, request);
  }
  private schedule(id: string, memberId: string, boot?: BootEnvironment, preview?: PreviewRequest) {
    return new Promise<{ check: MemberCheck; image?: PreviewImage }>((resolve) => {
      const cancel = () => resolve({ check: notPass(memberId, 'not_run', 'Capture cancelled') });
      if (
        !this.queue.enqueue({
          id,
          key: crypto.randomUUID(),
          priority: 1,
          cancel,
          run: async (slot) => resolve(await this.execute(slot, id, memberId, boot, preview)),
        })
      )
        cancel();
    });
  }
  async execute(
    slot: number,
    id: string,
    memberId: string,
    boot?: BootEnvironment,
    preview?: PreviewRequest,
    render = false,
  ): Promise<{ check: MemberCheck; image?: PreviewImage; output?: Images }> {
    const failure = (
      runtime: 'not_run' | 'unavailable' | 'fail',
      message: string,
      staticState: 'pass' | 'fail' = 'pass',
    ) => ({ check: notPass(memberId, runtime, message, staticState) });
    const lane = this.lanes[slot];
    if (!this.runner && !lane) return failure('unavailable', 'Headless renderer verifier unavailable');
    let passed = false;
    let job: IssuedJob | undefined;
    try {
      await this.registry.poll();
      const canvas = this.registry.detail(id),
        member = canvas?.members.find((m) => m.id === memberId);
      if (!canvas || !member) return failure('not_run', 'Unknown Canvas/member', 'fail');
      if (member.status === 'invalid' || member.status === 'missing')
        return failure('not_run', 'Invalid static member', 'fail');
      if (canvas.status !== 'live' || member.status !== 'static-only')
        return failure('unavailable', 'Current renderer unavailable');
      if (
        preview &&
        (preview.sessionId !== canvas.sessionId ||
          preview.sourceRevision !== member.sourceRevision ||
          preview.graphId !== member.graphId ||
          preview.graphRevision !== member.graphRevision ||
          preview.assignment.story !== member.assignment.story ||
          preview.boot.mode !== 'capture')
      )
        return failure('unavailable', 'Requested preview identity is retired or invalid');
      const effectiveBoot = boot ?? defaultBoot(member);
      const effectiveAssignment = preview?.assignment ?? member.assignment;
      if (isAvaloniaMember(member)) {
        if (!isAvaloniaBootValid(effectiveBoot))
          return failure('fail', 'Avalonia frames require desktop portrait browser boot');
        if (!isAvaloniaAssignmentValid(effectiveAssignment))
          return failure('fail', 'Avalonia frames require closed auto assignment');
      }
      const admission = await admissionFor(canvas, member, effectiveBoot, effectiveAssignment);
      const deadlineMs = isAvaloniaMember(member) ? AVALONIA_VERIFIER_DEADLINE_MS : 15000;
      job = this.jobs.issue(admission, deadlineMs, preview ? 'preview' : 'check');
      job.render = render;
      const raw = lane ? await runLane(lane, job) : await this.runner!(job);
      const result =
        preview && !render ? previewVerificationResultSchema.safeParse(raw) : verificationResultSchema.safeParse(raw);
      if (!result.success || result.data.jobId !== job.config.jobId || !this.jobs.consumed(job.config.jobId))
        return failure('unavailable', 'Missing or unrelated job result');
      if (result.data.status !== 'pass')
        return failure(result.data.status, `${result.data.error.tag}: ${result.data.error.message}`);
      const receipt = await verifiedReceiptIdentity(result.data.receipt);
      if (
        !receipt ||
        receipt.documentId !== job.config.documentId ||
        !sameIdentity(receipt.identity, admission.identity) ||
        canonicalJson(receipt.boot) !== canonicalJson(admission.boot) ||
        canonicalJson(receipt.assignment.story) !== canonicalJson(admission.story) ||
        receipt.assignment.variant !== admission.variant ||
        receipt.assignment.playMode !== admission.assignment.playMode ||
        !matchesAssignment({ ...receipt.assignment, story: admission.assignment.story }, admission.assignment)
      )
        return failure('unavailable', 'Receipt identity or actual applied inputs mismatch');
      await this.registry.poll();
      const current = this.registry.detail(id),
        fresh = current?.members.find((m) => m.id === memberId);
      if (
        current?.status !== 'live' ||
        current.sessionId !== admission.identity.sessionId ||
        current.origin !== admission.origin ||
        fresh?.sourceRevision !== admission.identity.sourceRevision ||
        fresh.graphId !== admission.identity.graphId ||
        fresh.graphRevision !== admission.identity.graphRevision ||
        fresh.status !== 'static-only'
      )
        return failure('unavailable', 'Source retired before verification result');
      const image = 'image' in result.data ? (result.data.image as PreviewImage) : undefined;
      if (preview && !image && !job.output) return failure('unavailable', 'Frozen thumbnail missing');
      passed = true;
      return {
        output: job.output,
        check: { memberId, static: 'pass', runtime: 'pass', receipt },
        ...(image ? { image } : {}),
      };
    } catch (error) {
      return failure('unavailable', error instanceof Error ? error.message : String(error));
    } finally {
      if (job) this.jobs.release(job.config.jobId);
      if (!passed) await lane?.reset();
    }
  }
}
