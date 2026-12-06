// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { parseKiroPermissionQuestion } from '../../src/utils/kiroPermissions.ts';
import { kiroQuestion } from '../kiro/approvals.ts';

describe('kiroQuestion', () => {
  it('tells the browser that a long command was cut, through the JSON of the event', () => {
    const question = (command: string) =>
      kiroQuestion({
        requestId: 'r1',
        toolCallId: 't1',
        title: 'Run a command',
        options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
        meta: { kiro: { command } },
        signal: new AbortController().signal,
      });
    const wire = (command: string) =>
      parseKiroPermissionQuestion(JSON.parse(JSON.stringify(question(command))));

    expect(wire('x'.repeat(2001))).toMatchObject({ command: 'x'.repeat(2000), commandCut: true });
    expect(wire('x'.repeat(2000))).not.toHaveProperty('commandCut');
  });
});
