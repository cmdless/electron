import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { needsSignIn } from '@cmdless/folder-sdk';
import type { Files } from '@cmdless/folder-sdk';
import { createWebSocket } from '@cmdless/rpc-sdk/ws';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import type { TunnelConnection } from '../client.js';
import { ACCEPTED, DEFAULT_HEARTBEAT_SECONDS, REFUSED, tunnelPath } from '../tunnels.js';
import type { Hello, TunnelAdvertisement } from '../tunnels.js';
import { quickTunnel } from './quick.js';
import type { TunnelProcess } from './quick.js';

export type TunnelHostOptions<Info> = {
  // where it advertises itself
  files: Files;
  deviceId: string;
  name: string;
  // what it says about itself, for the others to read
  info?: Info;
  // how often the advertisement is rewritten while nothing changes
  heartbeatSeconds?: number;
  // each connection whose token was right - a JSON-RPC connection to serve
  // a protocol on
  accept: (connection: TunnelConnection) => void;
  // something failing that it's waiting out - undefined once it's caught up
  onError?: (reason: string | undefined) => void;
  // something failing that only a person can get past (a sign-in, say):
  // the host has stopped
  onStopped?: (reason: string) => void;
  // which failures those are - folder-sdk's needsSignIn unless it's given
  needsPerson?: (error: unknown) => boolean;
  // what reaches the local server from outside: a Cloudflare quick tunnel
  // unless it's given
  tunnel?: (localUrl: string) => Promise<TunnelProcess>;
};

export type TunnelHost = {
  readonly deviceId: string;
  // its tunnel's address now, if it's up
  readonly url: string | undefined;
  // ends it: the tunnel, every connection, and its advertisement
  stop(): Promise<void>;
};

// how long a connection gets to say its token
const HELLO_TIMEOUT_MS = 10_000;
// how often an open connection's pinged - Cloudflare closes a WebSocket
// that's said nothing for 100 seconds
const KEEPALIVE_MS = 30_000;
// how long a tunnel that went down waits before the next - doubling up to
// the most, each time one fails before it's up
const RESTART_MS = 5_000;
const MOST_RESTART_MS = 300_000;
// the biggest message a connection may send
const MOST_PAYLOAD = 4 * 1024 * 1024;

const reasonOf = (error: unknown) => String((error as Error)?.message ?? error);
const digest = (text: string) => createHash('sha256').update(text).digest();

// A host others reach through a tunnel: a WebSocket server on this machine
// only, a tunnel to it kept up, and its address and a token advertised in
// the files. Each new tunnel has a new address and a new token; a
// connection has to send the token first, and anything else is closed.
export function createTunnelHost<Info>(options: TunnelHostOptions<Info>): TunnelHost {
  const { files, deviceId } = options;
  const needsPerson = options.needsPerson ?? needsSignIn;
  const heartbeatSeconds = options.heartbeatSeconds ?? DEFAULT_HEARTBEAT_SECONDS;
  const startTunnel = options.tunnel ?? quickTunnel;
  let running = true;
  // the tunnel that's up, and the token for it
  let current: { url: string; token: string } | undefined;
  let tunnel: TunnelProcess | undefined;
  let restart: ReturnType<typeof setTimeout> | undefined;
  let restartMs = RESTART_MS;

  const failed = (error: unknown) => {
    if (!running) return;
    if (needsPerson(error)) {
      void stop();
      options.onStopped?.(reasonOf(error));
      return;
    }
    options.onError?.(reasonOf(error));
  };

  // presence: one write at a time, always of this host as it is then
  const advertisement = (): TunnelAdvertisement<Info> => ({
    version: 1,
    deviceId,
    name: options.name,
    updatedAt: new Date().toISOString(),
    heartbeatSeconds,
    online: !!current,
    ...current,
    info: options.info as Info,
  });
  let publishing: Promise<void> = Promise.resolve();
  const publish = () => {
    publishing = publishing.catch(() => { }).then(() => running ? files.write(tunnelPath(deviceId), JSON.stringify(advertisement(), null, 2)) : undefined);
    return publishing;
  };
  const heartbeat = setInterval(() => { publish().catch(failed); }, heartbeatSeconds * 1000);

  // the token, checked without saying how much of it was right
  const rightToken = (hello: unknown) => {
    const token = (hello as Hello)?.token;
    return !!current && typeof token === 'string' && timingSafeEqual(digest(token), digest(current.token));
  };

  // anything that isn't a WebSocket gets nothing: the address is public,
  // and found by whoever's watching for new ones
  const server = createServer((_, response) => { response.writeHead(404).end(); });
  const sockets = new Set<WebSocket>();
  const wss = new WebSocketServer({ server, maxPayload: MOST_PAYLOAD });
  wss.on('connection', socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.terminate());
    const timer = setTimeout(() => socket.terminate(), HELLO_TIMEOUT_MS);
    socket.once('message', data => {
      clearTimeout(timer);
      let hello: unknown;
      try { hello = JSON.parse(String(data)); } catch { }
      if (!rightToken(hello)) {
        socket.send(REFUSED);
        return void socket.close();
      }
      socket.send(ACCEPTED);
      try {
        options.accept(createWebSocket(socket));
      } catch (error) {
        console.error('tunnel-sdk: accepting a connection failed:', error);
        socket.close();
      }
    });
  });
  const keepAlive = setInterval(() => { for (const socket of sockets) socket.ping(); }, KEEPALIVE_MS);

  // a tunnel to the server, and another whenever it goes down
  async function openTunnel(localUrl: string) {
    if (!running) return;
    let opened: TunnelProcess | undefined;
    try {
      opened = tunnel = await startTunnel(localUrl);
      if (!running) return opened.stop();
      opened.onExit(reason => {
        if (tunnel !== opened || !running) return;
        tunnel = current = undefined;
        options.onError?.(`the tunnel went down: ${reason}`);
        publish().catch(failed);
        again(localUrl);
      });
      const url = await opened.ready;
      if (tunnel !== opened || !running) return;
      current = { url: url.replace(/^http/, 'ws'), token: randomBytes(32).toString('base64url') };
      restartMs = RESTART_MS;
    } catch (error) {
      // one that went down by itself has said so, and is coming back already
      if (!running || tunnel !== opened) return;
      opened?.stop();
      tunnel = current = undefined;
      options.onError?.(`the tunnel didn't come up: ${reasonOf(error)}`);
      return again(localUrl);
    }
    publish().then(() => options.onError?.(undefined), failed);
  }
  const again = (localUrl: string) => {
    clearTimeout(restart);
    restart = setTimeout(() => void openTunnel(localUrl), restartMs);
    restartMs = Math.min(restartMs * 2, MOST_RESTART_MS);
  };

  server.on('error', failed);
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address() as AddressInfo;
    void openTunnel(`http://127.0.0.1:${port}`);
  });
  // written first, offline, so the others see it's coming
  publish().catch(failed);

  async function stop() {
    if (!running) return;
    running = false;
    clearInterval(heartbeat);
    clearInterval(keepAlive);
    clearTimeout(restart);
    tunnel?.stop();
    tunnel = current = undefined;
    for (const socket of sockets) socket.terminate();
    wss.close();
    server.close();
    await publishing.catch(() => { });
    await files.remove(tunnelPath(deviceId)).catch(() => { });
  }

  return {
    deviceId,
    get url() { return current?.url; },
    stop,
  };
}
