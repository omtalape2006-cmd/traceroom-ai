import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../server.mjs';

test('HEAD returns static file headers without a body', async () => {
  const app = createApp(null);
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  try {
    const base = 'http://127.0.0.1:' + app.address().port;
    const response = await fetch(base + '/', { method: 'HEAD' });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/html/);
    assert.equal(await response.text(), '');
    assert.equal((await fetch(base + '/missing', { method: 'HEAD' })).status, 404);
  } finally {
    app.closeAllConnections();
    await new Promise((resolve) => app.close(resolve));
  }
});
