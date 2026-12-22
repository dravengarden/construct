// Construct Bridge Protocol v2 bootstrapper for Avalonia WebAssembly frames.
// Zero external dependencies; served under generation-bound /g/<gen>/frame-bootstrap.js.

const BRIDGE_PROTOCOL = 2;
const DESKTOP_DEVICES = new Set([
  'desktop-1280',
  'desktop-1470',
  'desktop-1512',
  'desktop-1728',
  'desktop-1920',
  'desktop-2560',
]);

function canonicalJson(value) {
  const stack = new Set();
  function encode(v, depth) {
    if (depth > 32) throw new Error('JSON depth exceeds limit');
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v);
    if (typeof v === 'number' && Number.isFinite(v)) return JSON.stringify(v);
    if (typeof v !== 'object' || !v || stack.has(v)) throw new Error('Expected finite acyclic JSON');
    stack.add(v);
    try {
      if (Array.isArray(v)) return `[${v.map((x) => encode(x, depth + 1)).join(',')}]`;
      const keys = Object.keys(v).sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${encode(v[k], depth + 1)}`).join(',')}}`;
    } finally {
      stack.delete(v);
    }
  }
  return encode(value, 0);
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return `sha256:${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function isAvaloniaBootValid(boot) {
  return (
    !!boot &&
    typeof boot === 'object' &&
    DESKTOP_DEVICES.has(boot.device) &&
    boot.orientation === 'portrait' &&
    boot.shell === 'browser' &&
    (boot.theme === 'light' || boot.theme === 'dark') &&
    (boot.mode === 'canvas' || boot.mode === 'capture') &&
    !!boot.viewport &&
    Number.isInteger(boot.viewport.width) &&
    boot.viewport.width > 0 &&
    Number.isInteger(boot.viewport.height) &&
    boot.viewport.height > 0 &&
    Number.isFinite(boot.viewport.dpr) &&
    boot.viewport.dpr > 0
  );
}

function isAvaloniaAssignmentValid(assignment, expectedStoryId) {
  if (!assignment || typeof assignment !== 'object' || Array.isArray(assignment)) return false;
  if (assignment.story !== expectedStoryId || assignment.playMode !== 'auto') return false;
  for (const key of Object.keys(assignment)) {
    if (key !== 'story' && key !== 'playMode' && key !== 'args' && key !== 'globals') return false;
  }
  if (
    assignment.args !== undefined &&
    (typeof assignment.args !== 'object' || assignment.args === null || Object.keys(assignment.args).length > 0)
  )
    return false;
  if (
    assignment.globals !== undefined &&
    (typeof assignment.globals !== 'object' ||
      assignment.globals === null ||
      Object.keys(assignment.globals).length > 0)
  )
    return false;
  return true;
}

async function computeSeed(canvasId, sceneId) {
  const bytes = new TextEncoder().encode(`${canvasId}\0${sceneId}`);
  const digest = new DataView(await crypto.subtle.digest('SHA-256', bytes));
  return digest.getInt32(0, true);
}

function installCaptureFreezeController(epoch, isCapture) {
  const realRaf = globalThis.requestAnimationFrame.bind(globalThis);
  const realCaf = globalThis.cancelAnimationFrame.bind(globalThis);
  const realSetTimeout = globalThis.setTimeout.bind(globalThis);
  const realClearTimeout = globalThis.clearTimeout.bind(globalThis);
  const realSetInterval = globalThis.setInterval.bind(globalThis);
  const realClearInterval = globalThis.clearInterval.bind(globalThis);
  const realDateNow = Date.now.bind(Date);
  const realPerfNow = performance.now.bind(performance);
  let frozen = false;
  let frozenAt = 0;
  let frozenDate = epoch;
  let frozenPerf = 0;
  let steps = 0;
  let nextSyntheticId = 1_000_000;
  const activeTimers = new Map();
  const activeIntervals = new Map();
  const activeRafs = new Map();
  const suspendedTimers = new Map();
  const suspendedIntervals = new Map();
  const suspendedRafs = new Map();

  if (isCapture) {
    globalThis.requestAnimationFrame = (cb) => {
      if (frozen) {
        const synId = nextSyntheticId++;
        suspendedRafs.set(synId, cb);
        return synId;
      }
      const id = realRaf((ts) => {
        activeRafs.delete(id);
        if (frozen) {
          suspendedRafs.set(id, cb);
          return;
        }
        steps++;
        cb(ts);
      });
      activeRafs.set(id, cb);
      return id;
    };
    globalThis.cancelAnimationFrame = (id) => {
      activeRafs.delete(id);
      suspendedRafs.delete(id);
      realCaf(id);
    };
    globalThis.setTimeout = (fn, delay, ...rest) => {
      const ms = Math.max(0, Number(delay) || 0);
      if (frozen) {
        const synId = nextSyntheticId++;
        suspendedTimers.set(synId, { fn, rest, remaining: ms });
        return synId;
      }
      const fireAt = realPerfNow() + ms;
      const id = realSetTimeout(() => {
        activeTimers.delete(id);
        if (frozen) {
          suspendedTimers.set(id, { fn, rest, remaining: 0 });
          return;
        }
        steps++;
        if (typeof fn === 'function') fn(...rest);
      }, ms);
      activeTimers.set(id, { fn, rest, fireAt });
      return id;
    };
    globalThis.clearTimeout = (id) => {
      activeTimers.delete(id);
      suspendedTimers.delete(id);
      realClearTimeout(id);
    };
    globalThis.setInterval = (fn, delay, ...rest) => {
      const ms = Math.max(0, Number(delay) || 0);
      if (frozen) {
        const synId = nextSyntheticId++;
        suspendedIntervals.set(synId, { fn, delay: ms, rest });
        return synId;
      }
      const id = realSetInterval(() => {
        if (frozen) return;
        steps++;
        if (typeof fn === 'function') fn(...rest);
      }, ms);
      activeIntervals.set(id, { fn, delay: ms, rest });
      return id;
    };
    globalThis.clearInterval = (id) => {
      activeIntervals.delete(id);
      suspendedIntervals.delete(id);
      realClearInterval(id);
    };
  }

  return {
    freeze() {
      if (frozen) return;
      frozen = true;
      frozenAt = realPerfNow();
      frozenDate = epoch;
      frozenPerf = 0;
      for (const [id, cb] of activeRafs) {
        realCaf(id);
        suspendedRafs.set(id, cb);
      }
      activeRafs.clear();
      for (const [id, entry] of activeTimers) {
        realClearTimeout(id);
        suspendedTimers.set(id, { fn: entry.fn, rest: entry.rest, remaining: Math.max(0, entry.fireAt - frozenAt) });
      }
      activeTimers.clear();
      for (const [id, entry] of activeIntervals) {
        realClearInterval(id);
        suspendedIntervals.set(id, entry);
      }
      activeIntervals.clear();
    },
    unfreeze() {
      if (!frozen) return;
      frozen = false;
      globalThis.requestAnimationFrame = realRaf;
      globalThis.cancelAnimationFrame = realCaf;
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
      globalThis.setInterval = realSetInterval;
      globalThis.clearInterval = realClearInterval;
      // Resume suspended callbacks preserving remaining delays so Avalonia's
      // BrowserDispatcherImpl (0 ms) wakes up immediately while long future timers
      // do not fire prematurely during document disposal.
      const timers = [...suspendedTimers.values()];
      suspendedTimers.clear();
      for (const entry of timers) {
        realSetTimeout(() => {
          if (typeof entry.fn === 'function') entry.fn(...entry.rest);
        }, entry.remaining);
      }
      const intervals = [...suspendedIntervals.values()];
      suspendedIntervals.clear();
      for (const entry of intervals) {
        realSetInterval(() => {
          if (typeof entry.fn === 'function') entry.fn(...entry.rest);
        }, entry.delay);
      }
      const rafs = [...suspendedRafs.values()];
      suspendedRafs.clear();
      for (const cb of rafs) {
        realRaf((ts) => {
          if (typeof cb === 'function') cb(ts);
        });
      }
    },
    clock() {
      return isCapture
        ? { date: frozenDate, performance: frozenPerf, steps }
        : { date: realDateNow(), performance: Math.max(0, Math.floor(realPerfNow())), steps };
    },
    realSetTimeout,
  };
}

function buildAppliedState(config, clock) {
  return {
    story: config.storyId,
    args: {},
    globals: {},
    selection: [],
    fixtures: [],
    script: null,
    clock: clock.clock(),
    argTargets: {},
    runtime: { settings: [], actions: [], appliedSettings: {} },
    focus: { editable: false },
    keyboard: {
      layout: 'none',
      height: 0,
      overlap: 0,
      viewport: {
        width: config.boot.viewport.width,
        height: config.boot.viewport.height,
      },
    },
  };
}

function failureReport(tag, message) {
  return {
    tag: String(tag || 'AvaloniaError').slice(0, 64),
    message: String(message || 'Avalonia runtime error').slice(0, 4096),
  };
}

export async function startAvaloniaFrame(config) {
  if (window.parent === window) {
    throw new Error('Construct Avalonia renderer requires its admitted Host parent');
  }
  if (!isAvaloniaBootValid(config.boot)) {
    throw new Error('Avalonia frames require desktop portrait browser boot');
  }

  const isCapture = config.boot.mode === 'capture';
  const clock = installCaptureFreezeController(config.boot.epoch, isCapture);

  let port = null;
  let documentId = null;
  let phase = 'waiting';
  const generation = 1;
  let disposedDocument = false;
  let disposedFrame = false;
  let disposeDocumentPromise = null;
  let disposeFramePromise = null;
  let exportsApi = null;
  let mountPromise = null;
  const bootAbort = new AbortController();

  const post = (message) => {
    if (!port) return;
    try {
      port.postMessage(message);
    } catch {
      // Port already closed.
    }
  };

  const failInit = (tag, message) => {
    if (disposedDocument) return;
    phase = 'failed';
    post({
      protocol: BRIDGE_PROTOCOL,
      documentId,
      requestId: 'init',
      type: 'error',
      error: failureReport(tag, message),
    });
  };

  const failRender = (tag, message) => {
    if (disposedDocument || disposedFrame || phase === 'retiring' || phase === 'failed') return;
    phase = 'failed';
    post({
      protocol: BRIDGE_PROTOCOL,
      documentId,
      generation,
      type: 'render-error',
      error: failureReport(tag, message),
    });
  };

  async function runDisposeDocument() {
    if (disposeDocumentPromise) return disposeDocumentPromise;
    disposedDocument = true;
    phase = 'retiring';
    disposeDocumentPromise = (async () => {
      bootAbort.abort();
      // Restore browser timers/RAF on disposal so Avalonia's UIThread dispatcher
      // can execute MainView teardown and Cleanup synchronously after capture freeze.
      clock.unfreeze();
      try {
        exportsApi?.CancelGeneration?.();
      } catch {
        // Ignore cancellation error before runtime init.
      }
      if (exportsApi?.DisposeDocumentAsync) {
        await exportsApi.DisposeDocumentAsync(5000);
      } else if (mountPromise) {
        await Promise.race([
          mountPromise.catch(() => undefined),
          new Promise((resolve) => clock.realSetTimeout(resolve, 2000)),
        ]);
      }
      const out = document.getElementById('out');
      if (out) out.replaceChildren();
      phase = 'disposed';
    })();
    return disposeDocumentPromise;
  }

  async function runDisposeFrame() {
    if (disposeFramePromise) return disposeFramePromise;
    disposedFrame = true;
    phase = 'retiring';
    disposeFramePromise = (async () => {
      bootAbort.abort();
      clock.unfreeze();
      try {
        exportsApi?.CancelGeneration?.();
      } catch {
        // Ignore cancellation error.
      }
      if (exportsApi?.DisposeFrameAsync) {
        await exportsApi.DisposeFrameAsync(5000);
      }
      phase = 'frame-disposed';
    })();
    return disposeFramePromise;
  }

  async function handleCommand(msg) {
    if (!msg || typeof msg !== 'object' || msg.protocol !== BRIDGE_PROTOCOL || msg.documentId !== documentId) {
      return;
    }
    const requestId = msg.requestId;
    if (typeof requestId !== 'string' || !requestId) return;

    if (msg.type === 'dispose' && msg.scope === 'document') {
      try {
        await runDisposeDocument();
        post({
          protocol: BRIDGE_PROTOCOL,
          documentId,
          requestId,
          type: 'disposed',
          scope: 'document',
        });
      } catch (err) {
        post({
          protocol: BRIDGE_PROTOCOL,
          documentId,
          requestId,
          type: 'error',
          error: failureReport('DisposeError', err instanceof Error ? err.message : String(err)),
        });
      } finally {
        try {
          port?.close();
        } catch {
          // Ignore close error.
        }
        port = null;
      }
      return;
    }

    if (msg.type === 'dispose' && msg.scope === 'frame') {
      if (msg.generation !== generation) {
        post({
          protocol: BRIDGE_PROTOCOL,
          documentId,
          requestId,
          generation: msg.generation,
          type: 'error',
          error: failureReport('StaleGeneration', 'Frame generation mismatch'),
        });
        return;
      }
      try {
        await runDisposeFrame();
        post({
          protocol: BRIDGE_PROTOCOL,
          documentId,
          requestId,
          generation,
          type: 'disposed',
          scope: 'frame',
        });
      } catch (err) {
        post({
          protocol: BRIDGE_PROTOCOL,
          documentId,
          requestId,
          generation,
          type: 'error',
          error: failureReport('DisposeError', err instanceof Error ? err.message : String(err)),
        });
      }
      return;
    }

    if (disposedDocument || disposedFrame || phase !== 'ready' || msg.generation !== generation) {
      post({
        protocol: BRIDGE_PROTOCOL,
        documentId,
        requestId,
        ...(typeof msg.generation === 'number' ? { generation: msg.generation } : {}),
        type: 'error',
        error: failureReport('NotReady', 'Avalonia frame is not in ready state for this command'),
      });
      return;
    }

    if (msg.type === 'awaitIdle') {
      try {
        await exportsApi.AwaitIdleAsync(config.deadlineMs ?? 20000);
        if (document.fonts?.ready) {
          await document.fonts.ready;
        }
        if (disposedDocument || disposedFrame) return;
        post({
          protocol: BRIDGE_PROTOCOL,
          documentId,
          requestId,
          generation,
          type: 'applied',
          appliedGeneration: generation,
          state: buildAppliedState(config, clock),
        });
      } catch (err) {
        const isCancel =
          err &&
          (err.name === 'OperationCanceledException' ||
            String(err).includes('Cancel') ||
            String(err).includes('Timeout'));
        post({
          protocol: BRIDGE_PROTOCOL,
          documentId,
          requestId,
          generation,
          type: 'error',
          error: failureReport(
            isCancel ? 'IdleTimeout' : 'IdleError',
            err instanceof Error ? err.message : String(err),
          ),
        });
      }
      return;
    }

    if (msg.type === 'freeze') {
      try {
        await exportsApi.AwaitIdleAsync(config.deadlineMs ?? 20000);
        if (document.fonts?.ready) {
          await document.fonts.ready;
        }
        if (disposedDocument || disposedFrame) return;
        clock.freeze();
        post({
          protocol: BRIDGE_PROTOCOL,
          documentId,
          requestId,
          generation,
          type: 'applied',
          appliedGeneration: generation,
          state: buildAppliedState(config, clock),
        });
      } catch (err) {
        const isCancel =
          err &&
          (err.name === 'OperationCanceledException' ||
            String(err).includes('Cancel') ||
            String(err).includes('Timeout'));
        post({
          protocol: BRIDGE_PROTOCOL,
          documentId,
          requestId,
          generation,
          type: 'error',
          error: failureReport(
            isCancel ? 'IdleTimeout' : 'FreezeError',
            err instanceof Error ? err.message : String(err),
          ),
        });
      }
      return;
    }

    post({
      protocol: BRIDGE_PROTOCOL,
      documentId,
      requestId,
      generation,
      type: 'error',
      error: failureReport('UnsupportedFeature', `Avalonia frames do not support command '${msg.type}'`),
    });
  }

  async function bootAndMount() {
    if (disposedDocument || disposedFrame) return;

    const assetsRes = await fetch(config.assetsUrl, { cache: 'no-store', signal: bootAbort.signal });
    if (!assetsRes.ok) {
      throw new Error(`Avalonia generation assets unavailable (HTTP ${assetsRes.status})`);
    }
    const assetsDoc = await assetsRes.json();
    if (disposedDocument || disposedFrame) return;

    const blobMap = new Map();
    const genMap = new Map();
    let dotnetEntryPath = null;
    for (const entry of assetsDoc.assets ?? []) {
      const normalized = entry.path.replace(/^\/+/, '');
      const baseName = normalized.split('/').pop();
      if (entry.delivery === 'blob') {
        const blobUrl = `${config.blobBaseUrl}/${entry.sha256.slice(7)}/${encodeURIComponent(baseName)}`;
        const info = { url: blobUrl, integrity: entry.integrity };
        blobMap.set(normalized, info);
        if (normalized.startsWith('_framework/')) {
          blobMap.set(normalized.slice('_framework/'.length), info);
        }
        if (baseName) blobMap.set(baseName, info);
      } else {
        const genUrl = `${config.generationBaseUrl}/${normalized}`;
        genMap.set(normalized, genUrl);
        if (normalized.startsWith('_framework/')) {
          genMap.set(normalized.slice('_framework/'.length), genUrl);
        }
        if (
          baseName &&
          /^dotnet(?:\.[a-z0-9]+)?\.js$/i.test(baseName) &&
          !baseName.includes('.native.') &&
          !baseName.includes('.runtime.')
        ) {
          if (!dotnetEntryPath || baseName !== 'dotnet.js') {
            dotnetEntryPath = normalized;
          }
        }
      }
    }

    if (!dotnetEntryPath) {
      throw new Error('Avalonia generation assets missing _framework/dotnet*.js entry');
    }

    const dotnetUrl = `${config.generationBaseUrl}/${dotnetEntryPath}`;
    const dotnetMod = await import(/* @vite-ignore */ dotnetUrl);
    if (disposedDocument || disposedFrame) return;

    const runtime = await dotnetMod.dotnet
      .withDiagnosticTracing(false)
      .withResourceLoader((type, name, defaultUri, integrity) => {
        if (disposedDocument || disposedFrame) {
          throw new DOMException('Aborted', 'AbortError');
        }
        if (type === 'dotnetjs') {
          return genMap.get(name) ?? genMap.get(`_framework/${name}`) ?? defaultUri;
        }
        const blob = blobMap.get(name) ?? blobMap.get(`_framework/${name}`);
        if (blob) {
          const init = { cache: 'force-cache', signal: bootAbort.signal };
          const sri = integrity || blob.integrity;
          if (sri) init.integrity = sri;
          return fetch(blob.url, init);
        }
        const gen = genMap.get(name) ?? genMap.get(`_framework/${name}`);
        if (gen) {
          return fetch(gen, { cache: 'no-store', signal: bootAbort.signal });
        }
        return undefined;
      })
      .create();

    if (disposedDocument || disposedFrame) return;

    runtime.setModuleImports('construct-bridge', {
      reportError: (tag, message) => failRender(tag, message),
    });

    const mainAssembly = runtime.getConfig().mainAssemblyName;
    const bootPayload = {
      canvasId: config.identity.canvasId,
      sceneId: config.story.exported,
      theme: config.boot.theme,
      locale: config.boot.locale,
      timeZone: config.boot.timeZone,
      epoch: config.boot.epoch,
      seed: await computeSeed(config.identity.canvasId, config.story.exported),
      width: config.boot.viewport.width,
      height: config.boot.viewport.height,
      mode: config.boot.mode,
      frameworkBaseUrl: `${config.generationBaseUrl}/_framework`,
    };

    const assemblyExports = await runtime.getAssemblyExports('Construct.Avalonia');
    exportsApi = assemblyExports?.Construct?.Avalonia?.ConstructBridgeExports;
    if (!exportsApi) {
      throw new Error('ConstructBridgeExports not found in Construct.Avalonia assembly');
    }

    exportsApi.InstallErrorReporter();
    if (disposedDocument || disposedFrame) return;

    await runtime.runMain(mainAssembly, [JSON.stringify(bootPayload)]);
    if (disposedDocument || disposedFrame) return;

    const mountDeadlineMs = config.deadlineMs ?? 20000;
    await exportsApi.MountCurrentSceneAsync(mountDeadlineMs);
    if (document.fonts?.ready) {
      await document.fonts.ready;
    }
    if (disposedDocument || disposedFrame) return;

    phase = 'ready';
    post({
      protocol: BRIDGE_PROTOCOL,
      documentId,
      generation,
      type: 'ready',
      state: buildAppliedState(config, clock),
    });
  }

  window.addEventListener('error', (event) => {
    failRender('WindowError', event.message || 'Unhandled browser script error');
  });
  window.addEventListener('unhandledrejection', (event) => {
    failRender('UnhandledRejection', event.reason instanceof Error ? event.reason.message : String(event.reason));
  });

  const onInit = (event) => {
    if (event.source !== window.parent || event.origin !== config.hostOrigin || event.ports.length !== 1) {
      return;
    }
    const msg = event.data;
    if (
      !msg ||
      typeof msg !== 'object' ||
      msg.protocol !== BRIDGE_PROTOCOL ||
      msg.type !== 'construct-init' ||
      typeof msg.documentId !== 'string' ||
      !msg.documentId
    ) {
      return;
    }
    window.removeEventListener('message', onInit);
    documentId = msg.documentId;
    port = event.ports[0];
    port.onmessage = (e) => {
      void handleCommand(e.data);
    };
    port.start();

    void (async () => {
      try {
        if (!isAvaloniaAssignmentValid(msg.assignment, config.storyId)) {
          failInit('InvalidTarget', 'Avalonia frames require closed auto assignment matching registered scene');
          return;
        }
        const computedAssignmentId = await sha256Hex(
          canonicalJson({ memberId: config.memberId, assignment: msg.assignment }),
        );
        if (computedAssignmentId !== config.assignmentId) {
          failInit('AssignmentMismatch', 'Init assignment does not match registered assignmentId');
          return;
        }
        if (disposedDocument) return;

        phase = 'mounting';
        post({
          protocol: BRIDGE_PROTOCOL,
          documentId,
          type: 'hello',
          identity: config.identity,
          features: [],
        });
        post({
          protocol: BRIDGE_PROTOCOL,
          documentId,
          generation,
          type: 'mounting',
        });

        mountPromise = bootAndMount();
        await mountPromise;
      } catch (err) {
        if (disposedDocument || disposedFrame) return;
        const msgText = err instanceof Error ? err.message : String(err);
        const isTimeout =
          err?.name === 'OperationCanceledException' || msgText.includes('Cancel') || msgText.includes('Timeout');
        failRender(isTimeout ? 'IdleTimeout' : 'BootError', msgText);
      }
    })();
  };

  window.addEventListener('message', onInit);
}
