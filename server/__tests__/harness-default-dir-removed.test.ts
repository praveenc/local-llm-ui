// @vitest-environment node
import { existsSync } from 'fs';
import { mkdtemp, rm } from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createKiroHarness } from '../kiro/harness.ts';

describe('the default Kiro folder is deleted while the server runs', () => {
  let home: string;
  beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), 'kiro-harness-'));
  });
  afterEach(() => rm(home, { recursive: true, force: true }));

  it('launches the next process in a folder that exists', async () => {
    const harness = createKiroHarness({
      environment: { env: {}, home, platform: 'linux' },
      settings: { workspaceDir: async () => undefined }, // no stored folder: use the default
      resolveBinary: async () => ({ path: '/fake/kiro-cli' }),
    });

    const first = await harness.launch();
    expect(existsSync(first.cwd as string)).toBe(true);

    await rm(path.join(home, '.local-llm-ui'), { recursive: true }); // the user cleans up

    const second = await harness.launch();
    expect(existsSync(second.cwd as string)).toBe(true);
  });
});
