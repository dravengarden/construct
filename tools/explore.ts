#!/usr/bin/env bun
import { parseArgs } from 'node:util';
import { readUnmockedApiCalls } from './compat';

export { readUnmockedApiCalls };

const cdpUrl = 'http://127.0.0.1:9222';
const idleMs = 400;
const reloadInterval = 24;
const devices = {
  iphone17: { width: 402, height: 874, deviceScaleFactor: 3, mobile: true, spec: '1~iphone17~p~browser~d' },
  desktop: { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false, spec: '1~desktop-1512~p~browser~d' },
};
type Device = keyof typeof devices;

export function signature(role: string, name: string, path: string): string {
  return `${role} "${name.replace(/\s+/g, ' ').trim().slice(0, 100)}" @ ${path}`;
}

export function isDestructive(text: string): boolean {
  return /delete|remove|trash|sign out|log ?out/i.test(text.replace(/\s+/g, ' '));
}

type Signal = { kind: string; message: string };
type Finding = Signal & { story: string; device: Device; path: string[] };

export function groupFindings(findings: Finding[]) {
  const groups = new Map<string, { shortest: Finding; count: number }>();
  for (const finding of findings) {
    const group = groups.get(finding.message);
    if (!group) {
      groups.set(finding.message, { shortest: finding, count: 1 });
      continue;
    }
    group.count++;
    if (finding.path.length < group.shortest.path.length) group.shortest = finding;
  }
  return [...groups.values()];
}

type Message = {
  id?: number;
  sessionId?: string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { message: string };
};

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000), ...options });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

async function connect() {
  const { webSocketDebuggerUrl } = await fetchJson<{ webSocketDebuggerUrl: string }>(`${cdpUrl}/json/version`);
  const socket = new WebSocket(webSocketDebuggerUrl);
  const pending = new Map<number, (message: Message) => void>();
  let onEvent = (_message: Message) => {};
  let nextId = 0;
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.close();
      reject(new Error('CDP connection timed out'));
    }, 10000);
    socket.addEventListener(
      'open',
      () => {
        clearTimeout(timeout);
        resolve();
      },
      { once: true },
    );
    socket.addEventListener(
      'error',
      () => {
        clearTimeout(timeout);
        reject(new Error('CDP connection failed'));
      },
      { once: true },
    );
  });
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data)) as Message;
    if (message.id === undefined) onEvent(message);
    else pending.get(message.id)?.(message);
  });
  socket.addEventListener('close', () => {
    for (const settle of pending.values()) settle({ error: { message: 'CDP disconnected' } });
  });
  return {
    onEvent(handler: (message: Message) => void) {
      onEvent = handler;
    },
    close: () => socket.close(),
    send<T = unknown>(method: string, params: object = {}, sessionId?: string): Promise<T> {
      return new Promise((resolve, reject) => {
        if (socket.readyState !== WebSocket.OPEN) {
          reject(new Error('CDP disconnected'));
          return;
        }
        const id = ++nextId;
        const timeout = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`${method} timed out`));
        }, 10000);
        pending.set(id, (message) => {
          clearTimeout(timeout);
          pending.delete(id);
          if (message.error) reject(new Error(`${method}: ${message.error.message}`));
          else resolve(message.result as T);
        });
        socket.send(JSON.stringify({ id, method, params, sessionId }));
      });
    },
  };
}

type Point = { x: number; y: number };
type Snapshot = { controls: string[]; overlay: boolean; error?: string; unmocked: unknown[] };

// This function runs in the story document. Pass its pure helpers explicitly
// because Runtime.evaluate has no access to module scope.
function inspect(
  makeSignature: typeof signature,
  destructive: typeof isDestructive,
  readUnmocked: typeof readUnmockedApiCalls,
  includeDestructive: boolean,
  target?: string,
): Point | Snapshot | null {
  const selector = [
    'button',
    'a[href]',
    'summary',
    'select',
    'input[type=checkbox]',
    'input[type=radio]',
    ...['button', 'menuitem', 'tab', 'switch', 'checkbox', 'option', 'link'].map((role) => `[role~="${role}"]`),
  ].join(',');
  const controls: string[] = [];
  const matches: HTMLElement[] = [];
  const overlaySelector = 'dialog[open], [role="dialog"], [role="menu"], [role="listbox"], [aria-modal="true"]';
  const overlay = Array.from(document.querySelectorAll(overlaySelector)).some((el) =>
    el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
  );

  function hit(element: HTMLElement): Point | null {
    if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return null;
    const width = Math.min(innerWidth, visualViewport?.width ?? innerWidth);
    const height = Math.min(innerHeight, visualViewport?.height ?? innerHeight);
    for (const rect of element.getClientRects()) {
      const left = Math.max(0, rect.left);
      const right = Math.min(width, rect.right);
      const top = Math.max(0, rect.top);
      const bottom = Math.min(height, rect.bottom);
      if (left >= right || top >= bottom) continue;
      for (const fraction of [0.5, 0.2, 0.8]) {
        const x = left + (right - left) * fraction;
        const y = top + (bottom - top) * 0.5;
        const topmost = document.elementFromPoint(x, y);
        if (topmost && element.contains(topmost) && topmost.closest(selector) === element) return { x, y };
      }
    }
    return null;
  }

  for (const el of document.querySelectorAll(selector)) {
    if (!(el instanceof HTMLElement) || el.closest(':disabled,[aria-disabled=true],[inert],[aria-hidden=true]'))
      continue;
    const anchor = el.closest('a[href]');
    if (anchor instanceof HTMLAnchorElement) {
      const href = anchor.getAttribute('href')?.trim() ?? '';
      if (!href || /^[a-z][a-z\d+.-]*:|^\/\//i.test(href) || new URL(anchor.href).origin !== location.origin) continue;
      if (anchor.download || (anchor.target && anchor.target !== '_self')) continue;
    }
    // biome-ignore lint/performance/useDomNodeTextContent: Use visible text for control names.
    const text = el.innerText;
    const referenced = el
      .getAttribute('aria-labelledby')
      ?.split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ')
      .trim();
    const labels =
      el instanceof HTMLInputElement || el instanceof HTMLSelectElement
        ? [...(el.labels ?? [])].map((label) => label.textContent).join(' ')
        : '';
    const name =
      referenced || el.getAttribute('aria-label') || labels || text || el.title || el.querySelector('img')?.alt || '';
    if (!includeDestructive && destructive(`${name} ${text} ${el.title}`)) continue;
    const role =
      el.getAttribute('role')?.split(/\s+/)[0] ??
      ({ a: 'link', input: el.getAttribute('type'), button: 'button', select: 'combobox' }[el.localName] ||
        el.localName);
    const path = [];
    for (let node: HTMLElement | null = el; node && node !== document.body; node = node.parentElement) {
      if (node.id === 'storybook-root') break;
      let index = 1;
      for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (sibling.localName === node.localName) index++;
      }
      path.unshift(`${node.localName}:${index}`);
    }
    const key = makeSignature(role, name, path.length > 6 ? `…/${path.slice(-6).join('/')}` : path.join('/'));
    if (!hit(el)) continue;
    controls.push(key);
    matches.push(el);
  }
  // Distinguish controls whose nearest six ancestry segments are identical.
  const occurrences = new Map<string, number>();
  const counts = new Map<string, number>();
  for (const key of controls) counts.set(key, (counts.get(key) ?? 0) + 1);
  const keys = controls.map((key) => {
    const count = counts.get(key);
    if (count === 1) return key;
    const occurrence = (occurrences.get(key) ?? 0) + 1;
    occurrences.set(key, occurrence);
    return `${key} [${occurrence}/${count}]`;
  });
  if (target !== undefined) {
    const element = matches[keys.indexOf(target)];
    if (!element) return null;
    element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    return hit(element);
  }
  const error = document.body?.classList.contains('sb-show-errordisplay')
    ? document.querySelector('#error-message, .sb-errordisplay')?.textContent?.trim() || 'Storybook error display'
    : undefined;
  const unmocked = readUnmocked(
    window as Window & { __MATRIX_STORYBOOK_UNMOCKED__?: unknown; __COWBOY_STORYBOOK_UNMOCKED__?: unknown },
  );
  return { controls: keys, overlay, error, unmocked };
}

type Cdp = Awaited<ReturnType<typeof connect>>;
type RemoteValue = { value?: unknown; description?: string; unserializableValue?: string };
type Result = {
  story: string;
  device: Device;
  actions: number;
  exercised: string[];
  remaining: number;
  findings: Finding[];
};

function show(value: unknown): string {
  return typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value));
}

function installGuards() {
  window.open = () => null;
  for (const event of ['click', 'auxclick']) {
    window.addEventListener(
      event,
      (ev) => {
        const anchor = ev.composedPath().find((item) => item instanceof HTMLAnchorElement);
        if (
          anchor &&
          ((anchor.target && anchor.target !== '_self') || anchor.download || !!document.querySelector('base[target]'))
        ) {
          ev.preventDefault();
        }
      },
      true,
    );
  }
  // The Navigation API also covers script-initiated loads and form submissions.
  const navigation = (window as Window & { navigation?: EventTarget }).navigation;
  navigation?.addEventListener('navigate', (event) => {
    const { destination, canIntercept, hashChange } = event as Event & {
      destination: { url: string; sameDocument: boolean };
      canIntercept: boolean;
      hashChange: boolean;
    };
    if (!canIntercept && !hashChange && !destination.sameDocument) event.preventDefault();
  });
  // Network WebSocket handshakes do not go through Fetch interception.
  window.WebSocket = new Proxy(WebSocket, {
    construct(_socket, [url]) {
      throw new Error(`Blocked Storybook WebSocket: ${url}`);
    },
  });
  window.addEventListener('unhandledrejection', ({ reason }) => {
    console.error('[explore:unhandledrejection]', reason);
  });
}

async function explore(
  cdp: Cdp,
  origin: string,
  story: string,
  device: Device,
  maxActions: number,
  destructive: boolean,
): Promise<Result> {
  const { spec, ...metrics } = devices[device];
  const url = new URL('/iframe.html', origin);
  url.search = new URLSearchParams({ id: story, viewMode: 'story', sbr: spec }).toString();
  const { browserContextId } = await cdp.send<{ browserContextId: string }>('Target.createBrowserContext', {
    disposeOnDetach: true,
  });
  const signals: Signal[] = [];
  const findings: Finding[] = [];
  const exercised = new Set<string>();
  const queue: string[][] = [];
  const scheduled = new Set<string>();
  let actions = 0;

  try {
    const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', {
      browserContextId,
      url: 'about:blank',
    });
    const { sessionId } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
    const send = <T = unknown>(method: string, params?: object) => cdp.send<T>(method, params, sessionId);
    let interceptionError: Error | undefined;
    function handle(method: string, params: object) {
      void send(method, params).catch((error: Error) => {
        interceptionError = error;
      });
    }
    cdp.onEvent((message) => {
      if (message.sessionId !== sessionId) return;
      switch (message.method) {
        case 'Fetch.requestPaused': {
          const { requestId, request, resourceType, responseStatusCode, responseStatusText, responseHeaders } =
            message.params as {
              requestId: string;
              request: { method: string; url: string };
              resourceType: string;
              responseStatusCode?: number;
              responseStatusText?: string;
              responseHeaders?: { name: string; value: string }[];
            };
          if (responseStatusCode !== undefined) {
            // A document sandbox blocks target=_blank, form popups, and downloads,
            // including popup paths that never call window.open.
            handle('Fetch.continueResponse', {
              requestId,
              responseCode: responseStatusCode,
              responsePhrase: responseStatusText || undefined,
              responseHeaders: [
                ...(responseHeaders ?? []),
                {
                  name: 'Content-Security-Policy',
                  value: "sandbox allow-same-origin allow-scripts allow-forms; worker-src 'none'",
                },
              ],
            });
            break;
          }
          const allowed =
            new URL(request.url).origin === origin &&
            ['GET', 'HEAD'].includes(request.method) &&
            (resourceType !== 'Document' || request.url === url.href);
          if (!allowed && resourceType !== 'Document') {
            signals.push({ kind: 'blocked request', message: `Blocked request: ${request.method} ${request.url}` });
          }
          if (allowed) {
            handle('Fetch.continueRequest', {
              requestId,
              ...(resourceType === 'Document' ? { interceptResponse: true } : {}),
            });
          } else handle('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
          break;
        }
        case 'Page.javascriptDialogOpening':
          handle('Page.handleJavaScriptDialog', { accept: false });
          break;
        case 'Runtime.exceptionThrown': {
          const { exceptionDetails } = message.params as {
            exceptionDetails: { text: string; exception?: RemoteValue };
          };
          signals.push({
            kind: 'exception',
            message: exceptionDetails.exception?.description ?? exceptionDetails.text,
          });
          break;
        }
        case 'Runtime.consoleAPICalled': {
          const { type, args } = message.params as { type: string; args: RemoteValue[] };
          if (type !== 'error') break;
          const rejection = args[0]?.value === '[explore:unhandledrejection]';
          const text = (rejection ? args.slice(1) : args)
            .map((arg) => show(arg.value ?? arg.description ?? arg.unserializableValue))
            .join(' ');
          signals.push({
            kind: rejection ? 'unhandled rejection' : 'console.error',
            message: text || 'console.error()',
          });
          break;
        }
      }
    });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Network.setBypassServiceWorker', { bypass: true });
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await send('Emulation.setDeviceMetricsOverride', metrics);
    await send('Emulation.setTouchEmulationEnabled', {
      enabled: metrics.mobile,
      ...(metrics.mobile ? { maxTouchPoints: 5 } : {}),
    });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${installGuards})()` });

    async function evaluate<T>(expression: string): Promise<T> {
      const response = await send<{ result: RemoteValue; exceptionDetails?: { text: string } }>('Runtime.evaluate', {
        expression,
        returnByValue: true,
      });
      if (response.exceptionDetails) throw new Error(response.result.description ?? response.exceptionDetails.text);
      return response.result.value as T;
    }
    function inspectPage<T>(key?: string) {
      return evaluate<T>(
        `(${inspect})(${signature}, ${isDestructive}, ${readUnmockedApiCalls}, ${destructive}, ${JSON.stringify(key)})`,
      );
    }

    let seenUnmocked = new Set<string>();
    const reported = new Set<string>();
    function collect(snapshot: Snapshot, path: string[]) {
      if (interceptionError) throw interceptionError;
      if (snapshot.error) signals.push({ kind: 'Storybook error display', message: snapshot.error });
      for (const entry of snapshot.unmocked) {
        const message = `Unmocked API: ${show(entry)}`;
        if (!seenUnmocked.has(message)) signals.push({ kind: 'unmocked API', message });
        seenUnmocked.add(message);
      }
      const found = signals.length > 0;
      for (const signal of signals.splice(0)) {
        const key = JSON.stringify([signal, path]);
        if (reported.has(key)) continue;
        reported.add(key);
        findings.push({ ...signal, story, device, path });
      }
      return found;
    }

    async function dismissOverlay(path: string[]) {
      for (const type of ['keyDown', 'keyUp']) {
        await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      }
      await Bun.sleep(idleMs);
      collect(await inspectPage<Snapshot>(), [...path, 'Escape']);
    }

    let active: string[] | undefined;
    let snapshot: Snapshot;
    let sinceReload = 0;
    async function reload() {
      if (sinceReload) {
        await evaluate('sessionStorage.clear()');
        await send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' });
      }
      signals.length = 0;
      seenUnmocked = new Set();
      const { errorText } = await send<{ errorText?: string }>('Page.navigate', { url: url.href }).catch((error) => {
        throw interceptionError ?? error;
      });
      if (errorText) throw new Error(`Could not open story: ${errorText}`);
      const deadline = Date.now() + 15000;
      while (
        !(await evaluate<boolean>(`document.body?.classList.contains('sb-show-errordisplay') ||
        !!document.querySelector('#storybook-root')?.childNodes.length`))
      ) {
        if (Date.now() >= deadline) throw new Error('Timed out waiting for Storybook to render');
        await Bun.sleep(100);
      }
      await Bun.sleep(idleMs);
      snapshot = await inspectPage<Snapshot>();
      active = [];
      sinceReload = 0;
      collect(snapshot, active);
      if (snapshot.error) await dismissOverlay(active);
      return snapshot;
    }

    async function activate(key: string, path: string[]) {
      const point = await inspectPage<Point | null>(key);
      if (!point) return false;
      actions++;
      sinceReload++;
      exercised.add(key);
      if (metrics.mobile) {
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
        for (const type of ['mousePressed', 'mouseReleased']) {
          await send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point });
        }
      }
      await Bun.sleep(idleMs);
      snapshot = await inspectPage<Snapshot>();
      if (collect(snapshot, path)) {
        await dismissOverlay(path);
        active = undefined;
        if (snapshot.error) await reload();
        return false;
      }
      active = path;
      return true;
    }

    function enqueue(controls: string[], path: string[]) {
      let added = 0;
      for (const key of controls) {
        if (scheduled.has(key)) continue;
        scheduled.add(key);
        queue.push([...path, key]);
        added++;
      }
      return added;
    }

    const initial = await reload();
    if (!initial.error) enqueue(initial.controls, []);
    let cursor = 0;
    while (cursor < queue.length && actions < maxActions) {
      const path = queue[cursor]!;
      const parent = path.slice(0, -1);
      if (JSON.stringify(active) !== JSON.stringify(parent) || sinceReload >= reloadInterval) {
        if (parent.length + 1 > maxActions - actions) break;
        if ((await reload()).error) break;
        for (const [index, key] of parent.entries()) {
          if (!(await activate(key, parent.slice(0, index + 1)))) break;
        }
      }
      cursor++;
      if (JSON.stringify(active) !== JSON.stringify(parent)) continue;
      const before = new Set(snapshot!.controls);
      if (await activate(path[path.length - 1]!, path)) {
        const added = enqueue(
          snapshot!.controls.filter((key) => !before.has(key)),
          path,
        );
        if (!added && snapshot!.overlay) {
          await dismissOverlay(path);
          active = undefined;
        }
      }
    }
    return { story, device, actions, exercised: [...exercised], remaining: queue.length - cursor, findings };
  } finally {
    cdp.onEvent(() => {});
    await cdp.send('Target.disposeBrowserContext', { browserContextId });
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      storybook: { type: 'string' },
      story: { type: 'string' },
      title: { type: 'string' },
      devices: { type: 'string', default: 'iphone17,desktop' },
      'max-actions': { type: 'string', default: '120' },
      'include-destructive': { type: 'boolean', default: false },
      json: { type: 'string' },
    },
  });
  if (!values.storybook || !!values.story === !!values.title) {
    throw new Error('Usage: bun tools/explore.ts --storybook <https origin> (--story <id,...> | --title <prefix>)');
  }
  const url = new URL(values.storybook);
  if (url.protocol !== 'https:' || url.href !== `${url.origin}/`)
    throw new Error('--storybook must be an HTTPS origin');
  const selected = [...new Set(values.devices.split(','))];
  if (selected.some((key) => !Object.hasOwn(devices, key))) throw new Error('--devices accepts iphone17,desktop');
  const maxActions = Number(values['max-actions']);
  if (!Number.isSafeInteger(maxActions) || maxActions < 1) throw new Error('--max-actions must be a positive integer');

  const { entries } = await fetchJson<{ entries: Record<string, { type: string; id: string; title: string }> }>(
    `${url.origin}/index.json`,
    { redirect: 'error' },
  );
  const index = Object.values(entries).filter((entry) => entry.type === 'story');
  const stories = values.story
    ? [...new Set(values.story.split(',').map((id) => id.trim()))]
    : index.filter((entry) => entry.title.startsWith(values.title!)).map((entry) => entry.id);
  if (!stories.length) throw new Error('No stories matched');
  for (const id of stories) {
    if (!index.some((entry) => entry.id === id)) throw new Error(`Unknown story: ${id}`);
  }
  const results: Result[] = [];
  for (const story of stories) {
    for (const device of selected as Device[]) {
      const cdp = await connect();
      try {
        const result = await explore(cdp, url.origin, story, device, maxActions, values['include-destructive']);
        results.push(result);
        console.log(
          `${story} [${device}] ${result.exercised.length} unique controls, ${result.actions} activations, ${result.findings.length} findings` +
            (result.remaining ? `, ${result.remaining} queued paths untested` : ''),
        );
      } finally {
        cdp.close();
      }
    }
  }
  const groups = groupFindings(results.flatMap((result) => result.findings));
  for (const { shortest, count } of groups) {
    console.log(
      `\n${shortest.message} (${count})\n  ${shortest.story} [${shortest.device}] ${shortest.path.join(' → ') || '(initial render)'}`,
    );
  }
  if (values.json)
    await Bun.write(values.json, `${JSON.stringify({ storybook: url.origin, results, groups }, null, 2)}\n`);
  return groups.length ? 1 : 0;
}

if (import.meta.main) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
  }
}
