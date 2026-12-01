import { describe, expect, it } from 'vitest';

import { otherCallLabel } from '../kiroOtherCall';

describe('otherCallLabel', () => {
  it('says "Load tool" with the tool name, and puts the server in the tooltip', () => {
    expect(
      otherCallLabel({ id: 'tool::aws-knowledge-mcp-server::aws___search_documentation' })
    ).toEqual({
      name: 'Load tool',
      detail: 'aws___search_documentation',
      tooltip: 'MCP server: aws-knowledge-mcp-server',
    });
  });

  it('keeps a "::" inside the tool name', () => {
    expect(otherCallLabel({ id: 'tool::server::group::tool' })).toMatchObject({
      name: 'Load tool',
      detail: 'group::tool',
      tooltip: 'MCP server: server',
    });
  });

  it('says "Use skill" with the skill name', () => {
    expect(otherCallLabel({ id: 'skill::caveman-help' })).toEqual({
      name: 'Use skill',
      detail: 'caveman-help',
    });
  });

  it('says "Tool" for an id of an unknown form, and keeps the row summary', () => {
    for (const args of [
      { id: 'agent::helper' },
      { id: 'tool::only-server' },
      { id: 'tool::::tool' },
      { id: 'tool::server::' },
      { id: 'skill::' },
      { id: 42 },
      { name: 'tool::server::tool' },
      {},
      undefined,
    ]) {
      expect(otherCallLabel(args)).toEqual({ name: 'Tool' });
    }
  });
});
