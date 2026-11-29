# @cmdless/tunnel-sdk

A host others reach through a tunnel, found through files every device can reach ([`@cmdless/folder-sdk`](../folder-sdk)). The host runs a WebSocket server on this machine only, keeps a [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) to it, and advertises the tunnel's address and a token in the files. A client reads them, connects with the token, and gets a JSON-RPC connection for any [`@cmdless/rpc-sdk`](../rpc-sdk) protocol. It only ever goes out over HTTPS, so it gets through NATs and firewalls that WebRTC can't, with no TURN server.

```ts
// the host, in node
import { filesFor } from '@cmdless/folder-sdk/node';
import { createTunnelHost } from '@cmdless/tunnel-sdk/node';

const host = createTunnelHost({
  files: filesFor(provider, getToken),
  deviceId, name: 'Pat Doe', info: { role: 'reviewer' },
  accept: connection => myProtocol.accept(configure)(connection).listen(),
});

// a client, in a browser or node
import { accountFiles } from '@cmdless/folder-sdk';
import { createTunnelClient } from '@cmdless/tunnel-sdk';

const client = createTunnelClient(accountFiles(provider, getToken));
client.onDevices(devices => { /* { [deviceId]: { name, online, updatedAt, info } } */ });
const link = await client.connect(deviceId);
const rpc = myProtocol.createClient(link.connection);
```

## Hosts

`createTunnelHost({ files, deviceId, name, info, accept })` (`/node`):

- Its server listens on `127.0.0.1`, on a port of its own. The tunnel is the only way in.
- Its tunnel is a quick tunnel: a random `trycloudflare.com` address, no Cloudflare account. If cloudflared goes away, the host opens another a few seconds later (backing off up to five minutes while that keeps failing), with a new address. Connections already made stay. cloudflared is fetched from Cloudflare's releases the first time, if its package's install didn't run.
- It writes `tunnels/<deviceId>.json` — its name, `info`, the tunnel's `wss://` address and a token while it's up — every `heartbeatSeconds` (60). A host that misses three shows offline, and one that stops removes its file.
- **Every write has a new token**, and the one before it still gets in, for a client that read the file just before it changed; so a token's good for one or two heartbeats. A token whose write failed still gets in until one after it is written, since the write may have landed anyway. A new tunnel starts with none of the old ones.
- `accept` gets each connection whose first message carried a token that gets in. Anything else is refused and closed: a quick tunnel's address is public, and scanners find new ones within minutes. Plain HTTP gets a 404.
- Open connections are pinged every 30 seconds, since Cloudflare closes a WebSocket that's quiet for 100.
- `onError` hears what it's waiting out (`undefined` once it's caught up); `onStopped`, a failure only a person can get past — the files' sign-in refused — after which it has stopped. `stop()` ends the tunnel, every connection, and its file.

The `tunnel` option replaces the quick tunnel with anything that gives a public address for the local server.

## Clients

`createTunnelClient(files, { onDevices, onError, onStopped })` watches `tunnels/` and is never seen itself. `connect(deviceId)` reads that host's file again first — its tunnel may be new since — opens a WebSocket to it, sends `{ token }`, and resolves once the host says `accepted`, with the link's `connection`, `onClose` and `close`. It uses the global `WebSocket`: a browser's, or node's own.

## Trust

Whoever can read the files can connect to every host in them; the token keeps out whoever finds an address some other way, and since it changes every heartbeat, one copied out of the files — or kept by someone who can't read them any more — is no good a couple of minutes later. That's the same trust as rtc-sdk's, where whoever can write the files can connect.

## Quick tunnels

Cloudflare offers them for testing and development: no uptime guarantee, and at most 200 requests in flight at once. A new tunnel's name takes a few seconds to resolve, and a lookup before then is remembered by the resolver that answered it, so a host advertises a tunnel only a few seconds after it's up.
