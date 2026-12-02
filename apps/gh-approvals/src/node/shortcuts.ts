// The shortcut: the command that starts the tray with this one's team
// setting - its provider, never its user, whom each person picks for
// themselves - through npx, as it's typed. Run again, its provider changes
// nothing, so it's fine while the tray's up.

import { providerArgs } from '@cmdless/folder-sdk/node';
import type { ProviderSettings } from '@cmdless/folder-sdk/node';

// what any shell takes as it is - sh, zsh, PowerShell and cmd alike
const PLAIN = /^[\w./:@=+,-]+$/;

// one argument, as typed: as it is when it can be, single-quoted otherwise -
// which sh and PowerShell both take, a quote in it aside: that's written
// for the shell of the platform it's copied on. cmd doesn't take single
// quotes at all.
export function quoted(arg: string, platform: NodeJS.Platform = process.platform) {
  if (PLAIN.test(arg)) return arg;
  return `'${arg.replaceAll("'", platform === 'win32' ? "''" : "'\\''")}'`;
}

export function shortcut(packageName: string, provider: ProviderSettings | undefined, platform?: NodeJS.Platform) {
  const args = provider ? providerArgs(provider) : ['none'];
  return ['npx', '-y', packageName, ...args].map(arg => quoted(arg, platform)).join(' ');
}
