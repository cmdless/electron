import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryFiles } from '@cmdless/folder-sdk';
import { createTunnelClient, createTunnelHost } from '@cmdless/tunnel-sdk/node';
import type { TunnelProcess } from '@cmdless/tunnel-sdk/node';
import { tabProtocol, TRAY_APP, trayClient } from './browser/index.js';
import type { Choices, Chosen, Tray } from './browser/index.js';

// a tunnel that's the local server itself - what's past it is Cloudflare's
const tunnel = async (localUrl: string): Promise<TunnelProcess> => ({ ready: Promise.resolve(localUrl), onExit: () => { }, stop: () => { } });

test('a tab sees the trays, asks one what can be done, and submits a choice', async () => {
  const files = memoryFiles();
  const submitted: { user: string; url: string; chosen: Chosen }[] = [];
  const tray = createTunnelHost({
    files, deviceId: 'pats-mac', name: 'pat', info: { app: TRAY_APP, user: 'pat' }, tunnel,
    accept: connection => tabProtocol.accept(server => {
      server.onRequest.choices(({ url }): { choices: Choices } => ({ choices: url.includes('/pull/') ? { action: ['notify', 'approve'] } : { environment: ['prod'], action: ['notify', 'approve'] } }));
      server.onRequest.submit(request => { submitted.push(request); });
    })(connection).listen(),
  });
  // something else in the same folder isn't a tray
  const other = createTunnelHost({ files, deviceId: 'other', name: 'other', info: { app: 'something-else' }, tunnel, accept: () => { } });
  const tunnels = createTunnelClient<unknown>(files);
  const client = trayClient(tunnels, { user: 'Sam Doe' });
  try {
    const trays = await new Promise<Tray[]>(resolve => {
      const look = (trays: Tray[]) => { if (trays.length) { stop(); resolve(trays); } };
      const stop = client.onTrays(look);
      look(client.trays());
    });
    assert.deepEqual(trays, [{ deviceId: 'pats-mac', user: 'pat' }]);

    const connection = await client.connect('pats-mac');
    assert.deepEqual(connection.tray, { deviceId: 'pats-mac', user: 'pat' });
    const run = 'https://github.com/acme/app/actions/runs/1';
    assert.deepEqual(await connection.choices(run), { environment: ['prod'], action: ['notify', 'approve'] });
    await connection.submit(run, { environment: 'prod', action: 'notify' });
    assert.deepEqual(submitted, [{ user: 'Sam Doe', url: run, chosen: { environment: 'prod', action: 'notify' } }]);
    connection.close();

    await assert.rejects(client.connect('other'), /isn't a tray/);
  } finally {
    tunnels.stop();
    await Promise.all([tray.stop(), other.stop()]);
  }
});
