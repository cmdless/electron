// For tabs: the trays on a provider, and asking one of them about a pull
// request or a run. Over rtc-sdk's browser host - which finds the trays
// through the provider and connects to them over WebRTC - and tabProtocol,
// on the channel each connection opens.

import { accountFiles } from '@cmdless/folder-sdk';
import type { GetToken, ProviderSettings } from '@cmdless/folder-sdk';
import { createRtcHost, DEFAULT_ICE_SERVERS, fileSignaling } from '@cmdless/rtc-sdk/browser';
import type { ConnectOptions, Device, IceServer, RtcHost } from '@cmdless/rtc-sdk/browser';
import { isTrayInfo, TAB_LABEL, tabProtocol } from '../index.js';
import type { Choices, Chosen, TrayInfo } from '../index.js';

export { isTrayInfo, TAB_LABEL, tabProtocol, TRAY_APP } from '../index.js';
export type { Choices, Chosen, Target, TrayInfo } from '../index.js';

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
  connect(deviceId: string, options?: ConnectOptions): Promise<TrayConnection>;
};

export type TrayClientOptions = {
  // who's asking, as each tray is told - shown in its notifications and
  // approvals
  user: string;
};

const traysIn = (devices: Record<string, Device<unknown>>): Tray[] => Object.entries(devices)
  .filter((entry): entry is [string, Device<TrayInfo>] => entry[1].online && isTrayInfo(entry[1].info))
  .map(([deviceId, device]) => ({ deviceId, user: device.info.user }))
  .sort((a, b) => a.user.localeCompare(b.user));

// the trays an RTC host sees, and connections to them - for a host of your
// own; createTrayClient makes one
export function trayClient(host: RtcHost<unknown>, { user }: TrayClientOptions): TrayClient {
  return {
    trays: () => traysIn(host.devices),
    onTrays: listener => host.onDevices(devices => listener(traysIn(devices))),
    async connect(deviceId, options) {
      const device = host.devices[deviceId];
      if (!device || !isTrayInfo(device.info)) throw new Error(`${deviceId} isn't a tray that's online`);
      const tray = { deviceId, user: device.info.user };
      const link = await host.connect(deviceId, options);
      try {
        const client = tabProtocol.createClient((await link.open(TAB_LABEL)).connection());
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
  // the same Entra app and site as theirs
  provider: ProviderSettings;
  // an access token for the provider (for Graph, Files.ReadWrite.AppFolder),
  // asked for before every call, and again with retry once one's refused
  getToken: GetToken;
  // TURN servers to relay through, beside the default STUN - for reaching
  // trays on other networks, behind NATs or firewalls a direct connection
  // can't get through
  iceServers?: IceServer[];
  // something failing that it's waiting out - undefined once it's caught up
  onError?: (reason: string | undefined) => void;
  // something only a person can get past (a refused token): it's stopped
  onStopped?: (reason: string) => void;
};

// A client in its own RTC host: it watches the trays and connects to them,
// without being seen itself. stop() ends it, and every connection with it.
export function createTrayClient({ provider, getToken, user, iceServers = [], onError, onStopped }: CreateTrayClientOptions) {
  const host = createRtcHost<unknown>(fileSignaling(accountFiles(provider, getToken)), {
    deviceId: crypto.randomUUID(),
    name: user,
    publish: false,
    iceServers: [...DEFAULT_ICE_SERVERS, ...iceServers],
    onError,
    onStopped,
  });
  return { ...trayClient(host, { user }), stop: () => host.stop() };
}
