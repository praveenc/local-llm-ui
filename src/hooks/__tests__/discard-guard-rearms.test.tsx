/**
 * The discard question stays armed after the user undoes the edits. `asking` resets only when
 * the dialog closes, so typing again shows "You have unsaved changes." with no Esc.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { QuoteRespondDialog } from '../../components/chat/QuoteRespondDialog';

describe('discard question after undoing the edits', () => {
  it('asks again only after the user presses Esc again', () => {
    render(
      <QuoteRespondDialog
        quote="Red Blue Green"
        onClose={vi.fn()}
        onSendToCompose={vi.fn()}
        onSendToFork={vi.fn()}
      />
    );
    const response = screen.getByPlaceholderText('Your response...');
    fireEvent.change(response, { target: { value: 'Why these?' } });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByText('You have unsaved changes.')).toBeInTheDocument();

    // The user deletes the text: nothing is unsaved, the question goes away
    fireEvent.change(response, { target: { value: '' } });
    expect(screen.queryByText('You have unsaved changes.')).not.toBeInTheDocument();

    // The user types again, without pressing Esc
    fireEvent.change(response, { target: { value: 'Another question' } });
    expect(screen.queryByText('You have unsaved changes.')).not.toBeInTheDocument();
  });
});
