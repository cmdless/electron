#!/usr/bin/env node

// The tray tabs reach: signed in to GitHub (through gh) as its person, and to
// the provider's account, it's a device on the provider - and answers the
// tabs that connect to it. A tab asks what can be done with a pull request or
// a run (tabProtocol's choices), and sends back what was chosen: notify asks
// this person to approve it, approve approves it as them.

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LaunchHost, UIHost } from '@cmdless/ui-sdk/node';
import type { RemoteWindow, TrayMenuItem, TrayParams } from '@cmdless/ui-sdk/node';
import { accountOf, createRtcHost, DEFAULT_ICE_SERVERS, parseProvider, providerLabel, providerName, providerUsage, signalingFor } from '@cmdless/rtc-sdk/node';
import type { IceServer, IncomingChannel, ProviderSettings, RtcHost } from '@cmdless/rtc-sdk/node';
import { ensureAuth, providerKey } from '@cmdless/auth-sdk/node';
import type { ProviderStatus } from '@cmdless/auth-sdk/node';
import { ghAccounts, ghInstalled, GITHUB_LOGIN, isGitHubLogin, startLogin, tokenFor } from './accounts.js';
import { approveDeployment, approvePullRequest } from './approvals.js';
import { lookUp } from './lookup.js';
import type { Target } from './lookup.js';
import { createLog, logFile } from './log.js';
import { firstLine, writeAtomic } from './util.js';
import { logViewer } from './logViewer.js';
import { repoSpec, shortcut } from './shortcuts.js';
import { TAB_LABEL, tabProtocol, TRAY_APP } from '@cmdless/gh-approvals-protocol';
import type { Choices, Chosen, TrayInfo } from '@cmdless/gh-approvals-protocol';

const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { name: string; repository?: string | { url?: string } };
const asset = (name: string) => fileURLToPath(new URL(`../../assets/${name}`, import.meta.url));
const icons = { off: asset('alertTemplate.png'), on: asset('checkTemplate.png'), starting: asset('syncTemplate.png') };

// the name it goes by, without the package's scope
const appName = pkg.name.replace(/^@[^/]+\//, '');

// where to send someone who doesn't have gh yet
const GH_DOWNLOAD = 'https://cli.github.com/';

// how long a requester's name may be - it's only ever shown
const MOST_USER_LENGTH = 100;

// Run with nothing, it's the tray. Every setting is kept in config.json, set
// with set - each refused while the tray runs, since it'd be written over:
// set user <login>: the GitHub account it runs for
// set provider ...: what tabs find it through - none, and it's on its own
// set turn add <url> [<username> <credential>] | remove <url> | clear: relays
//   for tabs that can't reach it directly - a tab connects through the ones
//   the tray advertises
const USAGE = `usage: ${appName}
       ${appName} set user <github login>
       ${appName} set turn add <turn url> [<username> <credential>] | remove <turn url> | clear
       ${appName} set provider none
${providerUsage(`${appName} set`, '       ')}`;

// what a set command changes in the config
type Setting =
  | { user: string }
  | { turn: { add: IceServer } | { remove: string } | 'clear' }
  | { provider: ProviderSettings | null };

let setting: Setting | undefined;
try {
  const { positionals } = parseArgs({ allowPositionals: true, options: {} });
  if (positionals.length) {
    const [command, name, ...rest] = positionals;
    if (command !== 'set') throw new Error(`no command ${positionals.join(' ')}`);
    if (name === 'user') {
      if (rest.length !== 1 || !isGitHubLogin(rest[0].trim())) throw new Error('set user takes a GitHub login');
      setting = { user: rest[0].trim() };
    } else if (name === 'turn') {
      const [action, url, ...credentials] = rest;
      const turnUrl = /^turns?:/.test(url ?? '') ? url : undefined;
      if (action === 'clear' && url === undefined) setting = { turn: 'clear' };
      else if (action === 'remove' && turnUrl && !credentials.length) setting = { turn: { remove: turnUrl } };
      else if (action === 'add' && turnUrl && (credentials.length === 0 || credentials.length === 2)) {
        const [username, credential] = credentials;
        setting = { turn: { add: { urls: turnUrl, ...username !== undefined && { username, credential } } } };
      } else throw new Error('set turn takes add <turn: or turns: url> [<username> <credential>], remove <url> or clear');
    } else if (name === 'provider') {
      setting = { provider: rest[0] === 'none' && rest.length === 1 ? null : parseProvider(rest, to => path.resolve(to)) };
    } else throw new Error(`there's no setting ${name ?? ''}`.trim());
  }
} catch (error) {
  console.error(`${firstLine(error)}\n\n${USAGE}`);
  process.exit(2);
}

// a run the tray started to restart itself (switching accounts) - 'sign-in'
// if it should sign in once it's up
const restarting = process.env.GH_APPROVALS_TAB_RESTART;
delete process.env.GH_APPROVALS_TAB_RESTART;

// the app's own host, named after the package - running this again joins the
// one that's already up rather than starting another. A restart waits for
// the old tray's host to go instead, then starts its own.
let host = await UIHost.create({ app: pkg.name });
while (restarting && !host.params.hasSingleInstanceLock) {
  const joined = host;
  await new Promise<void>(resolve => joined.onClose(resolve));
  host = await UIHost.create({ app: pkg.name });
}

// this machine's own settings, in userData
type Config = {
  // this machine, as tabs know it
  deviceId: string;
  // the GitHub account it runs for
  user?: string;
  // what tabs find it through - none, and it's on its own
  provider?: ProviderSettings;
  // TURN servers, for tabs that can't reach it directly
  turn: IceServer[];
};
const configFile = path.join(host.params.userData, 'config.json');
const config: Config = {
  deviceId: crypto.randomUUID(),
  turn: [],
  ...JSON.parse(await fs.promises.readFile(configFile, 'utf8').catch(() => '{}')) as Partial<Config>,
};
const saveConfig = () => writeAtomic(configFile, `${JSON.stringify(config, null, 2)}\n`);

// a setting, applied to the config: what it now says
function apply(setting: Setting) {
  if ('user' in setting) {
    config.user = setting.user;
    return `running for ${config.user}`;
  }
  if ('turn' in setting) {
    const { turn } = setting;
    config.turn = turn === 'clear' ? []
      : 'add' in turn ? [...config.turn.filter(each => each.urls !== turn.add.urls), turn.add]
        : config.turn.filter(each => each.urls !== turn.remove);
    return config.turn.length ? `relaying through ${config.turn.map(each => each.urls).join(', ')}` : 'not relaying';
  }
  config.provider = setting.provider ?? undefined;
  return config.provider ? `available through ${providerLabel(config.provider)}` : 'not available to tabs';
}

// Already running, tray and all, so there's nothing more to do here. A
// setting would be written over by it, so one that changes anything is
// refused - one that changes nothing is fine, so a shortcut run again just
// brings the tray up.
if (!host.params.hasSingleInstanceLock) {
  host.dispose();
  if (setting !== undefined) {
    const before = JSON.stringify(config);
    const now = apply(setting);
    if (JSON.stringify(config) !== before) {
      console.error(`${appName} is running - quit it first to change its settings`);
      process.exit(1);
    }
    console.log(now);
  }
  process.exit(0);
}
if (setting !== undefined) {
  console.log(apply(setting));
  await saveConfig();
  host.dispose();
  process.exit(0);
}

// a log in the app's own userData
const log = createLog(host.params.userData);
// the account it runs for - none until one's chosen, and until then it only
// offers to choose
const user = config.user ?? '';
await saveConfig();
log(config.provider ? `started, available through ${providerLabel(config.provider)}` : 'started, not available to tabs');

// without gh there's nothing to approve with: the menu offers to look again,
// or to get it
let ghMissing = false;
// whether gh is signed in to this user - unknown until the first check
let signedIn: boolean | undefined;
// a sign-in is going on, in the browser
let signingIn = false;
// the accounts gh is signed in to, as of the last check
let accounts: string[] = [];

// the tray as a device on the provider - only while gh is signed in as this
// user, and the provider's account (if it has one) is too
let rtc: RtcHost<TrayInfo> | undefined;
const provider = config.provider;
// the provider's account, signed in to through the auth broker - which
// keeps the sign-in for every run after, and for anything else using it
const account = provider && accountOf(provider);
const auth = account && await ensureAuth(fileURLToPath(import.meta.resolve('@cmdless/auth/daemon')));
// the broker's sign-in to it, as last heard
let accountStatus: ProviderStatus['status'] = 'signed-out';
const signaling = provider && signalingFor(provider, async () => {
  if (!auth || !account) throw new Error('not signed in');
  return (await auth.request.getToken({ provider: account, interactive: false })).accessToken;
});

// every github.com account gh has, and this one's user if gh hasn't it -
// choosing one signs in as it, switching to it first if it's someone else;
// the user it's signed in as already isn't a choice. Login As... names anyone
// else.
function switchAccount(): TrayMenuItem {
  const logins = [...new Set([...user ? [user] : [], ...accounts])];
  return {
    type: 'submenu', label: 'Switch Account', enabled: !signingIn, submenu: [
      ...logins.map(login => ({ id: `switch:${login}`, label: login, enabled: !(login === user && signedIn) })),
      ...logins.length ? [{ type: 'separator' } satisfies TrayMenuItem] : [],
      { id: 'login-as', label: 'Login As...' },
    ],
  };
}

function menu(): TrayMenuItem[] {
  return [
    ...(ghMissing ? [
      {
        type: 'submenu', label: 'gh missing', submenu: [
          { id: 'gh-check', label: 'Check Again...' },
          { id: 'gh-download', label: 'Download...' },
        ],
      },
    ] satisfies TrayMenuItem[] : []),
    // who it approves as - and a way in, if gh isn't signed in
    ...(ghMissing || signedIn === undefined ? [] : [signedIn
      ? {
        type: 'submenu', label: `Logged in as ${user}`, submenu: [
          switchAccount(),
          { type: 'separator' },
          { id: 'log-viewer', label: 'Log Viewer...' },
          { id: 'add-shortcut', label: 'Add Shortcut' },
          // the provider's account, while it's signed in
          ...(account && accountStatus === 'signed-in' ? [
            { type: 'separator' },
            { id: 'provider-logout', label: `Logout of ${providerName(provider!)}` },
          ] satisfies TrayMenuItem[] : []),
        ],
      }
      : signingIn
        ? { id: 'signing-in', label: `Logging in to GitHub (${user})…`, enabled: false }
        : { type: 'submenu', label: 'Login to GitHub', submenu: [switchAccount()] }] satisfies TrayMenuItem[]),
    // a provider's account to sign in to next - where the tabs find it
    ...(signedIn && account && accountStatus !== 'signed-in' ? [accountStatus === 'signing-in'
      ? { id: 'provider-logging-in', label: `Logging in to ${providerName(provider!)}…`, enabled: false }
      : { id: 'provider-login', label: `Login to ${providerName(provider!)}...` },
    ] satisfies TrayMenuItem[] : []),
    { type: 'separator' },
    // always there, whatever else is going on
    { id: 'quit', label: `Quit ${appName}` },
  ];
}

const tray = await host.createTray({ icon: icons.starting, tooltip: `Starting ${appName}…`, menu: menu() });
// the menu as things are now, and the icon and tooltip for them
function render() {
  const status: Partial<TrayParams> = ghMissing ? { icon: icons.off, tooltip: 'gh isn\'t installed' }
    : !user ? { icon: icons.off, tooltip: 'Choose a GitHub account' }
      : !signedIn ? { icon: icons.off, tooltip: `Log in to GitHub as ${user}` }
        : !provider ? { icon: icons.off, tooltip: `No provider set - see ${appName} set provider` }
          : !rtc ? { icon: icons.off, tooltip: `Log in to ${providerName(provider)} to be available to tabs` }
            : { icon: icons.on, tooltip: `Available to tabs as ${user}, through ${providerLabel(provider)}` };
  return tray.update({ ...status, menu: menu() }).catch(() => { });
}

// signed in as this user, with a provider: the tray is a device there, and
// answers the tabs that connect to it
function goOnline() {
  if (rtc || !signaling || (account && accountStatus !== 'signed-in')) return;
  try {
    rtc = createRtcHost<TrayInfo>(signaling, {
      deviceId: config.deviceId,
      name: user,
      info: { app: TRAY_APP, user },
      // what this tray answers with, and - advertised - what tabs connect
      // to it with
      iceServers: [...DEFAULT_ICE_SERVERS, ...config.turn],
      accept: channel => {
        if (channel.label !== TAB_LABEL) return false;
        serve(channel);
      },
      onError: reason => { if (reason) log(`through ${providerLabel(provider!)}: ${reason}`); },
      // the account's sign-in refused: it's stopped itself, and waits for one
      onStopped: reason => {
        log(`stopped being available: ${reason}`);
        void goOffline().then(render);
      },
    });
  } catch (error) {
    log(`couldn't become available: ${firstLine(error)}`);
    return;
  }
  log(`available through ${providerLabel(provider!)}`);
}

// not signed in (or leaving): any tab connected drops it, and it's marked
// offline
async function goOffline() {
  if (!rtc) return;
  const stopping = rtc;
  rtc = undefined;
  await stopping.stop();
  log('stopped being available');
}

// one tab's channel: what it asks is from whoever it says
function serve(channel: IncomingChannel) {
  tabProtocol.accept(server => {
    server.onRequest.choices(({ user: from, url }) => choicesFor(requester(from), url));
    server.onRequest.submit(({ user: from, url, chosen }) => submit(requester(from), url, chosen));
  })(channel.connection()).listen();
}

// who a tab says is asking
function requester(from: unknown) {
  if (typeof from !== 'string' || !from.trim()) throw new Error('say who\'s asking, as user');
  return from.trim().slice(0, MOST_USER_LENGTH);
}

// gh's token for this user, asked for each request - it may have signed out
// since
async function token() {
  const ghToken = user && await tokenFor(user);
  if (!ghToken) throw new Error(`gh isn't signed in as ${user || 'anyone'} on this tray`);
  return ghToken;
}

const look = async (url: unknown) => {
  if (typeof url !== 'string') throw new Error('say what to look at, as url');
  return lookUp(await token(), user, url);
};

const ACTIONS = ['notify', 'approve'];

// what can be done with a pull request, or a run's deployments
async function choicesFor(from: string, url: unknown): Promise<{ choices: Choices }> {
  try {
    const target = await look(url);
    log(`${from} asked about ${describe(target)}`);
    return {
      choices: target.kind === 'deployment'
        ? { environment: target.environments.map(environment => environment.name), action: ACTIONS }
        : { action: ACTIONS },
    };
  } catch (error) {
    log(`${from} asked about ${String(url)}: ${firstLine(error)}`);
    throw error;
  }
}

const describe = (target: Target) => target.kind === 'deployment'
  ? `run ${target.number} in ${target.repo} (${target.title})`
  : `#${target.number} in ${target.repo} (${target.title})`;

// does what was chosen, with the target looked up again - so a choice
// that's gone stale fails saying why
async function submit(from: string, url: unknown, chosen: Chosen) {
  try {
    if (!chosen || typeof chosen !== 'object' || !ACTIONS.includes(chosen.action)) throw new Error(`choose an action: ${ACTIONS.join(' or ')}`);
    const target = await look(url);
    const environment = target.kind === 'deployment' ? target.environments.find(each => each.name === chosen.environment) : undefined;
    if (target.kind === 'deployment' && !environment) {
      throw new Error(`${chosen.environment === undefined ? 'choose an environment' : `${chosen.environment} isn't waiting on ${user}`} - there's ${target.environments.map(each => each.name).join(', ')}`);
    }
    const what = environment ? `the deployment to ${environment.name} of ${describe(target)}` : describe(target);

    if (chosen.action === 'notify') {
      log(`${from} asked ${user} to approve ${what}`);
      void notify(`${from} asks you to approve ${environment ? `a deployment to ${environment.name}` : 'a pull request'}`, target.title, target.url);
      return;
    }
    const message = `Auto approved on behalf of ${from} via gh-approvals`;
    if (target.kind === 'deployment') await approveDeployment(await token(), target, environment!, message);
    else await approvePullRequest(await token(), target.url, message);
    log(`${from} had this tray approve ${what}`);
    void notify(`${from} approved this as you`, environment ? `${target.title} (${environment.name})` : target.title, target.url);
  } catch (error) {
    log(`${from} couldn't have this tray ${chosen?.action ?? 'act on'} ${String(url)}: ${firstLine(error)}`);
    throw error;
  }
}

// a notification that opens the item when it's clicked
async function notify(title: string, body: string, url: string) {
  try {
    const notification = await host.showNotification({ title, body });
    if (await notification.closed === 'click') await host.shell.openExternal(url);
  } catch (error) {
    log(`couldn't show a notification: ${firstLine(error)}`);
  }
}

// where gh stands for this user: missing, not signed in as them, or signed
// in - which, with the provider's account signed in too, puts the tray
// online
async function checkGh() {
  ghMissing = !(await ghInstalled());
  accounts = ghMissing ? [] : await ghAccounts();
  signedIn = !ghMissing && !!user && !!(await tokenFor(user));
  if (signedIn) goOnline();
  else await goOffline();
  await render();
}

let leaving = false;
async function leave() {
  if (leaving) return;
  leaving = true;
  await goOffline();
  auth?.dispose();
  host.dispose();
  process.exit(0);
}
host.onClose(() => void leave());
process.once('SIGINT', () => void leave());
process.once('SIGTERM', () => void leave());

// gh's own device-code sign-in, run behind the scenes: a dialog shows the
// code, and its one button copies it and opens GitHub in the system browser,
// where they may well be signed in already. gh stores the account once it's
// approved there.
async function signIn() {
  if (signingIn) return;
  signingIn = true;
  await render();
  try {
    const login = await startLogin();
    try {
      const dialog = await host.openDialog({
        type: 'info',
        message: login.code,
        detail: `Enter this code on GitHub, signed in as ${user}, to let ${appName} approve for you.`,
        buttons: ['Copy to Clipboard and Open Browser', 'Cancel'],
        defaultId: 0,
        // Escape, or closing it, cancels rather than going ahead
        cancelId: 1,
      });
      if ((await dialog.closed).response === 1) {
        log('login cancelled');
        login.cancel();
        return;
      }
      await host.clipboard.writeText(login.code);
      await host.shell.openExternal(login.url);
    } catch (error) {
      login.cancel();
      throw error;
    }
    if (!(await login.done)) throw new Error('GitHub login didn\'t finish');
    if (!(await tokenFor(user))) throw new Error(`gh logged in, but not as ${user}`);
    log('logged in');
  } catch (error) {
    log(`login failed: ${firstLine(error)}`);
  } finally {
    signingIn = false;
    await checkGh();
  }
}

// Another user, by starting the tray again as them: what tabs know it as is
// that user's. The new run waits for this one to go, then signs in. The same
// user just signs in.
async function switchTo(login: string) {
  if (!isGitHubLogin(login)) return log(`${JSON.stringify(login)} isn't a GitHub login`);
  if (login === user) return void signIn();
  config.user = login;
  await saveConfig();
  log(`switching to ${login}`);
  spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
    detached: true, stdio: 'ignore', env: { ...process.env, GH_APPROVALS_TAB_RESTART: 'sign-in' },
  }).unref();
  await leave();
}

// any GitHub login, typed in - then switched to as one gh has would be
async function loginAs() {
  const form = await host.openForm<{ login?: string }>({
    schema: {
      type: 'object', required: ['login'],
      properties: { login: { type: 'string', title: 'GitHub login', pattern: GITHUB_LOGIN } },
    },
    uiSchema: { login: { 'ui:autofocus': true } },
    submitText: 'Login',
    window: { title: `${appName}: Login As` },
  });
  const login = (await form.closed)?.login?.trim();
  if (login) await switchTo(login);
}

// the log, tailed - one window at a time: asking again brings it forward
let logWindow: Promise<RemoteWindow> | undefined;
function showLog() {
  if (logWindow) return void logWindow.then(window => window.focus()).catch(() => { });
  const opening = logWindow = host.open(logViewer, { file: logFile(host.params.userData), title: `${appName} log` });
  void opening
    .then(window => window.closed.catch(() => { }), error => log(`couldn't show the log: ${firstLine(error)}`))
    .finally(() => { if (logWindow === opening) logWindow = undefined; });
}

// the shortcut to this tray, with its provider, kept in the launch tray -
// choosing it from the menu was the asking
async function addShortcut() {
  const launch = shortcut({ appName, packageName: pkg.name, repo: repoSpec(pkg.repository), provider: config.provider });
  try {
    const result = await LaunchHost.add(launch);
    log(`shortcut: ${result}`);
    if (result !== 'unchanged') await host.showNotification({ title: `${appName} shortcut ${result}`, body: 'It\'s under Launch in cmdless launch.' });
  } catch (error) {
    log(`couldn't add the shortcut: ${firstLine(error)}`);
  }
}

// the provider's account: signed in to in a window the broker opens, and
// out of here - either way the broker says so, and the tray follows
async function providerLogin() {
  if (!auth || !account) return;
  accountStatus = 'signing-in';
  await render();
  try {
    await auth.request.getToken({ provider: account, interactive: true });
    log(`logged in to ${providerName(provider!)}`);
  } catch (error) {
    log(`couldn't log in to ${providerName(provider!)}: ${firstLine(error)}`);
  } finally {
    // whatever the broker says now, even if it had nothing new to say
    followAccount(auth.state.providers.current);
  }
}

async function providerLogout() {
  if (!auth || !account) return;
  await goOffline();
  await auth.request.signOut({ provider: account });
  log(`logged out of ${providerName(provider!)}`);
}

// the broker's sign-in to the provider's account, kept up with: signed in,
// the tray goes online (once gh is too); signed out, it goes offline
function followAccount(providers: Record<string, ProviderStatus> | undefined) {
  accountStatus = (account && providers?.[providerKey(account)]?.status) || 'signed-out';
  if (accountStatus === 'signed-in') {
    if (signedIn) goOnline();
  } else void goOffline();
  void render();
}

tray.onEvent(event => {
  if (event.event !== 'menu-item') return;
  const { item } = event;
  if (item === 'quit') return void leave();
  if (item === 'gh-check') return void checkGh();
  if (item === 'gh-download') return void host.shell.openExternal(GH_DOWNLOAD);
  if (item === 'log-viewer') return showLog();
  if (item === 'add-shortcut') return void addShortcut();
  if (item === 'provider-login') return void providerLogin();
  if (item === 'provider-logout') return void providerLogout().then(render);
  if (item === 'login-as') return void loginAs();
  if (item.startsWith('switch:')) return void switchTo(item.slice('switch:'.length));
});

if (auth) await auth.state.providers.subscribe(followAccount);
await checkGh();
// started to switch accounts: signed in as the new one, if gh isn't already
if (restarting === 'sign-in' && user && signedIn === false) void signIn();
