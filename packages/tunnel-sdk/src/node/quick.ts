import { existsSync } from 'node:fs';
import { bin, install, Tunnel } from 'cloudflared';

// a tunnel from the internet to a local server
export type TunnelProcess = {
  // its public address (https://...), once it's up
  ready: Promise<string>;
  // called once if it goes down by itself, saying why
  onExit(listener: (reason: string) => void): void;
  stop(): void;
};

// how long after cloudflared says it's connected the address takes to be in
// DNS. Looked up before then, it isn't - and resolvers (this machine's,
// and the public ones) remember that for a while, so it isn't for whoever
// asked even once it is. A few seconds is enough; this is twice that.
const DNS_SETTLE_MS = 6_000;

// A Cloudflare quick tunnel: a random trycloudflare.com address, no account,
// gone when cloudflared is. It's ready once its address resolves - nothing
// looks it up before. cloudflared itself is fetched from Cloudflare's
// releases the first time, if its package's install didn't.
export async function quickTunnel(localUrl: string): Promise<TunnelProcess> {
  if (!existsSync(bin)) await install(bin);
  // stopped, it closes at once: the host's closed its connections already
  const tunnel = Tunnel.quick(localUrl, { '--grace-period': '1s' });
  // cloudflared shouldn't outlive whatever started it
  const kill = () => { tunnel.stop(); };
  process.once('exit', kill);

  let exited = false;
  const exitListeners: ((reason: string) => void)[] = [];
  let fail!: (error: Error) => void;
  const exit = (reason: string) => {
    fail(new Error(reason));
    if (exited) return;
    exited = true;
    process.off('exit', kill);
    for (const listener of exitListeners) listener(reason);
  };
  const ready = new Promise<string>((resolve, reject) => {
    fail = reject;
    let url: string | undefined, connected = false;
    const settle = () => { if (url && connected) setTimeout(() => resolve(url!), DNS_SETTLE_MS); };
    tunnel.once('url', found => { url = found; settle(); });
    tunnel.once('connected', () => { connected = true; settle(); });
  });
  ready.catch(() => { });
  tunnel.on('exit', (code, signal) => exit(`cloudflared exited (${signal ?? code})`));
  tunnel.on('error', error => exit(`cloudflared failed: ${error.message}`));

  return {
    ready,
    onExit: listener => void exitListeners.push(listener),
    stop() {
      exited = true;
      process.off('exit', kill);
      fail(new Error('the tunnel was stopped'));
      tunnel.stop();
    },
  };
}
