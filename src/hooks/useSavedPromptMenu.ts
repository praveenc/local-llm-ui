/**
 * The state of the saved-prompt menu of the message box (see `src/utils/promptMenu.ts`).
 *
 * The focus stays in the message box while the menu is open. The box gets the keys:
 * - Up and Down arrows select a prompt.
 * - Enter or Tab puts the selected prompt in the box, in place of the "/" text.
 * - Escape closes the menu and keeps the text. The menu stays closed until the text no longer
 *   starts with "/".
 */
import { type KeyboardEvent, useCallback, useId, useState } from 'react';

import type { SavedPrompt } from '../db';
import { matchSavedPrompts, slashPromptQuery } from '../utils/promptMenu';

interface UseSavedPromptMenuOptions {
  /** The text in the message box */
  value: string;
  prompts: readonly SavedPrompt[];
  /** Put the prompt in the message box */
  onPick: (prompt: SavedPrompt) => void;
}

export interface SavedPromptMenuState {
  /** There are saved prompts, so "/" can open the menu */
  available: boolean;
  open: boolean;
  items: SavedPrompt[];
  activeIndex: number;
  listId: string;
  optionId: (index: number) => string;
  setActiveIndex: (index: number) => void;
  pick: (prompt: SavedPrompt) => void;
  dismiss: () => void;
  /** Give it to the message box, before its own key handler */
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  /**
   * ARIA attributes for the message box. A textarea cannot take the combobox role, so the
   * textbox says that it has a list (aria-haspopup, aria-autocomplete) and points to it.
   */
  inputProps: {
    'aria-autocomplete'?: 'list';
    'aria-haspopup'?: 'listbox';
    'aria-controls'?: string;
    'aria-activedescendant'?: string;
  };
}

export function useSavedPromptMenu({
  value,
  prompts,
  onPick,
}: UseSavedPromptMenuOptions): SavedPromptMenuState {
  const listId = useId();
  const query = slashPromptQuery(value);
  const [dismissed, setDismissed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [lastQuery, setLastQuery] = useState(query);

  // Adjusted during render (no effect, no extra paint): a new filter selects the first prompt,
  // and text that no longer starts with "/" lets the menu open again
  if (query !== lastQuery) {
    setLastQuery(query);
    setActiveIndex(0);
    if (query === null) setDismissed(false);
  }

  const items = query === null || dismissed ? [] : matchSavedPrompts(prompts, query);
  const open = items.length > 0;
  const active = Math.min(activeIndex, Math.max(0, items.length - 1));
  // Stable, so the menu scrolls the selected prompt into view only when the selection changes
  const optionId = useCallback((index: number) => `${listId}-option-${index}`, [listId]);

  const pick = (prompt: SavedPrompt) => {
    setDismissed(false);
    onPick(prompt);
  };
  const dismiss = () => setDismissed(true);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // keyCode 229 covers Safari, which clears isComposing before this keydown
    if (!open || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((active + step + items.length) % items.length);
    } else if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
      if (event.key === 'Tab' && event.shiftKey) return;
      event.preventDefault();
      pick(items[active]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      dismiss();
    }
  };

  return {
    available: prompts.length > 0,
    open,
    items,
    activeIndex: active,
    listId,
    optionId,
    setActiveIndex,
    pick,
    dismiss,
    onKeyDown,
    inputProps: {
      ...(prompts.length > 0 && { 'aria-autocomplete': 'list', 'aria-haspopup': 'listbox' }),
      ...(open && { 'aria-controls': listId, 'aria-activedescendant': optionId(active) }),
    },
  };
}
