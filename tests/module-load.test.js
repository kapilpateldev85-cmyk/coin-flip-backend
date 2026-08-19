import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test, { describe } from 'node:test';

const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(here, '..', 'src');

// server.js starts listening and the scripts have side effects on import.
const SKIP = new Set(['src/server.js', 'src/scripts/seed.js', 'src/scripts/init-replica-set.js']);

const collect = async (dir) => {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await collect(full));
    else if (entry.name.endsWith('.js')) files.push(full);
  }
  return files;
};

/**
 * Guards a blind spot: the integration tests talk HTTP to an already-running
 * server, so a syntax error in a module that process loaded *before* the edit
 * goes unnoticed until the next restart. This parses and links every module
 * for real, and would also surface a circular-import failure.
 */
describe('every source module parses and loads', () => {
  test('all of src/ imports cleanly', async () => {
    const files = await collect(srcDir);
    assert.ok(files.length > 20, `expected to find the source tree, found ${files.length} files`);

    const failures = [];
    for (const file of files) {
      const rel = path.relative(path.join(here, '..'), file).split(path.sep).join('/');
      if (SKIP.has(rel)) continue;
      try {
        await import(pathToFileURL(file).href);
      } catch (err) {
        failures.push(`${rel}: ${err.message}`);
      }
    }

    assert.deepEqual(failures, [], `modules failed to load:\n${failures.join('\n')}`);
  });
});
