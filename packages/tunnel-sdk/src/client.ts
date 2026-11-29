import { needsSignIn } from '@cmdless/folder-sdk';
import type { Files } from '@cmdless/folder-sdk';
import { createWebSocket } from '@cmdless/rpc-sdk/ws';
import { ACCEPTED, deviceOf, readAdvertisement, TUNNELS_FOLDER } from './tunnels.js';
import type { Hello, TunnelAdvertisement, TunnelDevice } from './tunnels.js';

// a JSON-RPC connection - any @cmdless/rpc-sdk protocol's client or server
// runs on it
export type TunnelConnection = ReturnType<typeof createWebSocket>;

// a connection to a host
export type TunnelLink = {
  deviceId: string;
  connection: TunnelConnection;
  // called once, when it's gone - closed by either side, or lost
  onClose(listener: () => void): void;
  close(): void;
};

export type TunnelClientOptions<Info> = {
  onDevices?: (devices: Record<string, TunnelDevice<Info>>) => void;
  // something failing that it's waiting out - undefined once it's caught up
  onError?: (reason: string | undefined) => void;
  // something failing that only a person can get past (a sign-in, say):
  // the client has stopped
  onStopped?: (reason: string) => void;
  // which failures those are - folder-sdk's needsSignIn unless it's given
  needsPerson?: (error: unknown) => boolean;
};

export type TunnelClient<Info> = {
  // the hosts, by device id
  readonly devices: Record<string, TunnelDevice<Info>>;
  onDevices(listener: (devices: Record<string, TunnelDevice<Info>>) => void): () => void;
  connect(deviceId: string, options?: { timeoutMs?: number }): Promise<TunnelLink>;
  stop(): void;
};

// the most often any host writes, so a missed heartbeat shows up in time
const ONLINE_CHECK_MS = 15_000;

const reasonOf = (error: unknown) => String((error as Error)?.message ?? error);

// The hosts in the files, kept up with, and connections to them through
// their tunnels - with the WebSocket this runs on (a browser's, or node's
// own). It's never seen itself: it only reads.
export function createTunnelClient<Info>(files: Files, options: TunnelClientOptions<Info> = {}): TunnelClient<Info> {
  const needsPerson = options.needsPerson ?? needsSignIn;
  const advertisements = new Map<string, TunnelAdvertisement<Info>>();
  let devices: Record<string, TunnelDevice<Info>> = {};
  const listeners = new Set<(devices: Record<string, TunnelDevice<Info>>) => void>();
  if (options.onDevices) listeners.add(options.onDevices);
  let running = true;

  const report = () => {
    devices = Object.fromEntries([...advertisements].map(([deviceId, advertisement]) => [deviceId, deviceOf(advertisement)]));
    for (const listener of listeners) listener(devices);
  };

  const failed = (error: unknown): 'stop' | 'retry' => {
    if (needsPerson(error)) {
      stop();
      options.onStopped?.(reasonOf(error));
      return 'stop';
    }
    options.onError?.(reasonOf(error));
    return 'retry';
  };

  const watch = files.watch(TUNNELS_FOLDER, async (changes, initial) => {
    if (initial) advertisements.clear();
    for (const { name, removed } of changes) {
      if (!name.endsWith('.json')) continue;
      const deviceId = name.slice(0, -'.json'.length);
      if (removed) {
        advertisements.delete(deviceId);
        continue;
      }
      try {
        const advertisement = await readAdvertisement<Info>(files, deviceId);
        if (advertisement) advertisements.set(deviceId, advertisement);
        else advertisements.delete(deviceId);
      } catch (error) {
        // one unreadable file doesn't stop the rest
        console.error(`tunnel-sdk: couldn't read ${name}:`, error);
      }
    }
    report();
    if (initial) options.onError?.(undefined);
  }, failed);
  // a host that stops writing goes quiet rather than offline
  const onlineCheck = setInterval(() => { if (advertisements.size) report(); }, ONLINE_CHECK_MS);

  function stop() {
    if (!running) return;
    running = false;
    watch.stop();
    clearInterval(onlineCheck);
    advertisements.clear();
    report();
  }

  return {
    get devices() { return devices; },
    onDevices(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async connect(deviceId, { timeoutMs = 20_000 } = {}) {
      if (!running) throw new Error('this client has stopped');
      // read again: a host that's restarted its tunnel since the last look
      // has a new address and token
      const advertisement = await readAdvertisement<Info>(files, deviceId).catch(() => advertisements.get(deviceId));
      if (!advertisement || !deviceOf(advertisement).online) throw new Error(`${deviceId} isn't online`);
      return open(deviceId, advertisement.url!, advertisement.token!, timeoutMs);
    },
    stop,
  };
}

// a WebSocket to a host's tunnel, once the host's accepted its token
function open(deviceId: string, url: string, token: string, timeoutMs: number) {
  return new Promise<TunnelLink>((resolve, reject) => {
    const socket = new WebSocket(url);
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.close();
      reject(error);
    };
    const timer = setTimeout(() => fail(new Error(`${deviceId} didn't answer in time`)), timeoutMs);
    socket.onopen = () => socket.send(JSON.stringify({ token } satisfies Hello));
    socket.onerror = () => fail(new Error(`couldn't reach ${deviceId} through its tunnel`));
    socket.onclose = () => fail(new Error(`${deviceId} closed the connection before accepting it`));
    socket.onmessage = event => {
      if (event.data !== ACCEPTED) return fail(new Error(`${deviceId} refused the connection - its token has changed`));
      settled = true;
      clearTimeout(timer);
      socket.onopen = socket.onerror = socket.onclose = socket.onmessage = null;
      let closed = false;
      const closeListeners: (() => void)[] = [];
      socket.addEventListener('close', () => {
        closed = true;
        for (const listener of closeListeners.splice(0)) listener();
      });
      resolve({
        deviceId,
        connection: createWebSocket(socket),
        onClose: listener => closed ? listener() : void closeListeners.push(listener),
        close: () => socket.close(),
      });
    };
  });
}
