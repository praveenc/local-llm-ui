/**
 * SavedPromptMenu
 *
 * The list of saved prompts above the chat input, while the message box starts with "/". It is a
 * popover on the chat input (its anchor), so it flips below the input when there is no space
 * above. The focus stays in the message box (see `useSavedPromptMenu`); a click on a prompt
 * does not move it.
 */
import { type ReactNode, useEffect } from 'react';

import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

import type { SavedPromptMenuState } from '../../hooks/useSavedPromptMenu';
import { promptPreview } from '../../utils/promptMenu';

interface SavedPromptMenuProps {
  menu: SavedPromptMenuState;
  /** The chat input: the menu is placed on it */
  children: ReactNode;
}

const countText = (count: number) =>
  `${count} saved ${count === 1 ? 'prompt' : 'prompts'}. Use the Up and Down arrow keys to select one, and Enter to use it.`;

export function SavedPromptMenu({ menu, children }: SavedPromptMenuProps) {
  const { open, items, activeIndex, listId, optionId } = menu;

  // Keep the selected prompt in view of the list (jsdom has no scrollIntoView)
  useEffect(() => {
    if (!open) return;
    document.getElementById(optionId(activeIndex))?.scrollIntoView?.({ block: 'nearest' });
  }, [open, activeIndex, optionId]);

  return (
    <>
      <Popover open={open} onOpenChange={(next) => !next && menu.dismiss()}>
        <PopoverAnchor asChild>{children}</PopoverAnchor>
        <PopoverContent
          side="top"
          align="start"
          sideOffset={8}
          // The focus stays in the message box
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          className="z-[1100] w-[min(var(--radix-popover-trigger-width),32rem)] p-1"
        >
          <p className="px-2 pb-1 pt-1.5 text-xs font-medium text-muted-foreground">
            Saved prompts
          </p>
          <div
            role="listbox"
            id={listId}
            aria-label="Saved prompts"
            className="max-h-72 overflow-y-auto"
          >
            {items.map((prompt, index) => (
              <div
                key={prompt.id}
                id={optionId(index)}
                role="option"
                aria-selected={index === activeIndex}
                // A click must not take the focus from the message box
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => index !== activeIndex && menu.setActiveIndex(index)}
                onClick={() => menu.pick(prompt)}
                className={cn(
                  'flex cursor-pointer flex-col gap-0.5 rounded-sm px-2 py-1.5 pointer-coarse:py-2.5',
                  index === activeIndex && 'bg-accent text-accent-foreground'
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-sm font-medium">{prompt.name}</span>
                  {prompt.category !== 'default' && (
                    <span className="ml-auto shrink-0 rounded border px-1.5 text-[11px] leading-4 text-muted-foreground">
                      {prompt.category}
                    </span>
                  )}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {promptPreview(prompt.content)}
                </span>
              </div>
            ))}
          </div>
          <p
            aria-hidden
            className="border-t px-2 pb-1 pt-1.5 text-[11px] text-muted-foreground max-md:hidden"
          >
            ↑↓ select · Enter use · Esc close
          </p>
        </PopoverContent>
      </Popover>
      {/* Only with saved prompts: with none, the menu never opens */}
      {menu.available && (
        <span role="status" className="sr-only">
          {open ? countText(items.length) : ''}
        </span>
      )}
    </>
  );
}
