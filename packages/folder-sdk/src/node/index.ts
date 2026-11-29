import { accountFiles } from '../settings.js';
import type { GetToken, ProviderSettings } from '../settings.js';
import type { Files } from '../files.js';
import { folderFiles } from './folder.js';

export * from '../index.js';
export * from './folder.js';

// the files its settings name - getToken is asked only for one with an
// account (see accountOf)
export function filesFor(provider: ProviderSettings, getToken: GetToken): Files {
  return provider.kind === 'folder' ? folderFiles(provider.path) : accountFiles(provider, getToken);
}
