# @cmdless/gh-approvals-protocol

What a [gh-approvals-tab](../../apps/gh-approvals-tab) tray serves, and the client a tab — a Teams tab, say — reaches it with. A tab finds a person's tray on the provider, asks what can be done with a pull request or a workflow run, shows the choices as dropdowns, and sends back what was chosen. It's only [`@cmdless/rpc-sdk`](../rpc-sdk) and [`@cmdless/rtc-sdk`](../rtc-sdk) underneath. Trays advertise `{ app: 'gh-approvals-tab', user }` (`TrayInfo`, `isTrayInfo`).

## The protocol

`tabProtocol`, on a channel labelled `gh-approvals-tab`. Every request says who's asking — `user`, which nothing vouches for: whoever can write the provider's folder can reach the trays — and the pull request's or run's `url` on GitHub.

- `choices({ user, url })` → `{ choices }`: each dropdown by name, with its options. A pull request is `{ action: ['notify', 'approve'] }`; a run adds `environment`, the environments waiting on your approval. Nothing to be done — merged, closed, a draft, your own, pushed to last by you where the branch won't count that, or a run with nothing waiting on you — is an error saying why.
- `submit({ user, url, chosen })` — `chosen` is one option from each. It's looked up again first, so a stale choice fails saying why. `notify` shows you a notification (clicking it opens the page); `approve` approves it with your gh account, as "Auto approved on behalf of {user} via gh-approvals", and tells you.

## For tabs

`@cmdless/gh-approvals-protocol/browser` wraps it for a page, over [rtc-sdk](../rtc-sdk)'s browser host:

```ts
import { createTrayClient } from '@cmdless/gh-approvals-protocol/browser';

const client = createTrayClient({
  user: 'Pat Doe',                                   // who's asking, as the trays are told
  provider: { kind: 'graph-app-folder', tenantId, clientId, folder: { type: 'drive', driveId } },
  getToken: async retry => graphToken(retry),       // Files.ReadWrite.AppFolder, for that app
  iceServers: [{ urls: 'turns:relay.example.com:443?transport=tcp', username, credential }], // optional TURN
});

client.onTrays(trays => { /* [{ deviceId, user }] - pick a person */ });
const tray = await client.connect(deviceId);
const choices = await tray.choices(url);             // { environment?: [...], action: [...] }
await tray.submit(url, { environment: 'prod', action: 'approve' });
```

`createTrayClient` watches the trays without being seen. `iceServers` are TURN servers to relay through, beside the default STUN — for trays on another network, behind NATs or a firewall a direct connection can't get through. Only the tab needs them: a connection uses either side's. `trayClient(host, { user })` does the same over an RTC host of your own; `stop()` ends a client and its connections.

