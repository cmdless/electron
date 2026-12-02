// The shortcut: the command that starts the tray with this one's team
// setting - its provider, never its user, whom each person picks for
// themselves - through npx, as it's typed in a shell. Run again, its
// provider changes nothing, so it's fine while the tray's up.

import { providerArgs } from '@cmdless/folder-sdk/node';
import type { ProviderSettings } from '@cmdless/folder-sdk/node';

// the shells it's written for, and what each is called in the menu
export const SHELLS = {
  sh: 'sh, bash, zsh',
  powershell: 'PowerShell',
  cmd: 'Command Prompt',
} as const;
export type Shell = keyof typeof SHELLS;

// what every shell takes as it is
const PLAIN = /^[\w./:@=+,-]+$/;

// one argument, as typed in the shell: as it is when it can be, quoted
// otherwise - undefined if the shell can't take it at all. sh and
// PowerShell take anything in single quotes, a quote in it written their
// own way. cmd takes double quotes, but nothing in them stops a %
// expanding, and there's no writing a " inside.
export function quoted(arg: string, shell: Shell): string | undefined {
  if (PLAIN.test(arg)) return arg;
  if (shell === 'sh') return `'${arg.replaceAll("'", "'\\''")}'`;
  if (shell === 'powershell') return `'${arg.replaceAll("'", "''")}'`;
  return /["%\r\n]/.test(arg) ? undefined : `"${arg}"`;
}

// the command for one shell - undefined if it can't be typed in it
export function shortcut(packageName: string, provider: ProviderSettings | undefined, shell: Shell) {
  const args = ['npx', '-y', packageName, ...provider ? providerArgs(provider) : ['none']].map(arg => quoted(arg, shell));
  return args.every(arg => arg !== undefined) ? args.join(' ') : undefined;
}
