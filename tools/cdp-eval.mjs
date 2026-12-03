// Ad-hoc CDP probe against Hawk's anonymous Chrome (127.0.0.1:9222).
// usage: node tools/cdp-eval.mjs <url> <expression> [waitMs]
const [url, expr, wait = '2500'] = process.argv.slice(2);
const cdp = process.env.CDP_URL ?? 'http://127.0.0.1:9222';
const t = await (await fetch(`${cdp}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const pend = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) {
    pend.get(m.id)(m);
    pend.delete(m.id);
  } else if (m.method === 'Runtime.consoleAPICalled' && process.env.CONSOLE) {
    console.error('console:', m.params.args.map((a) => a.value ?? a.description).join(' '));
  } else if (m.method === 'Runtime.exceptionThrown') {
    console.error('EXC:', m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  }
});
const send = (method, params = {}) =>
  new Promise((r) => {
    const i = ++id;
    pend.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url });
await new Promise((r) => setTimeout(r, Number(wait)));
const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
console.log(JSON.stringify(res.result?.result?.value ?? res.result, null, 1));
ws.close();
await fetch(`${cdp}/json/close/${t.id}`);
