import { describe, expect, it } from 'vitest';

import type { Conversation, Message } from '../../db';
import { seedRows, withInMemoryStorage } from '../../test/storageHarness';
import { conversationService } from '../conversationService';

withInMemoryStorage();

const conversation = (overrides: Partial<Conversation> = {}): Conversation => ({
  id: 'c1',
  title: 'What is the weather',
  createdAt: new Date('2026-11-01T00:00:00Z'),
  updatedAt: new Date('2026-11-02T00:00:00Z'),
  status: 'active',
  messageCount: 2,
  totalInputTokens: 0,
  totalOutputTokens: 0,
  providers: ['kiro'],
  models: ['claude-opus-5.5'],
  ...overrides,
});

const message = (sequence: number, role: 'user' | 'assistant'): Message => ({
  id: `m${sequence}`,
  conversationId: 'c1',
  role,
  content: `${role} ${sequence}`,
  sequence,
  createdAt: new Date(),
  provider: 'kiro',
  modelId: 'claude-opus-5.5',
  modelName: 'Claude Opus 5.5',
});

const SESSION = 'sess_00000000-0000-4000-8000-000000000001';

const get = (id: string) => conversationService.get(id);
const messagesOf = (id: string) => conversationService.getMessages(id);

describe('conversationService Kiro fields', () => {
  it('setKiroSession stores and clears the session without changing updatedAt', async () => {
    await seedRows({ conversations: [conversation()] });
    await conversationService.setKiroSession('c1', { sessionId: SESSION, seenMessages: 2 });
    expect(await get('c1')).toMatchObject({
      kiro: { sessionId: SESSION, seenMessages: 2 },
      updatedAt: new Date('2026-11-02T00:00:00Z'),
    });

    await conversationService.setKiroSession('c1', undefined);
    expect((await get('c1'))?.kiro).toBeUndefined();
  });

  it('setKiroSession keeps the option values of the same session (K9)', async () => {
    const OTHER = 'sess_00000000-0000-4000-8000-000000000002';
    await seedRows({
      conversations: [
        conversation({
          kiro: { sessionId: SESSION, seenMessages: 0, options: { autopilot: 'off' } },
        }),
      ],
    });
    // A later save of the same session with older values keeps the stored ones
    await conversationService.setKiroSession('c1', {
      sessionId: SESSION,
      seenMessages: 2,
      options: { autopilot: 'on' },
    });
    expect((await get('c1'))?.kiro).toEqual({
      sessionId: SESSION,
      seenMessages: 2,
      options: { autopilot: 'off' },
    });

    // A new session takes the values that come with it, or none
    await conversationService.setKiroSession('c1', {
      sessionId: OTHER,
      seenMessages: 0,
      options: { autopilot: 'on' },
    });
    expect((await get('c1'))?.kiro).toMatchObject({ options: { autopilot: 'on' } });
    await conversationService.setKiroSession('c1', { sessionId: SESSION, seenMessages: 0 });
    expect((await get('c1'))?.kiro).toEqual({ sessionId: SESSION, seenMessages: 0 });
  });

  it("setKiroSessionOptions stores the values only for the chat's session", async () => {
    await seedRows({
      conversations: [conversation({ kiro: { sessionId: SESSION, seenMessages: 2 } })],
    });
    await conversationService.setKiroSessionOptions('c1', 'sess_other', { mode: 'agent-b' });
    expect((await get('c1'))?.kiro).toEqual({ sessionId: SESSION, seenMessages: 2 });

    await conversationService.setKiroSessionOptions('c1', SESSION, { mode: 'agent-b' });
    expect(await get('c1')).toMatchObject({
      kiro: { sessionId: SESSION, seenMessages: 2, options: { mode: 'agent-b' } },
      updatedAt: new Date('2026-11-02T00:00:00Z'),
    });
  });

  it('setKiroPicks stores the picks at the top level, and removes them when empty (D27)', async () => {
    const kiro = { sessionId: SESSION, seenMessages: 2, options: { mode: 'agent-a' } };
    await seedRows({ conversations: [conversation({ kiro })] });
    await conversationService.setKiroPicks('c1', { mode: 'agent-b' });
    expect(await get('c1')).toMatchObject({
      kiro,
      kiroPicks: { mode: 'agent-b' },
      updatedAt: new Date('2026-11-02T00:00:00Z'),
    });
    // A new session record keeps the picks: they are not under `kiro`
    await conversationService.setKiroSession('c1', { sessionId: 'sess_other', seenMessages: 0 });
    expect((await get('c1'))?.kiroPicks).toEqual({ mode: 'agent-b' });

    await conversationService.setKiroPicks('c1', {});
    expect((await get('c1'))?.kiroPicks).toBeUndefined();
    await conversationService.setKiroPicks('missing', { mode: 'agent-b' });
    expect(await get('missing')).toBeUndefined();
  });

  it('setTitleFromKiro replaces an automatic title, trimmed and capped at 120 characters', async () => {
    await seedRows({ conversations: [conversation()] });
    await seedRows({ messages: [{ ...message(1, 'user'), content: '  What is   the weather ' }] });
    await conversationService.setTitleFromKiro('c1', '  Weather   in Seattle  ');
    expect(await get('c1')).toMatchObject({
      title: 'Weather in Seattle',
      updatedAt: new Date('2026-11-02T00:00:00Z'),
    });

    await seedRows({ conversations: [conversation({ id: 'c2' })] });
    await seedRows({
      messages: [
        {
          ...message(1, 'user'),
          id: 'c2-m1',
          conversationId: 'c2',
          content: 'What is the weather',
        },
      ],
    });
    await conversationService.setTitleFromKiro('c2', 'x'.repeat(200));
    expect(((await get('c2'))?.title as string).length).toBe(120);
  });

  it('setTitleFromKiro keeps a title that the user set, and ignores an empty title', async () => {
    await seedRows({ conversations: [conversation({ title: 'Mine', titleEdited: true })] });
    await conversationService.setTitleFromKiro('c1', 'Kiro title');
    expect((await get('c1'))?.title).toBe('Mine');

    await seedRows({ conversations: [conversation({ id: 'c2', title: 'Auto' })] });
    await seedRows({
      messages: [{ ...message(1, 'user'), conversationId: 'c2', content: 'Auto' }],
    });
    await conversationService.setTitleFromKiro('c2', '   ');
    expect((await get('c2'))?.title).toBe('Auto');
  });

  it('setTitleFromKiro replaces its own earlier title, as Kiro makes a better one', async () => {
    await seedRows({ conversations: [conversation()] });
    await seedRows({ messages: [{ ...message(1, 'user'), content: 'What is the weather' }] });
    await conversationService.setTitleFromKiro('c1', 'Weather');
    await conversationService.setTitleFromKiro('c1', 'Weather in Seattle');
    expect(await get('c1')).toMatchObject({
      title: 'Weather in Seattle',
      titleFromKiro: true,
    });
    // A rename after that wins
    await conversationService.rename('c1', 'Trip');
    await conversationService.setTitleFromKiro('c1', 'Weather again');
    expect((await get('c1'))?.title).toBe('Trip');
  });

  it('setTitleFromKiro keeps a title renamed before the edited flag existed', async () => {
    // No titleEdited flag, but the title is not the one made from the first user message
    await seedRows({ conversations: [conversation({ title: 'Trip planning' })] });
    await seedRows({ messages: [{ ...message(1, 'user'), content: 'What is the weather' }] });
    await conversationService.setTitleFromKiro('c1', 'Kiro title');
    expect((await get('c1'))?.title).toBe('Trip planning');
  });

  it('setTitleFromKiro keeps the title of a chat with no user message', async () => {
    await seedRows({ conversations: [conversation({ title: 'Fork: Something' })] });
    await conversationService.setTitleFromKiro('c1', 'Kiro title');
    expect((await get('c1'))?.title).toBe('Fork: Something');
  });

  it('rename marks the title as edited and keeps updatedAt', async () => {
    await seedRows({ conversations: [conversation()] });
    await conversationService.rename('c1', 'My name');
    expect(await get('c1')).toMatchObject({
      title: 'My name',
      titleEdited: true,
      updatedAt: new Date('2026-11-02T00:00:00Z'),
    });
    await conversationService.setTitleFromKiro('c1', 'Kiro title');
    expect((await get('c1'))?.title).toBe('My name');
  });

  it('fork copies the messages but not the Kiro session or the edited flag', async () => {
    await seedRows({
      conversations: [
        conversation({
          titleEdited: true,
          kiro: { sessionId: SESSION, seenMessages: 2 },
        }),
      ],
    });
    await seedRows({ messages: [message(1, 'user'), message(2, 'assistant')] });

    const forked = await conversationService.fork('c1', 2);

    expect(forked.id).not.toBe('c1');
    expect(forked).not.toHaveProperty('kiro');
    expect(forked).not.toHaveProperty('titleEdited');
    expect(await get(forked.id)).not.toHaveProperty('kiro');
    expect(await messagesOf(forked.id)).toHaveLength(2);
    // The source keeps its session
    expect((await get('c1'))?.kiro).toEqual({ sessionId: SESSION, seenMessages: 2 });
  });

  it('fork of 0 messages copies none (a limit of 0 is no limit in getMessages)', async () => {
    await seedRows({ conversations: [conversation()] });
    await seedRows({ messages: [message(1, 'user'), message(2, 'assistant')] });

    const forked = await conversationService.fork('c1', 0);

    expect(await messagesOf(forked.id)).toHaveLength(0);
  });
});
