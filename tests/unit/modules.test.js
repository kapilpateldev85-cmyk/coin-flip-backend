import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(here, '..', '..', 'src');

// server.js starts listening, and everything in scripts/ performs work on
// import (connects, migrates, seeds), so importing them would run it.
const SKIP_FILES = new Set(['server.js']);
const SKIP_DIRS = new Set(['scripts']);

const collect = async (dir) => {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) files.push(...await collect(full));
    } else if (entry.name.endsWith('.js') && !SKIP_FILES.has(entry.name)) {
      files.push(full);
    }
  }
  return files;
};

/**
 * Guards a blind spot: API-level tests exercise a built app object, so a syntax
 * error in a module nothing imported yet could slip through. This parses and
 * links every module for real, and would also surface a circular import.
 */
describe('source tree', () => {
  it('every module parses and loads', async () => {
    const files = await collect(srcDir);
    expect(files.length).toBeGreaterThan(20);

    const failures = [];
    for (const file of files) {
      try {
        await import(pathToFileURL(file).href);
      } catch (err) {
        failures.push(`${path.relative(srcDir, file)}: ${err.message}`);
      }
    }
    expect(failures).toEqual([]);
  });
});
