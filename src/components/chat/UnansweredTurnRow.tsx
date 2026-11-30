import { MessageSquareOff, RotateCcw, StopCircle } from 'lucide-react';

import { Button } from '@/components/ui/button';

interface UnansweredTurnRowProps {
  /** The reply store says that the user stopped the reply. False: no reply, for example after a reload. */
  stopped: boolean;
  /** Sends the last question again. Without it, the row shows only the note. */
  onRetry?: () => void;
}

/**
 * Under the last question when it has no reply (#238): the reason in words, and one Retry. A stop
 * before the first chunk saves no reply, so the chat has no reply row with Regenerate.
 */
export const UnansweredTurnRow = ({ stopped, onRetry }: UnansweredTurnRowProps) => {
  const Icon = stopped ? StopCircle : MessageSquareOff;
  return (
    <div className="mt-2 flex items-center gap-2 text-muted-foreground">
      <span className="flex items-center gap-1.5">
        <Icon className="size-3.5" aria-hidden="true" />
        <span className="text-[13px]">{stopped ? 'Response stopped' : 'No reply'}</span>
      </span>
      {onRetry && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 gap-1.5 px-2.5 text-xs pointer-coarse:h-11"
          onClick={onRetry}
        >
          <RotateCcw className="size-3.5" />
          Retry
        </Button>
      )}
    </div>
  );
};
