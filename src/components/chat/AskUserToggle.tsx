/**
 * Lets the model ask you questions in the open chat (the `ask_user` tool). Off by default: many
 * local models reject a request with tools.
 */
import { MessageCircleQuestion } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import { TOOLS_UNSUPPORTED_TEXT, composerActive, composerIconButton } from './composerStyles';

interface AskUserToggleProps {
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
  disabled?: boolean;
  /** False when the selected model cannot use tools: the button shows off and does nothing */
  toolsSupported?: boolean;
}

export function AskUserToggle({
  enabled,
  onToggle,
  disabled,
  toolsSupported = true,
}: AskUserToggleProps) {
  const on = enabled && toolsSupported;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(
              composerIconButton,
              on && composerActive,
              !toolsSupported && 'cursor-default opacity-50 hover:bg-transparent'
            )}
            disabled={disabled}
            aria-disabled={!toolsSupported || undefined}
            aria-label="Let the model ask questions"
            aria-pressed={on}
            onClick={() => {
              if (toolsSupported) onToggle(!enabled);
            }}
          >
            <MessageCircleQuestion className="h-4 w-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          <p>
            {!toolsSupported
              ? TOOLS_UNSUPPORTED_TEXT
              : on
                ? 'The model can ask you questions'
                : 'Let the model ask you questions'}
          </p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
