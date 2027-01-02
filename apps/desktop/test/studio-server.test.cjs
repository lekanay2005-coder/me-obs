const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, writeFile, unlink, rmdir } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { startStudioServer } = require('../studio-server.cjs');

test('serves the studio shell and static assets on loopback', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lumacast-test-'));
  let server;
  try {
    await writeFile(join(root, 'index.html'), '<title>Studio</title>');
    await writeFile(join(root, 'worklet.js'), '/* worklet */');
    server = await startStudioServer(root, 0);
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.match(await (await fetch(base)).text(), /Studio/);
    assert.match(await (await fetch(`${base}/worklet.js`)).text(), /worklet/);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await unlink(join(root, 'index.html')).catch(() => {});
    await unlink(join(root, 'worklet.js')).catch(() => {});
    await rmdir(root);
  }
});
