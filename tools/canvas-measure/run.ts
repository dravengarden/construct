import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { canvasUrl } from '../../shared/canvasNavigation';
import { hashBytes } from '../../shared/canvasPaths';
import { measureDesktop, sidecar, variation } from './desktop';
import { collectSamples } from './intake';
import { installMeter, type MeasureConfig } from './meter';
import { exposeFormatDependencies, HOST, type Owner, startOwner, WORKLOAD } from './owner';

const [mode, destination, limit] = process.argv.slice(2);
if (mode === 'fluency') {
  assert(destination, 'usage: run.ts fluency <fresh output directory> [adopter worktree]');
  fs.mkdirSync(destination);
  execFileSync(process.execPath, [path.join(import.meta.dir, 'fluency.ts'), destination, ...(limit ? [limit] : [])], {
    stdio: 'inherit',
  });
  process.exit(0);
}
const acceptance = '/srv/storage/fast0/agent/acceptance/construct';
assert(
  mode === 'desktop' || mode === 'devices',
  'usage: run.ts <desktop|devices> <fresh receipts directory> [desktop runs or device minutes]',
);
assert(
  destination && path.dirname(path.resolve(destination)) === acceptance,
  'Use a fresh directory in the Construct acceptance store',
);
const out = path.resolve(destination);
const parent = process.env.TMPDIR;
assert(parent && path.isAbsolute(parent), 'Use the Hawk TMPDIR');
const minutes = Number(limit ?? '45');
if (mode === 'devices') assert(Number.isFinite(minutes) && minutes > 0 && minutes <= 60);
const desktopRuns = Number(limit ?? '3');
if (mode === 'desktop') assert(Number.isInteger(desktopRuns) && desktopRuns >= 1 && desktopRuns <= 3);
assert.equal(process.env.CONSTRUCT_G_ROUTE, '1', 'Explicit G-route opt-in required for this manual task');

fs.mkdirSync(out, { mode: 0o700 });
const scratch = execFileSync('mktemp', ['-d', '-p', parent, 'm.XXXXXX'], { encoding: 'utf8' }).trim();
const since = Date.now();
const batch = crypto.randomUUID();
const source = new Map([sidecar, variation].map((file) => [file, fs.readFileSync(file)]));
const sources = [
  ...execFileSync('git', [
    'ls-files',
    '-z',
    path.dirname(WORKLOAD),
    'packages/conformance/trace.ts',
    'packages/conformance/example/task.fixtures.ts',
    'tools/canvas-measure',
    'packages/scripts/dev-vite.ts',
    'cli/canvas/dev.ts',
    'bun.lock',
    'packages/bun.lock',
  ])
    .toString('utf8')
    .split('\0')
    .filter(Boolean),
];
fs.writeFileSync(
  path.join(out, 'run.json'),
  `${JSON.stringify(
    {
      mode,
      batch,
      since,
      argv: process.argv,
      cwd: process.cwd(),
      commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
      tree: execFileSync('git', ['write-tree'], { encoding: 'utf8' }).trim(),
      bun: Bun.version,
      kernel: execFileSync('uname', ['-srmo'], { encoding: 'utf8' }).trim(),
      cpu: fs.readFileSync('/proc/cpuinfo', 'utf8').match(/^model name\s*:\s*(.+)$/m)?.[1],
      logicalProcessors: osCpus(),
      memTotal: fs.readFileSync('/proc/meminfo', 'utf8').match(/^MemTotal:\s*(.+)$/m)?.[1],
      inputs: Object.fromEntries(sources.map((file) => [file, hashBytes(fs.readFileSync(file))])),
    },
    null,
    2,
  )}\n`,
  { mode: 0o600 },
);

function osCpus() {
  return Number(execFileSync('getconf', ['_NPROCESSORS_ONLN'], { encoding: 'utf8' }));
}
const abort = new AbortController();
const stop = () => abort.abort();
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.env.TMPDIR = scratch;
let cleanup: (() => void) | undefined;
let oldReceipt: string | undefined;
const failures: { run: number; error: string }[] = [];
function urls(owner: Owner) {
  const main = owner.workload.members.find((m) => m.title === 'A1 Large queue')!;
  const second = owner.workload.members.find((m) => m.title === 'B1 Large queue')!;
  const fault = owner.fault.members[0]!;
  const focus = (id: string) => `${canvasUrl(HOST, { canvas: owner.workload.id, frame: id })}#focus`;
  return {
    overview: canvasUrl(HOST, { canvas: owner.workload.id }),
    first: focus(main.id),
    second: focus(second.id),
    timeout: canvasUrl(HOST, { canvas: owner.fault.id, frame: fault.id }),
  };
}
try {
  cleanup = exposeFormatDependencies();
  const runs = mode === 'desktop' ? desktopRuns : 1;
  for (let run = 1; run <= runs && !abort.signal.aborted; run++) {
    const dir = path.join(out, `run-${run}`);
    fs.mkdirSync(dir, { mode: 0o700 });
    let owner: Owner | undefined;
    try {
      owner = await startOwner(dir, oldReceipt);
      oldReceipt = owner.receipt;
      const config: MeasureConfig = {
        host: HOST,
        dev: owner.active.origin,
        batch,
        canvases: [owner.workload.id, owner.fault.id],
      };
      const links = urls(owner);
      fs.writeFileSync(path.join(out, 'urls.json'), `${JSON.stringify(links, null, 2)}\n`, { mode: 0o600 });
      fs.writeFileSync(
        path.join(dir, 'canvas.json'),
        `${JSON.stringify({ workload: owner.workload, timeout: owner.fault }, null, 2)}\n`,
        { mode: 0o600 },
      );
      console.log(JSON.stringify({ run, ...links, route: config.dev, batch, session: owner.active.sessionId }));
      if (mode === 'desktop') {
        await measureDesktop(owner, scratch, dir, config, run);
      } else {
        fs.writeFileSync(
          path.join(out, 'device-bootstrap.js'),
          `(${installMeter.toString()})(${JSON.stringify(config)});\n`,
          {
            mode: 0o600,
          },
        );
        const until = Date.now() + minutes * 60_000;
        await owner.renewal();
        console.log(`Device upload window ends at ${new Date(until).toISOString()}; Ctrl-C closes it sooner.`);
        let before = -1;
        while (!abort.signal.aborted && Date.now() < until) {
          const n = collectSamples(batch, out, since).complete;
          if (n !== before) console.log(`Saved device uploads: ${n}`);
          before = n;
          await Bun.sleep(Math.min(2000, Math.max(0, until - Date.now())));
        }
      }
      await owner.renewal();
    } catch (error) {
      failures.push({ run, error: String(error) });
      console.error(`Run ${run}: ${String(error)}`);
      if (!owner) break;
    } finally {
      try {
        await owner?.stop();
      } catch (error) {
        failures.push({ run, error: String(error) });
        abort.abort();
      } finally {
        for (const [file, bytes] of source) if (!fs.readFileSync(file).equals(bytes)) fs.writeFileSync(file, bytes);
      }
    }
  }
} finally {
  try {
    // Host telemetry flushes once per second; never return a partial
    // upload as a complete receipt.
    await Bun.sleep(1300);
    const intake = collectSamples(batch, out, since);
    fs.writeFileSync(path.join(out, 'outcome.json'), `${JSON.stringify({ failures, intake }, null, 2)}\n`);
  } finally {
    cleanup?.();
    process.env.TMPDIR = parent;
    fs.rmSync(scratch, { recursive: true, force: true });
    process.off('SIGTERM', stop);
    process.off('SIGINT', stop);
  }
}
if (failures.length) process.exitCode = 1;
