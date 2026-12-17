import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { createPortal } from 'react-dom';

import { InputGroup, InputGroupAddon, InputGroupTextarea } from '../input-group';

describe('InputGroupAddon', () => {
  it('focuses the textarea of its group on a click', () => {
    render(
      <InputGroup>
        <InputGroupTextarea aria-label="Notes" />
        <InputGroupAddon align="block-end">Hint</InputGroupAddon>
      </InputGroup>
    );
    fireEvent.click(screen.getByText('Hint'));
    expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveFocus();
  });

  it('leaves the focus in a portal of the addon, such as a popover', () => {
    render(
      <InputGroup>
        <InputGroupTextarea aria-label="Message" />
        <InputGroupAddon align="block-end">
          {createPortal(<input aria-label="Search prompts" />, document.body)}
        </InputGroupAddon>
      </InputGroup>
    );
    const search = screen.getByRole('textbox', { name: 'Search prompts' });
    search.focus();
    fireEvent.click(search);
    expect(search).toHaveFocus();
  });
});
