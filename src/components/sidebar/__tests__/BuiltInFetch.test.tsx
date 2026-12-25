import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { BUILT_IN_FETCH } from '../../../utils/mcpServers';
import { BuiltInFetch } from '../BuiltInFetch';

describe('BuiltInFetch', () => {
  it('turns the server off, and offers a check', async () => {
    const onEnabledChange = vi.fn();
    render(<BuiltInFetch enabled onEnabledChange={onEnabledChange} servers={undefined} />);
    const toggle = screen.getByRole('switch', { name: 'Let the model read web pages' });
    expect(toggle).toBeChecked();
    expect(screen.getByRole('button', { name: 'Check' })).toBeInTheDocument();
    await userEvent.click(toggle);
    expect(onEnabledChange).toHaveBeenCalledWith(false);
  });

  it('says when the app uses the own server of the user', () => {
    const own = { ...BUILT_IN_FETCH, id: 'mine', name: 'My fetch' };
    render(<BuiltInFetch enabled onEnabledChange={vi.fn()} servers={{ mine: own }} />);
    expect(screen.getByText(/uses your own server “My fetch”/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check' })).toBeNull();
  });
});
