import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server.mjs';

const app = createApp(null);
app.listen(0, '127.0.0.1');
await once(app, 'listening');
const address = 'http://127.0.0.1:' + app.address().port;
const folder = await mkdtemp(join(tmpdir(), 'traceroom-browser-'));
const chrome = spawn(
  process.env.CHROME_BIN || 'google-chrome',
  [
    '--headless',
    '--disable-gpu',
    '--remote-debugging-port=0',
    '--user-data-dir=' + folder,
    'about:blank'
  ],
  { stdio: 'ignore' }
);
let ws;
let launchError;
chrome.on('error', (error) => {
  launchError = error;
});
try {
  let endpoint;
  for (let retry = 0; retry < 70; retry++) {
    if (launchError) {
      throw launchError;
    }
    try {
      const [port] = (await readFile(folder + '/DevToolsActivePort', 'utf8')).split('\n');
      endpoint = 'http://127.0.0.1:' + port;
      break;
    } catch {
      await delay(100);
    }
  }
  assert.ok(endpoint, 'Chrome is ready');
  const [page] = await (await fetch(endpoint + '/json/list')).json();
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  let id = 0;
  const errors = [];
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(msg.params.exceptionDetails.text);
    }
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  });
  async function send(method, params = {}) {
    const current = ++id;
    const reply = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Chrome timeout during ' + method)), 10000);
      pending.set(current, (message) => {
        clearTimeout(timeout);
        resolve(message);
      });
      ws.send(JSON.stringify({ id: current, method, params }));
    });
    if (reply.error) {
      throw new Error(JSON.stringify(reply.error));
    }
    return reply.result;
  }
  async function js(expression) {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(JSON.stringify(result.exceptionDetails));
    }
    return result.result.value;
  }
  async function until(expression) {
    for (let retry = 0; retry < 100; retry++) {
      if (await js(expression)) {
        return;
      }
      await delay(60);
    }
    throw new Error('Timed out waiting for ' + expression);
  }

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false
  });
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: folder });
  await send('Page.navigate', { url: address });
  await until("document.querySelectorAll('.case').length === 10");
  await js(
    "document.querySelector('#full-report').open=true; document.querySelector('#run').click()"
  );
  await until("document.querySelector('#status').textContent === 'Complete'");
  assert.equal(
    await js("document.querySelector('.result-heading').textContent"),
    'Database connection pool exhausted'
  );
  assert.equal(await js("document.querySelectorAll('#trace li').length"), 3);
  assert.match(await js("document.querySelector('#origin').textContent"), /Synthetic/);
  await js("document.querySelector('#cited-only').click()");
  assert.ok(await js("document.querySelectorAll('#evidence .source[hidden]').length > 0"));
  assert.ok(
    await js(
      "[...document.querySelectorAll('#evidence .source:not([hidden])')].every(node => node.classList.contains('cited'))"
    )
  );
  await js("document.querySelector('.citation').click()");
  assert.equal(await js('document.activeElement.id'), 'evidence-L1');
  await js("document.querySelector('#export').click()");
  let exportText;
  for (let retry = 0; retry < 30; retry++) {
    try {
      exportText = await readFile(folder + '/checkout-investigation.md', 'utf8');
      break;
    } catch {
      await delay(80);
    }
  }
  assert.match(exportText, /## Evidence/);
  assert.match(exportText, /Database connection acquisition timed out/);

  await js(
    "document.querySelector('[data-id=gateway]').click(); document.querySelector('#run').click()"
  );
  await until("document.querySelector('.result-heading')?.textContent.includes('insufficient')");
  await js("document.querySelector('[data-view=evaluate]').click()");
  await until("document.querySelectorAll('tbody tr').length === 10");
  assert.deepEqual(
    await js("[...document.querySelectorAll('.metric strong')].map(node => node.textContent)"),
    ['10/10', '10/10', '10/10', '3/10']
  );
  await js(
    "document.querySelector('#suite').value='challenge'; document.querySelector('#suite').dispatchEvent(new Event('change'))"
  );
  await until("document.querySelectorAll('tbody tr').length === 8");
  await js("document.querySelector('[data-view=investigate]').click()");
  const root = await send('DOM.getDocument');
  const fileNode = await send('DOM.querySelector', { nodeId: root.root.nodeId, selector: '#file' });
  await send('DOM.setFileInputFiles', {
    nodeId: fileNode.nodeId,
    files: [fileURLToPath(new URL('../examples/incident.json', import.meta.url))]
  });
  await until("document.querySelector('#incident-title').textContent.includes('Reservations')");
  assert.match(await js("document.querySelector('#origin').textContent"), /Imported/);
  assert.equal(await js("document.querySelector('#window').textContent"), '12:00–12:20 UTC');
  await js("document.querySelector('#run').click()");
  await until("document.querySelector('#status').textContent === 'Complete'");
  await js(
    "document.querySelector('#query').value='waiting for a database connection'; document.querySelector('#search').requestSubmit()"
  );
  await until("document.querySelectorAll('.hit').length === 3");
  await js("document.querySelector('.hit').click()");
  assert.ok((await js('document.activeElement.id')).startsWith('evidence-'));
  const logPath = join(folder, 'checkout.log');
  await writeFile(
    logPath,
    'Database connection acquisition timed out.\nCanary waiting for available connections.'
  );
  await send('DOM.setFileInputFiles', { nodeId: fileNode.nodeId, files: [logPath] });
  await until("document.querySelector('#incident-title').textContent === 'checkout.log'");
  assert.equal(await js("document.querySelector('#latency').hidden"), true);
  assert.equal(await js("document.querySelectorAll('#evidence .source').length"), 2);
  await js(
    "document.querySelector('#ask').value='What happened in R1?'; document.querySelector('#ask-form').requestSubmit()"
  );
  await until("document.querySelector('.bubble .citation')");
  await js("document.querySelector('.bubble .citation').click()");
  assert.equal(await js('document.activeElement.id'), 'evidence-R1');
  await js(
    "document.querySelector('#ask').value='Explain that record'; document.querySelector('#ask-form').requestSubmit()"
  );
  await until(
    "document.querySelectorAll('.bubble.user').length===2 && !document.querySelector('#ask').readOnly"
  );
  const largePath = join(folder, 'large.log');
  await writeFile(
    largePath,
    Array.from({ length: 5000 }, (_, index) =>
      index === 2345 ? 'FATAL disk failure' : 'INFO request ' + index + ' served'
    ).join('\n')
  );
  await js("document.querySelector('#append').checked=false");
  await send('DOM.setFileInputFiles', { nodeId: fileNode.nodeId, files: [largePath] });
  await until("document.querySelector('#incident-title').textContent === 'large.log'");
  assert.match(await js("document.querySelector('#import-status').textContent"), /left out/);
  assert.match(await js("document.querySelector('#evidence').textContent"), /line 2346.*disk failure/);
  await js(
    "document.querySelector('[data-id=checkout]').click(); document.querySelector('#latency').open=true"
  );
  assert.equal(await js("document.querySelectorAll('.bubble.user').length"), 0);
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true
  });
  await js("document.querySelector('[data-view=investigate]').click()");
  await until(
    "document.documentElement.scrollWidth === 390 && document.querySelector('canvas').width > 0"
  );
  const inlineCode = await js(`[...document.querySelectorAll('*')].some(element =>
    (element.tagName === 'SCRIPT' && (!element.src || element.textContent.trim())) ||
    element.tagName === 'STYLE' || [...element.attributes].some(attribute =>
      attribute.name === 'style' || /^on/i.test(attribute.name) || /^javascript:/i.test(attribute.value)))`);
  assert.equal(inlineCode, false, 'The workspace loads scripts and styles from external files.');
  assert.deepEqual(errors, []);
  assert.equal(
    (await fetch(address + '/api/investigate?case=wrong', { method: 'POST' })).status,
    400
  );
  assert.equal(
    (await fetch(address + '/api/investigate?case=checkout&mode=llm', { method: 'POST' })).status,
    400
  );
  console.log(
    'PASS desktop and mobile layout, streamed trace, citation focus, Markdown export, abstention, evaluation, API errors'
  );
} finally {
  ws?.close();
  if (chrome.exitCode === null && !launchError && !chrome.signalCode) {
    const stopped = once(chrome, 'exit');
    chrome.kill();
    await stopped;
  }
  await new Promise((resolve) => app.close(resolve));
  await rm(folder, { recursive: true, force: true, maxRetries: 3 });
}
