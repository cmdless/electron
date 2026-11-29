// For tabs (as @cmdless/gh-approvals/browser): the trays on a provider, and asking one of them about a pull
// request or a run. Over tunnel-sdk's client - which finds each tray's
// tunnel through the provider's files and connects to it - and tabProtocol,
// on each connection.

import { accountFiles } from '@cmdless/folder-sdk';
import type { GetToken, ProviderSettings } from '@cmdless/folder-sdk';
import { createTunnelClient } from '@cmdless/tunnel-sdk';
import type { TunnelClient, TunnelDevice } from '@cmdless/tunnel-sdk';
import { isTrayInfo, tabProtocol } from './index.js';
import type { Choices, Chosen, TrayInfo } from './index.js';

export { isTrayInfo, tabProtocol, TRAY_APP } from './index.js';
export type { Choices, Chosen, Target, TrayInfo } from './index.js';

// a tray that's online: its device, and whose it is
export type Tray = { deviceId: string; user: string };

// a connection to one tray, asking as the client's user
export type TrayConnection = {
  tray: Tray;
  // what can be done with a pull request or a run, by its GitHub URL - each
  // dropdown by name, with its options; rejected, saying why, if nothing can
  choices(url: string): Promise<Choices>;
  // does what was chosen - one option from each dropdown
  submit(url: string, chosen: Chosen): Promise<void>;
  // called once, when it's gone - closed by either side, or lost
  onClose(listener: () => void): void;
  close(): void;
};

export type TrayClient = {
  // the trays online now, by whose they are
  trays(): Tray[];
  // every change to them - returns a function that stops listening
  onTrays(listener: (trays: Tray[]) => void): () => void;
  connect(deviceId: string, options?: { timeoutMs?: number }): Promise<TrayConnection>;
};

export type TrayClientOptions = {
  // who's asking, as each tray is told - shown in its notifications and
  // approvals
  user: string;
};

const traysIn = (devices: Record<string, TunnelDevice<unknown>>): Tray[] => Object.entries(devices)
  .filter((entry): entry is [string, TunnelDevice<TrayInfo>] => entry[1].online && isTrayInfo(entry[1].info))
  .map(([deviceId, device]) => ({ deviceId, user: device.info.user }))
  .sort((a, b) => a.user.localeCompare(b.user));

// the trays a tunnel client sees, and connections to them - for a client of
// your own; createTrayClient makes one
export function trayClient(tunnels: TunnelClient<unknown>, { user }: TrayClientOptions): TrayClient {
  return {
    trays: () => traysIn(tunnels.devices),
    onTrays: listener => tunnels.onDevices(devices => listener(traysIn(devices))),
    async connect(deviceId, options) {
      const device = tunnels.devices[deviceId];
      if (!device || !isTrayInfo(device.info)) throw new Error(`${deviceId} isn't a tray that's online`);
      const tray = { deviceId, user: device.info.user };
      const link = await tunnels.connect(deviceId, options);
      try {
        const client = tabProtocol.createClient(link.connection);
        client.listen();
        await client.checkVersion();
        return {
          tray,
          choices: async url => (await client.request.choices({ user, url })).choices,
          submit: (url, chosen) => client.request.submit({ user, url, chosen }),
          onClose: link.onClose,
          close: link.close,
        };
      } catch (error) {
        link.close();
        throw error;
      }
    },
  };
}

export type CreateTrayClientOptions = TrayClientOptions & {
  // the provider the trays are on - for SharePoint, graph-app-folder with
  // the same Entra app and drive as theirs
  provider: ProviderSettings;
  // an access token for the provider (for Graph, Files.ReadWrite.AppFolder),
  // asked for before every call, and again with retry once one's refused
  getToken: GetToken;
  // something failing that it's waiting out - undefined once it's caught up
  onError?: (reason: string | undefined) => void;
  // something only a person can get past (a refused token): it's stopped
  onStopped?: (reason: string) => void;
};

// A client of its own: it watches the trays and connects to them, without
// being seen itself. stop() ends it.
export function createTrayClient({ provider, getToken, user, onError, onStopped }: CreateTrayClientOptions) {
  const tunnels = createTunnelClient<unknown>(accountFiles(provider, getToken), { onError, onStopped });
  return { ...trayClient(tunnels, { user }), stop: () => tunnels.stop() };
}
