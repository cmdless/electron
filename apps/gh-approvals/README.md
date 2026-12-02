# @cmdless/gh-approvals

The tray tabs reach to get things approved, and the client they reach it with. Signed in to GitHub as you and to the provider's account, the tray is on the provider. A tab — a Teams tab, say — finds your tray there, asks it what can be done with a pull request or a workflow run, shows the choices as dropdowns, and sends back what was chosen: **notify** asks you to approve it, **approve** approves it as you.

```
gh-approvals [none | <provider>...]
gh-approvals set user <github login>
```

Run with nothing, it's the tray, with the settings kept in `config.json`. Run with a provider, it saves that first and then starts, so the same command sets up a new machine and starts it every time after; it's what **Copy Shortcut** gives. While the tray runs, a run or `set` that would change a setting is refused, since the tray would write over it; one that changes nothing succeeds and leaves the tray as it is.

- `<provider>` — where tabs find it: `graph-app-folder <tenant id> <client id> drive <drive id>` for a SharePoint library's App folder (by its drive id: through `site <site id>`, Graph refuses the App folder scope), or any other [folder-sdk provider](../../packages/folder-sdk#provider-settings). `none` keeps it off the provider. The tabs use the same provider: for Graph, the same Entra app and drive, since an App folder is the app's own.
- `set user` — the GitHub account it approves as, saved without starting the tray. It can be chosen from the tray instead (below). [gh](https://cli.github.com/) has to be signed in as it.

## The tray

- **Login to GitHub ›** / **Logged in as {user} ›** — with **Switch Account ›**: every account gh is signed in to, then **Login As…** for any login. Signing in is gh's own one-time code; choosing someone else restarts the tray as them. Under **Logged in as**: **Log Viewer…**, **Copy Shortcut ›** (`npx -y @cmdless/gh-approvals` with this provider, as typed in sh, bash and zsh, PowerShell, or Command Prompt — arguments quoted only where that shell needs it; a provider Command Prompt can't take, with a `%` or `"` in it, isn't offered for it) and **Logout of {provider}**.
- **Login to {provider}…** — the provider's account, through the [auth broker](../auth).

Once both are signed in, it opens a [Cloudflare quick tunnel](../../packages/tunnel-sdk) and advertises it, with a token, in the provider's `tunnels/` folder: tabs see it, and its icon says so. A tab connects through the tunnel with the token, over plain HTTPS, so it reaches the tray from any network. The token changes every heartbeat (the one before still gets in), and a new tunnel, after cloudflared restarts, has a new address. The tray only answers — it keeps no state of what's waiting on you.

## What tabs ask

`tabProtocol` (from `@cmdless/gh-approvals`), on a connection through the tray's tunnel. Trays advertise `{ app: 'gh-approvals', user }` (`TrayInfo`, `isTrayInfo`). Every request says who's asking — `user`, which nothing vouches for: whoever can read the provider's folder can reach the trays — and the pull request's or run's `url` on GitHub. Each is looked up on GitHub as you, then and there, and every one goes in the log.

- `choices({ user, url })` → `{ choices }`: each dropdown by name, with its options. A pull request is `{ action: ['notify', 'approve'] }`; a run adds `environment`, the environments waiting on your approval. Nothing to be done — merged, closed, a draft, your own, pushed to last by you where the branch won't count that, or a run with nothing waiting on you — is an error saying why.
- `submit({ user, url, chosen })` — `chosen` is one option from each. It's looked up again first, so a stale choice fails saying why. `notify` shows you a notification (clicking it opens the page); `approve` approves it with your gh account, as "Auto approved on behalf of {user} via gh-approvals", and tells you.

## For tabs

A tab installs this package and imports only `@cmdless/gh-approvals/browser` — the client, over [tunnel-sdk](../../packages/tunnel-sdk)'s, with none of the tray's node side:

```ts
import { createTrayClient } from '@cmdless/gh-approvals/browser';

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

`createTrayClient` watches the trays without being seen. A tray's token changes every minute and its address whenever its tunnel restarts; `connect` reads both afresh each time, so a connection that closes is just made again with `connect`. `trayClient(tunnels, { user })` does the same over a tunnel client of your own; `stop()` ends a client. A page that sets a Content-Security-Policy needs `wss://*.trycloudflare.com` in `connect-src`.

## In userData

- `config.json` — the settings, and this machine's device id.
- `log.txt` — what it did, and every request: who asked, about what, and what came of it.
