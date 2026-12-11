import fs from 'node:fs';
import path from 'node:path';
import { type MemberCheck, verifiedReceiptIdentity } from '../packages/construct-core/src/canvas-bridge';
import { type FrameAdmission, matchesAssignment, sameIdentity } from '../packages/construct-core/src/canvas-client';
import { decodeFrameUrl, frameUrl } from '../packages/construct-core/src/frame-request';
import { type BootEnvironment, canonicalJson, normalizeBoot } from '../packages/construct-core/src/identity';
import type { IndexedMember, PublicCanvas } from '../packages/construct-core/src/registry-contract';
import {
  type VerificationJob,
  verificationJobSchema,
  verificationResultSchema,
} from '../packages/construct-core/src/verification-job';
import { frameGeometry } from '../packages/device-catalogue/src/index';
import type { CanvasRegistry } from './canvas-registry';
import { Cdp } from './snapshots';

export interface IssuedJob {
  url: string;
  config: VerificationJob;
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
  issue(admission: FrameAdmission, deadlineMs = 15000): IssuedJob {
    for (const [id, job] of this.jobs) if (job.expiresAt <= performance.now()) this.jobs.delete(id);
    if (this.jobs.size >= 4) throw new Error('Internal renderer job limit reached');
    const jobId = crypto.randomUUID();
    const config = verificationJobSchema.parse({
      ...admission,
      jobId,
      documentId: crypto.randomUUID(),
      deadlineMs,
      mode: 'check',
    });
    if (Buffer.byteLength(canonicalJson(config)) > 65536) throw new Error('Internal job exceeds bound');
    this.jobs.set(jobId, { config, expiresAt: performance.now() + deadlineMs * 2 + 5000, consumed: false });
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
  const signal = AbortSignal.timeout(job.config.deadlineMs * 2 + 5000);
  const cdp = await Cdp.connect(cdpUrl, signal);
  let context: string | undefined;
  try {
    const created = (await cdp.send('Target.createBrowserContext', { disposeOnDetach: true })) as {
      browserContextId: string;
    };
    context = created.browserContextId;
    const target = (await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: context })) as {
      targetId: string;
    };
    const attached = (await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true })) as {
      sessionId: string;
    };
    const session = attached.sessionId;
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
    for (;;) {
      signal.throwIfAborted();
      const result = (await cdp.send(
        'Runtime.evaluate',
        { expression: 'window.__constructJobResult ?? null', returnByValue: true },
        session,
      )) as { result?: { value?: unknown } };
      if (result.result?.value) return result.result.value;
      await Bun.sleep(50);
    }
  } finally {
    if (context)
      await Promise.race([
        cdp.send('Target.disposeBrowserContext', { browserContextId: context }).catch(() => undefined),
        Bun.sleep(1000),
      ]);
    cdp.close();
  }
}
export function defaultBoot(member: IndexedMember): BootEnvironment {
  return normalizeBoot({
    device: member.device,
    orientation: 'portrait',
    shell: 'browser',
    viewport: frameGeometry(member.device, 'portrait', 'browser', 1).viewport,
    locale: 'en-GB',
    timeZone: 'UTC',
    theme: member.theme ?? 'light',
    mode: 'capture',
  });
}
export async function admissionFor(
  canvas: Pick<PublicCanvas, 'status' | 'origin' | 'sessionId' | 'id'>,
  member: IndexedMember,
  boot = defaultBoot(member),
  assignment = member.assignment,
): Promise<FrameAdmission> {
  if (canvas.status !== 'live' || !canvas.origin || !canvas.sessionId || member.status !== 'static-only')
    throw new Error('Member has no live verified source');
  const url = await frameUrl(
    canvas.origin,
    {
      sessionId: canvas.sessionId,
      canvasId: canvas.id,
      memberId: member.id,
      sourceRevision: member.sourceRevision,
      graphId: member.graphId,
      graphRevision: member.graphRevision,
    },
    boot,
    assignment,
  );
  const decoded = await decodeFrameUrl(new URL(url));
  if (!decoded) throw new Error('Invalid normalized frame admission');
  return {
    url,
    origin: canvas.origin,
    identity: decoded.identity,
    boot: decoded.boot,
    assignment,
    story: member.story,
    variant: member.variant,
  };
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
  private running = 0;
  constructor(
    readonly registry: CanvasRegistry,
    hostOrigin: string,
    hostDir: string | null,
    readonly runner: JobRunner | null,
  ) {
    this.jobs = new InternalCanvasJobs(hostOrigin, hostDir);
  }
  async verify(id: string, memberId: string, boot?: BootEnvironment): Promise<MemberCheck> {
    if (!this.runner) return notPass(memberId, 'unavailable', 'Headless renderer verifier unavailable');
    if (this.running >= 3) return notPass(memberId, 'unavailable', 'Verifier capacity busy');
    this.running++;
    let job: IssuedJob | undefined;
    try {
      await this.registry.poll();
      const canvas = this.registry.detail(id),
        member = canvas?.members.find((m) => m.id === memberId);
      if (!canvas || !member) return notPass(memberId, 'not_run', 'Unknown Canvas/member', 'fail');
      if (member.status === 'invalid' || member.status === 'missing')
        return notPass(memberId, 'not_run', 'Invalid static member', 'fail');
      if (canvas.status !== 'live' || member.status !== 'static-only')
        return notPass(memberId, 'unavailable', 'Current renderer unavailable');
      const admission = await admissionFor(canvas, member, boot ?? defaultBoot(member));
      job = this.jobs.issue(admission);
      const result = verificationResultSchema.safeParse(await this.runner(job));
      if (!result.success || result.data.jobId !== job.config.jobId || !this.jobs.consumed(job.config.jobId))
        return notPass(memberId, 'unavailable', 'Missing or unrelated job result');
      if (result.data.status !== 'pass')
        return notPass(memberId, result.data.status, `${result.data.error.tag}: ${result.data.error.message}`);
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
        return notPass(memberId, 'unavailable', 'Receipt identity or actual applied inputs mismatch');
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
        return notPass(memberId, 'unavailable', 'Source retired before verification result');
      return { memberId, static: 'pass', runtime: 'pass', receipt };
    } catch (error) {
      return notPass(memberId, 'unavailable', error instanceof Error ? error.message : String(error));
    } finally {
      if (job) this.jobs.release(job.config.jobId);
      this.running--;
    }
  }
}
