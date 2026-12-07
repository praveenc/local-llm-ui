import { act, render, screen } from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Toaster } from '../sonner';

describe('Toaster', () => {
  // Sonner reads the OS colour scheme; jsdom has no matchMedia
  afterEach(() => vi.unstubAllGlobals());

  // On a phone the toast takes the full width: on the header it covers the menu and New chat
  it('shows toasts below the header on all screen widths', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    render(<Toaster />);
    act(() => {
      toast.success('Reply ready');
    });
    await screen.findByText('Reply ready');
    const list = document.querySelector<HTMLElement>('[data-sonner-toaster]');
    expect(list?.style.getPropertyValue('--offset-top')).toBe('56px');
    expect(list?.style.getPropertyValue('--mobile-offset-top')).toBe('56px');
  });
});
