import { rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export default async () => {
  await globalThis.__MONGO_REPLSET__?.stop();
  rmSync(path.join(os.tmpdir(), 'coinflip-jest-mongo-uri'), { force: true });
};
