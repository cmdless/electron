import assert from 'node:assert/strict';
import net from 'node:net';
import { test } from 'node:test';
import { fetchFailure } from './oauth.js';

test("a failed fetch says why, not just that it failed", async () => {
  // a port nothing listens on any more
  const server = net.createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise(resolve => server.close(resolve));
  const failed = await fetch(`http://127.0.0.1:${port}/`).catch((error: unknown) => error);
  assert.match(fetchFailure(failed), /ECONNREFUSED/);
  const unknown = await fetch('http://cmdless-no-such-host.invalid/').catch((error: unknown) => error);
  assert.match(fetchFailure(unknown), /ENOTFOUND|EAI_AGAIN/);
});

test('every address tried is said', () => {
  const tries = new AggregateError([
    Object.assign(new Error('connect ETIMEDOUT 1.2.3.4:443'), { code: 'ETIMEDOUT' }),
    Object.assign(new Error('connect ENETUNREACH ::1:443'), { code: 'ENETUNREACH' }),
  ]);
  assert.equal(fetchFailure(new TypeError('fetch failed', { cause: tries })), 'connect ETIMEDOUT 1.2.3.4:443; connect ENETUNREACH ::1:443');
});
