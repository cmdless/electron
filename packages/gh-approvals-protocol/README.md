# @cmdless/gh-approvals-protocol

What a [gh-approvals-tab](../../apps/gh-approvals-tab) tray serves, and the client a tab — a Teams tab, say — reaches it with. A tab finds a person's tray on the provider, asks what can be done with a pull request or a workflow run, shows the choices as dropdowns, and sends back what was chosen. It's only [`@cmdless/rpc-sdk`](../rpc-sdk), [`@cmdless/tunnel-sdk`](../tunnel-sdk) and [`@cmdless/folder-sdk`](../folder-sdk) underneath. Trays advertise `{ app: 'gh-approvals-tab', user }` (`TrayInfo`, `isTrayInfo`).

## The protocol

`tabProtocol`, on a connection through the tray's tunnel. Every request says who's asking — `user`, which nothing vouches for: whoever can read the provider's folder can reach the trays — and the pull request's or run's `url` on GitHub.

- `choices({ user, url })` → `{ choices }`: each dropdown by name, with its options. A pull request is `{ action: ['notify', 'approve'] }`; a run adds `environment`, the environments waiting on your approval. Nothing to be done — merged, closed, a draft, your own, pushed to last by you where the branch won't count that, or a run with nothing waiting on you — is an error saying why.
- `submit({ user, url, chosen })` — `chosen` is one option from each. It's looked up again first, so a stale choice fails saying why. `notify` shows you a notification (clicking it opens the page); `approve` approves it with your gh account, as "Auto approved on behalf of {user} via gh-approvals", and tells you.

## For tabs

`@cmdless/gh-approvals-protocol/browser` wraps it for a page, over [tunnel-sdk](../tunnel-sdk)'s client:

```ts
import { createTrayClient } from '@cmdless/gh-approvals-protocol/browser';

const client = createTrayClient({
  user: 'Pat Doe',                                   // who's asking, as the trays are told
  provider: { kind: 'graph-app-folder', tenantId, clientId, folder: { type: 'drive', driveId } },
  getToken: async retry => graphToken(retry),       // Files.ReadWrite.AppFolder, for that app
});

client.onTrays(trays => { /* [{ deviceId, user }] - pick a person */ });
const tray = await client.connect(deviceId);
const choices = await tray.choices(url);             // { environment?: [...], action: [...] }
await tray.submit(url, { environment: 'prod', action: 'approve' });
```

`createTrayClient` watches the trays without being seen. Each tray is reached through its own Cloudflare quick tunnel, over plain outbound HTTPS, so nothing else is needed to reach one on another network. A tray's token changes every minute and its address whenever its tunnel restarts; `connect` reads both afresh each time, so a connection that closes is just made again with `connect`. `trayClient(tunnels, { user })` does the same over a tunnel client of your own; `stop()` ends a client.

