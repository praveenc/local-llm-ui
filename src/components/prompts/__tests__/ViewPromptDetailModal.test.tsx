import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { SavedPrompt } from '../../../db';
import { ViewPromptDetailModal } from '../ViewPromptDetailModal';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const prompt: SavedPrompt = {
  id: 'p1',
  name: 'git-commits',
  content: 'You are a Git commit assistant.',
  category: 'imported',
  createdAt: new Date('2026-11-28'),
  updatedAt: new Date('2026-11-28'),
};

const setup = (withInsert = true) => {
  const onDismiss = vi.fn();
  const onInsert = vi.fn();
  render(
    <ViewPromptDetailModal
      visible
      onDismiss={onDismiss}
      prompt={prompt}
      onInsert={withInsert ? onInsert : undefined}
    />
  );
  return { onDismiss, onInsert, dialog: screen.getByRole('dialog', { name: 'git-commits' }) };
};

describe('ViewPromptDetailModal', () => {
  it('lists the details in sentence case, and the text in a region that the keyboard scrolls', () => {
    const { dialog } = setup();
    const terms = within(dialog)
      .getAllByRole('term')
      .map((term) => term.textContent);
    expect(terms).toEqual(['Category', 'Created']);
    const values = within(dialog)
      .getAllByRole('definition')
      .map((value) => value.textContent);
    expect(values[0]).toBe('imported');
    const content = within(dialog).getByRole('region', { name: 'Prompt content' });
    expect(content).toHaveTextContent('You are a Git commit assistant.');
    expect(content).toHaveAttribute('tabindex', '0');
  });

  it('has Copy, Done, and Insert into chat, with Insert last', () => {
    const { dialog, onDismiss, onInsert } = setup();
    const footerButtons = within(dialog)
      .getAllByRole('button')
      .filter((button) => button.closest('[data-slot="dialog-footer"]'));
    expect(footerButtons.map((button) => button.textContent)).toEqual([
      'Copy',
      'Done',
      'Insert into chat',
    ]);
    // The copy button says "Copy" and its name has the word (WCAG 2.5.3)
    expect(footerButtons[0]).toHaveAccessibleName('Copy to clipboard');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Insert into chat' }));
    expect(onInsert).toHaveBeenCalledTimes(1);
  });

  it('has one button named Close: the X', () => {
    const { dialog } = setup();
    expect(within(dialog).getAllByRole('button', { name: 'Close' })).toHaveLength(1);
  });

  it('has no Insert into chat without an insert action', () => {
    const { dialog } = setup(false);
    expect(
      within(dialog).queryByRole('button', { name: 'Insert into chat' })
    ).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Done' })).toBeInTheDocument();
  });
});
