# @cmdless/folder-sdk

Files every device can reach, in node or the browser: a drive's App folder through Microsoft Graph, a Dropbox app's App folder, or a folder a sync client keeps in step. Each is the same small `Files`: write, read and remove a file, and watch a folder for changes. What goes in the files is the caller's business: [rtc-sdk](../rtc-sdk) keeps its signaling there, and [tunnel-sdk](../tunnel-sdk) keeps its tunnels there.

```ts
import { filesFor, parseProvider } from '@cmdless/folder-sdk/node';

const files = filesFor(parseProvider(['folder', '/Users/me/OneDrive/team']), getToken);
await files.write('/notes/hello.json', '{"hi":true}');
const watch = files.watch('/notes', async (changes, initial) => { /* [{ name, removed }] */ }, error => 'retry');
```

## Files

```ts
type Files = {
  write(path: string, text: string): Promise<void>;
  read(path: string): Promise<string>;
  remove(path: string): Promise<void>;
  watch(folder: string, onChanges: (changes: FileChange[], initial: boolean) => Promise<void>, onError: ErrorHandler): Watch;
};
```

Paths are `/`-separated from the provider's root. A watch reports the folder's files first (`initial`, and none if the folder isn't there yet), then each change after, one batch at a time. On a failure `onError` says `'retry'` (a little later, caught up from scratch) or `'stop'`.

- `memoryFiles()` — within one process. For tests, and things side by side.
- `folderFiles(path)` (`/node`) — a folder every device can write to, such as one a sync client keeps in step across machines. No account: whoever can write the folder is in. Files are written beside and renamed into place, and changes are noticed by the OS's file events, so a network share that sends none won't do.
- `dropboxFiles(createDropbox(getToken))` — a Dropbox app's own App folder: devices signed in to the same Dropbox account through the same app. Watched by longpoll. `dropboxApp(appKey?, redirectUri?)` is the OAuth app to sign in with — cmdless's own, or yours with one of its registered redirect URIs.
- `graphFiles(createGraphAppFolder(getToken, folder))` — the app's App folder on a OneDrive or SharePoint drive. `folder` is a `GraphAppFolder`: `{ type: 'personal' }` is the signed-in user's own OneDrive's, so only their devices see it; `{ type: 'drive', driveId }` is a document library's, which everyone with access shares. (`{ type: 'site', siteId }` is a site's default library's, but Graph refuses the App folder scope through a site — use that library's drive id.) `graphApp(tenantId, clientId, redirectUri?)` is the Entra app to sign in with: a public client with the Mobile and desktop platform and its suggested redirect `https://login.microsoftonline.com/common/oauth2/nativeclient` (or another you give, such as `http://localhost`) — nothing of yours is hosted, since the sign-in window catches the redirect before it's requested — asking only for `Files.ReadWrite.AppFolder`. Graph has no long poll, so each watched folder is listed every three seconds.

`getToken(retry)` is asked before every call, and again with `retry` when the provider refuses a token, so whatever holds the sign-in can refresh it; folder-sdk never signs in itself. [`@cmdless/auth`](../../apps/auth)'s broker does, for the daemons. `needsSignIn(error)` says whether a failure needs someone to sign in again (a refused token, or a `getToken` that threw `not signed in`) rather than being waited out.

## Provider settings

What an app keeps in its config to say where its files are — the same in every app, so they're all configured alike:

```ts
type ProviderSettings =
  | { kind: 'dropbox'; appKey?: string; redirectUri?: string }
  | { kind: 'folder'; path: string }
  | { kind: 'graph-app-folder'; tenantId: string; clientId: string; folder: GraphAppFolder; redirectUri?: string };
```

- `parseProvider(args, resolve?)` reads one from a command line (`graph-app-folder <tenant id> <client id> [personal | drive <drive id> | site <site id>] [<redirect URI>]`, and so on), and `providerUsage(command)` is the usage text for it. `providerArgs(settings)` is the other way: the arguments that give those settings.
- `validProvider`, `providerName` (`OneDrive`, `SharePoint`) and `providerLabel` (`OneDrive (drive {driveId})`); each kind's own type is `DropboxProvider`, `FolderProvider` and `GraphAppFolderProvider`.
- `accountOf(settings)` is the OAuth app its account is signed in to — none for a folder.
- `filesFor(settings, getToken)` (`/node`) is the files themselves; `accountFiles` is the same without folders, for the browser.
