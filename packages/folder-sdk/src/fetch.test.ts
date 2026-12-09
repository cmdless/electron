import assert from 'node:assert/strict';
import net from 'node:net';
import { test } from 'node:test';
import { reach } from './fetch.js';

test("a server that can't be reached says why", async () => {
  // a port nothing listens on any more
  const server = net.createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise(resolve => server.close(resolve));
  await assert.rejects(reach(`http://127.0.0.1:${port}/`), /^Error: couldn't reach 127\.0\.0\.1:\d+: .*ECONNREFUSED/);
});

test('an abort is left as it is', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(reach('http://127.0.0.1:9/', { signal: controller.signal }), { name: 'AbortError' });
});
