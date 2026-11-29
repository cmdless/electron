// What a tunnel host tells the others through the files: where its tunnel
// is, the token that gets in, and whether it's there. A host's tunnel - and
// so its address and token - changes whenever it's restarted.
//
//   /tunnels/<deviceId>.json   each host's advertisement

import type { Files } from '@cmdless/folder-sdk';

export type TunnelAdvertisement<Info = unknown> = {
  version: 1;
  deviceId: string;
  name: string;
  updatedAt: string;
  // how often it's rewritten while nothing changes - a host is offline once
  // it misses three
  heartbeatSeconds: number;
  // false while its tunnel is down, and once it's stopped
  online: boolean;
  // the tunnel's WebSocket address, and the token the first message has to
  // carry - while it's online
  url?: string;
  token?: string;
  info: Info;
};

// a host, as the others see it - its address and token stay inside the client
export type TunnelDevice<Info = unknown> = {
  name: string;
  updatedAt: string;
  online: boolean;
  info: Info;
};

export const DEFAULT_HEARTBEAT_SECONDS = 60;

export const TUNNELS_FOLDER = '/tunnels';
export const tunnelPath = (deviceId: string) => `${TUNNELS_FOLDER}/${deviceId}.json`;

// The first message on a connection is the client's { token }; the host's
// answer to it is the first message back. Everything after is JSON-RPC.
export const ACCEPTED = 'accepted';
export const REFUSED = 'refused';
export type Hello = { token: string };

// whether an advertisement says its host can be reached now
export function isOnline(advertisement: TunnelAdvertisement<unknown>, now = Date.now()) {
  return advertisement.online && !!advertisement.url && !!advertisement.token
    && now - Date.parse(advertisement.updatedAt) < advertisement.heartbeatSeconds * 3_000;
}

export const deviceOf = <Info>(advertisement: TunnelAdvertisement<Info>): TunnelDevice<Info> => ({
  name: advertisement.name,
  updatedAt: advertisement.updatedAt,
  online: isOnline(advertisement),
  info: advertisement.info,
});

// a host's advertisement as its file says - undefined for one this version
// doesn't read, or that isn't the device's it's filed as
export async function readAdvertisement<Info>(files: Files, deviceId: string): Promise<TunnelAdvertisement<Info> | undefined> {
  const advertisement = JSON.parse(await files.read(tunnelPath(deviceId))) as TunnelAdvertisement<Info>;
  if (advertisement?.version !== 1 || advertisement.deviceId !== deviceId) return undefined;
  if (advertisement.url !== undefined && !/^wss?:\/\//.test(advertisement.url)) return undefined;
  return advertisement;
}
