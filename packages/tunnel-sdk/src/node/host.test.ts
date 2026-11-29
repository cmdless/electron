import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryFiles } from '@cmdless/folder-sdk';
import type { Files } from '@cmdless/folder-sdk';
import { defineProtocol } from '@cmdless/rpc-sdk';
import { createTunnelClient, createTunnelHost, tunnelPath } from './index.js';
import type { TunnelAdvertisement, TunnelClient, TunnelDevice, TunnelHost, TunnelProcess } from './index.js';

const echo = defineProtocol(({ side, request }) => ({
  name: 'echo',
  version: 1,
  clientToServer: side({ requests: { say: request<string, string>('say') } }),
}));

// a tunnel that's the local server itself - what's past it is Cloudflare's
// to carry, and the host never sees it. Each can be taken down, as
// cloudflared going away would.
function fakeTunnels() {
  const opened: { localUrl: string; exit(reason: string): void; stopped: boolean }[] = [];
  const tunnel = async (localUrl: string): Promise<TunnelProcess> => {
    const listeners: ((reason: string) => void)[] = [];
    const one = { localUrl, stopped: false, exit: (reason: string) => listeners.forEach(listener => listener(reason)) };
    opened.push(one);
    return { ready: Promise.resolve(localUrl), onExit: listener => void listeners.push(listener), stop: () => { one.stopped = true; } };
  };
  return { opened, tunnel };
}

const until = <T>(client: TunnelClient<T>, check: (devices: Record<string, TunnelDevice<T>>) => boolean) =>
  new Promise<void>(resolve => {
    const look = (devices: Record<string, TunnelDevice<T>>) => { if (check(devices)) { stop(); resolve(); } };
    const stop = client.onDevices(look);
    look(client.devices);
  });

const advertised = async (files: Files, deviceId: string) => JSON.parse(await files.read(tunnelPath(deviceId))) as TunnelAdvertisement;

async function withHost(run: (parts: { files: Files; host: TunnelHost; client: TunnelClient<{ role: string }>; tunnels: ReturnType<typeof fakeTunnels> }) => Promise<void>) {
  const files = memoryFiles();
  const tunnels = fakeTunnels();
  const host = createTunnelHost({
    files, deviceId: 'tray', name: 'Pat', info: { role: 'tray' }, tunnel: tunnels.tunnel,
    accept: connection => echo.accept(server => { server.onRequest.say(text => `heard ${text}`); })(connection).listen(),
  });
  const client = createTunnelClient<{ role: string }>(files);
  try {
    await run({ files, host, client, tunnels });
  } finally {
    client.stop();
    await host.stop();
  }
}

test('a client sees a host and talks to it through its tunnel', async () => {
  await withHost(async ({ files, client }) => {
    await until(client, devices => !!devices.tray?.online);
    assert.deepEqual(Object.keys(client.devices.tray).sort(), ['info', 'name', 'online', 'updatedAt'], 'its address and token stay in the client');
    assert.deepEqual(client.devices.tray.info, { role: 'tray' });
    assert.match((await advertised(files, 'tray')).url!, /^ws:\/\/127\.0\.0\.1:\d+$/);

    const link = await client.connect('tray');
    const rpc = echo.createClient(link.connection);
    rpc.listen();
    await rpc.checkVersion();
    assert.equal(await rpc.request.say('hi'), 'heard hi');
    const closed = new Promise<void>(resolve => link.onClose(resolve));
    link.close();
    await closed;
  });
});

test('a wrong token is refused, and anything but a WebSocket gets nothing', async () => {
  await withHost(async ({ files, client }) => {
    await until(client, devices => !!devices.tray?.online);
    const real = await advertised(files, 'tray');
    const page = await fetch(real.url!.replace(/^ws/, 'http'));
    assert.equal(page.status, 404);
    assert.equal(await page.text(), '');

    // someone who found the address, with a token of their own
    await files.write(tunnelPath('tray'), JSON.stringify({ ...real, token: 'guessed' }));
    await assert.rejects(client.connect('tray'), /refused/);
  });
});

test('a tunnel that goes down comes back with a new address and token', { timeout: 20_000 }, async () => {
  await withHost(async ({ files, host, client, tunnels }) => {
    await until(client, devices => !!devices.tray?.online);
    const first = await advertised(files, 'tray');
    const before = await client.connect('tray');

    tunnels.opened[0].exit('cloudflared exited (SIGKILL)');
    assert.equal(host.url, undefined);
    await until(client, devices => devices.tray?.online === false);

    // it waits a little, then opens another
    await until(client, devices => !!devices.tray?.online);
    const second = await advertised(files, 'tray');
    assert.equal(tunnels.opened.length, 2);
    assert.notEqual(second.token, first.token);

    // the old token's no good now; a connection made with it stays
    const rpc = echo.createClient(before.connection);
    rpc.listen();
    assert.equal(await rpc.request.say('still'), 'heard still');
    await files.write(tunnelPath('tray'), JSON.stringify({ ...second, token: first.token }));
    await assert.rejects(client.connect('tray'), /refused/);
    await files.write(tunnelPath('tray'), JSON.stringify(second));
    const after = await client.connect('tray');
    after.close();
    before.close();
  });
});

test('a stopped host takes its tunnel and its advertisement with it', async () => {
  const files = memoryFiles();
  const tunnels = fakeTunnels();
  const host = createTunnelHost({ files, deviceId: 'tray', name: 'Pat', tunnel: tunnels.tunnel, accept: () => { } });
  const client = createTunnelClient(files);
  await until(client, devices => !!devices.tray?.online);
  await host.stop();
  await until(client, devices => !devices.tray);
  assert.equal(tunnels.opened[0].stopped, true);
  await assert.rejects(files.read(tunnelPath('tray')));
  client.stop();
});
