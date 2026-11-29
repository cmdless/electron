import { defineProtocol } from '@cmdless/rpc-sdk';

// What a tray serves to tabs: a tab asks one person's tray what can be done
// with a pull request or a run's deployments, shows the choices it gets back
// as dropdowns, and sends what was chosen - which the tray does with its
// person's GitHub account. It needs nothing but rpc-sdk, so a tab can import
// it.

// how a tray says it's one, in its advertisement: whose it is
export const TRAY_APP = 'gh-approvals-tab';
export type TrayInfo = { app: typeof TRAY_APP; user: string };
export const isTrayInfo = (info: unknown): info is TrayInfo =>
  !!info && typeof info === 'object' && (info as TrayInfo).app === TRAY_APP && typeof (info as TrayInfo).user === 'string';

// the channel a tab opens to a tray
export const TAB_LABEL = 'gh-approvals-tab';

// each dropdown, by name, with its options - action always, environment too
// for a deployment
export type Choices = Record<string, string[]>;
// one option from each dropdown
export type Chosen = Record<string, string>;

// what a request is about: who's asking (as the tab says - whoever can
// write the share can reach the trays, so nothing vouches for it), and the
// pull request's or run's URL on GitHub
export type Target = { user: string; url: string };

export const tabProtocol = defineProtocol(({ side, request }) => ({
  // bump only for a change that breaks clients - adding things doesn't
  name: 'gh-approvals-tab',
  version: 1,
  clientToServer: side({
    requests: {
      // what can be done with it - or, if nothing can, an error saying why
      choices: request<Target, { choices: Choices }>('choices'),
      // does what was chosen: notify asks the tray's person to approve it,
      // approve approves it as them - looked up again first, so a stale
      // choice fails saying why
      submit: request<Target & { chosen: Chosen }, void>('submit'),
    },
  }),
}));
