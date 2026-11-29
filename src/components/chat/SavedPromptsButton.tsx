/**
 * SavedPromptsButton
 *
 * The **Saved prompts** button of the chat input toolbar. It opens a list of the saved prompts
 * with a search field. A click on a prompt puts it in the message box. **Manage prompts** opens
 * the Saved Prompts dialog (view, delete, import).
 */
import { BookMarked, Settings2 } from 'lucide-react';

import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

import type { SavedPrompt } from '../../db';
import { promptPreview } from '../../utils/promptMenu';
import { composerIconButton } from './composerStyles';

interface SavedPromptsButtonProps {
  prompts: readonly SavedPrompt[];
  /** Put the prompt in the message box */
  onPick: (prompt: SavedPrompt) => void;
  /** Open the Saved Prompts dialog */
  onManage: () => void;
  disabled?: boolean;
}

const promptMatches = (keywords: string[], search: string): boolean => {
  const text = keywords.join(' ').toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
};

export function SavedPromptsButton({
  prompts,
  onPick,
  onManage,
  disabled,
}: SavedPromptsButtonProps) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <TooltipProvider>
        <Tooltip>
          <PopoverTrigger asChild>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className={composerIconButton}
                disabled={disabled}
                aria-label="Saved prompts"
              >
                <BookMarked className="size-4" />
              </Button>
            </TooltipTrigger>
          </PopoverTrigger>
          <TooltipContent>
            <p>Saved prompts (or type / in the message box)</p>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <PopoverContent align="end" className="w-80 p-0">
        {/* The same filter as the "/" menu: every word in the name or the category, not the id */}
        <Command
          filter={(_value, search, keywords) => (promptMatches(keywords ?? [], search) ? 1 : 0)}
        >
          {prompts.length > 0 && <CommandInput placeholder="Search prompts..." />}
          <CommandList className="max-h-72">
            {prompts.length === 0 ? (
              <p className="px-3 py-4 text-sm text-muted-foreground">
                No saved prompts. Click the bookmark under one of your messages to save it, or
                import Markdown or text files in Manage prompts.
              </p>
            ) : (
              <>
                <CommandEmpty>No prompts match.</CommandEmpty>
                <CommandGroup>
                  {prompts.map((prompt) => (
                    <CommandItem
                      key={prompt.id}
                      // The search matches the name and the category
                      value={prompt.id}
                      keywords={[prompt.name, prompt.category]}
                      onSelect={() => {
                        setOpen(false);
                        onPick(prompt);
                      }}
                      className="flex-col items-stretch gap-0.5"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-medium">{prompt.name}</span>
                        {prompt.category !== 'default' && (
                          <span className="ml-auto shrink-0 rounded border px-1.5 text-[11px] leading-4 text-muted-foreground">
                            {prompt.category}
                          </span>
                        )}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">
                        {promptPreview(prompt.content)}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            )}
          </CommandList>
          <CommandSeparator className="mx-0" />
          <div className="p-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-full justify-start gap-2 font-normal"
              onClick={() => {
                setOpen(false);
                onManage();
              }}
            >
              <Settings2 className="size-4" aria-hidden />
              Manage prompts
            </Button>
          </div>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
