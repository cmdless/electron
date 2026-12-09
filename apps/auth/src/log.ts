import fs from 'node:fs';
import path from 'node:path';

// appends timestamped lines to log.txt in a folder. Each is written before
// it returns, so a line said just before the broker exits is still there -
// the broker says little, so that costs nothing. It never throws: a log
// that can't be written isn't worth stopping for.
export function createLog(folder: string) {
  const file = path.join(folder, 'log.txt');
  return (message: string) => {
    try {
      fs.mkdirSync(folder, { recursive: true });
      fs.appendFileSync(file, `${new Date().toISOString()} ${message}\n`);
    } catch { /* nowhere to say it */ }
  };
}
