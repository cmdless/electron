# @cmdless/gh-approvals-tab

The tray tabs reach to get things approved. Signed in to GitHub as you and to the provider's account, it's a device on the provider. A tab — a Teams tab, say — finds your tray there, asks it what can be done with a pull request or a workflow run, shows the choices as dropdowns, and sends back what was chosen: **notify** asks you to approve it, **approve** approves it as you.

```
gh-approvals-tab
gh-approvals-tab set user <github login>
gh-approvals-tab set provider none | <provider>...
```

Run with nothing, it's the tray. Its settings are kept in `config.json`, each set once with `set`. While the tray runs, a `set` that would change anything is refused, since the tray would write over it; one that changes nothing succeeds:

- `set user` — the GitHub account it approves as. It can be chosen from the tray instead (below). [gh](https://cli.github.com/) has to be signed in as it.
- `set provider` — where tabs find it: `graph-app-folder <tenant id> <client id> site <site id>` for a SharePoint site's App folder, or any other [RTC provider](../../packages/rtc-sdk#provider-settings). The tabs use the same provider: for Graph, the same Entra app and site, since an App folder is the app's own.

## The tray

- **Login to GitHub ›** / **Logged in as {user} ›** — with **Switch Account ›**: every account gh is signed in to, then **Login As…** for any login. Signing in is gh's own one-time code; choosing someone else restarts the tray as them. Under **Logged in as**: **Log Viewer…**, **Add Shortcut** (a launch in the [launch tray](../launch-tray) that sets this provider, then starts the tray) and **Logout of {provider}**.
- **Login to {provider}…** — the provider's account, through the [auth broker](../auth).

Once both are signed in, it's online: tabs see it, and its icon says so. It only answers — it connects to no one, and keeps no state of what's waiting on you.

## What tabs ask

`tabProtocol` (in `src/shared/tabProtocol.ts`), on a channel labelled `gh-approvals-tab`. Every request says who's asking — `user`, which nothing vouches for: whoever can write the provider's folder can reach the trays — and the pull request's or run's `url` on GitHub.

- `choices({ user, url })` → `{ choices }`: each dropdown by name, with its options. A pull request is `{ action: ['notify', 'approve'] }`; a run adds `environment`, the environments waiting on your approval. Nothing to be done — merged, closed, a draft, your own, pushed to last by you where the branch won't count that, or a run with nothing waiting on you — is an error saying why.
- `submit({ user, url, chosen })` — `chosen` is one option from each. It's looked up again first, so a stale choice fails saying why. `notify` shows you a notification (clicking it opens the page); `approve` approves it with your gh account, as "Auto approved on behalf of {user} via gh-approvals", and tells you.

## For tabs

`@cmdless/gh-approvals-tab/browser` wraps it for a page, over [rtc-sdk](../../packages/rtc-sdk)'s browser host:

```ts
import { createTrayClient } from '@cmdless/gh-approvals-tab/browser';

const client = createTrayClient({
  user: 'Pat Doe',                                   // who's asking, as the trays are told
  provider: { kind: 'graph-app-folder', tenantId, clientId, folder: { type: 'site', siteId } },
  getToken: async retry => graphToken(retry),       // Files.ReadWrite.AppFolder, for that app
});

client.onTrays(trays => { /* [{ deviceId, user }] - pick a person */ });
const tray = await client.connect(deviceId);
const choices = await tray.choices(url);             // { environment?: [...], action: [...] }
await tray.submit(url, { environment: 'prod', action: 'approve' });
```

`createTrayClient` watches the trays without being seen. `trayClient(host, { user })` does the same over an RTC host of your own; `stop()` ends a client and its connections.

## In userData

- `config.json` — the settings, and this machine's device id.
- `log.txt` — what it did, and every request: who asked, about what, and what came of it.
