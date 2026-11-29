// Files kept somewhere every device can reach - a drive's App folder, a
// Dropbox app folder, a synced folder on disk - with a way to keep up with a
// folder's changes. Paths are /-separated from the provider's root. What
// the files say is whoever writes them's business: rtc-sdk's signaling,
// tunnel-sdk's tunnels.

export type FileChange = { name: string; removed: boolean };

export type Watch = { stop(): void };

// a failure: 'stop' ends what failed, 'retry' tries again shortly
export type ErrorHandler = (error: unknown) => 'stop' | 'retry';

export type Files = {
  write(path: string, text: string): Promise<void>;
  read(path: string): Promise<string>;
  remove(path: string): Promise<void>;
  // the files in a folder now (none if it isn't there yet), with initial
  // true, then each change after - until stopped
  watch(folder: string, onChanges: (changes: FileChange[], initial: boolean) => Promise<void>, onError: ErrorHandler): Watch;
};
