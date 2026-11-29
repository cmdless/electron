# @cmdless/gh-approvals-tab

The tray tabs reach to get things approved. Signed in to GitHub as you and to the provider's account, it's a device on the provider. A tab — a Teams tab, say — finds your tray there, asks it what can be done with a pull request or a workflow run, shows the choices as dropdowns, and sends back what was chosen: **notify** asks you to approve it, **approve** approves it as you.

```
gh-approvals-tab
gh-approvals-tab set user <github login>
gh-approvals-tab set provider none | <provider>...
```

Run with nothing, it's the tray. Its settings are kept in `config.json`, each set once with `set`. While the tray runs, a `set` that would change anything is refused, since the tray would write over it; one that changes nothing succeeds:

- `set user` — the GitHub account it approves as. It can be chosen from the tray instead (below). [gh](https://cli.github.com/) has to be signed in as it.
- `set provider` — where tabs find it: `graph-app-folder <tenant id> <client id> drive <drive id>` for a SharePoint library's App folder (by its drive id: through `site <site id>`, Graph refuses the App folder scope), or any other [folder-sdk provider](../../packages/folder-sdk#provider-settings). The tabs use the same provider: for Graph, the same Entra app and drive, since an App folder is the app's own.

## The tray

- **Login to GitHub ›** / **Logged in as {user} ›** — with **Switch Account ›**: every account gh is signed in to, then **Login As…** for any login. Signing in is gh's own one-time code; choosing someone else restarts the tray as them. Under **Logged in as**: **Log Viewer…**, **Add Shortcut** (a launch in the [launch tray](../launch-tray) that sets this provider, then starts the tray) and **Logout of {provider}**.
- **Login to {provider}…** — the provider's account, through the [auth broker](../auth).

Once both are signed in, it opens a [Cloudflare quick tunnel](../../packages/tunnel-sdk) and advertises it, with a token, in the provider's `tunnels/` folder: tabs see it, and its icon says so. A tab connects through the tunnel with the token, over plain HTTPS, so it reaches the tray from any network. The token changes every heartbeat (the one before still gets in), and a new tunnel, after cloudflared restarts, has a new address. The tray only answers — it keeps no state of what's waiting on you.

## What tabs ask

[`@cmdless/gh-approvals-protocol`](../../packages/gh-approvals-protocol): `choices({ user, url })` for what can be done with a pull request or a run, then `submit({ user, url, chosen })`. `notify` shows you a notification (clicking it opens the page); `approve` approves it with your gh account, as "Auto approved on behalf of {user} via gh-approvals", and tells you. Each request is looked up on GitHub as you, then and there, so a stale choice fails saying why. Every request goes in the log.

## In userData

- `config.json` — the settings, and this machine's device id.
- `log.txt` — what it did, and every request: who asked, about what, and what came of it.
