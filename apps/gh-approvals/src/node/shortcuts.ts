// The shortcut: a launch (see @cmdless/ui-sdk's Launch) that starts the tray
// with this one's team setting - its provider, never its user, whom each
// person picks for themselves - with a command for each source: npm,
// or the repo itself through gx, which builds it once per commit. Run again,
// its provider changes nothing, so it's fine while the tray's up.

import type { Launch, LaunchCommand } from '@cmdless/ui-sdk';
import { providerArgs } from '@cmdless/folder-sdk/node';
import type { ProviderSettings } from '@cmdless/folder-sdk/node';

export type ShortcutSettings = {
  appName: string;
  packageName: string;
  // the repo it's in, as gx takes it - none if the package doesn't say
  repo?: string;
  provider?: ProviderSettings;
};

// the repo a package.json's repository names, as gx takes it -
// github:owner/repo for GitHub's
export function repoSpec(repository: string | { url?: string } | undefined) {
  const url = typeof repository === 'string' ? repository : repository?.url;
  if (!url) return undefined;
  const github = /github\.com[/:]([^/]+)\/([^/#]+?)(?:\.git)?(?:#.*)?$/.exec(url);
  return github ? `github:${github[1]}/${github[2]}` : url;
}

export function shortcut({ appName, packageName, repo, provider }: ShortcutSettings): Launch {
  // the tray with its provider, from one source
  const from = (source: string): LaunchCommand[] => [
    { source, args: provider ? providerArgs(provider) : ['none'] },
  ];
  return {
    name: appName,
    sources: {
      npm: { type: 'npm', package: packageName },
      ...repo && { github: { type: 'git', repo, workspace: packageName, build: ['build'] } },
    },
    commands: { npm: from('npm'), ...repo && { GitHub: from('github') } },
  };
}
