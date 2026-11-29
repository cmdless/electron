import { memoryFiles } from '@cmdless/folder-sdk';
import { fileSignaling } from './providers.js';
import type { SignalingProvider } from './providers.js';

// signaling within this process - hosts that share one see each other, and
// nothing else does. For tests, and for hosts that live side by side.
export function memorySignaling(): SignalingProvider {
  return fileSignaling(memoryFiles(), () => false);
}
