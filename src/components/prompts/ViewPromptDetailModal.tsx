import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

import type { SavedPrompt } from '../../db';
import { MessageResponse } from '../ai-elements/message';
import { CopyToClipboard } from '../shared';

interface ViewPromptDetailModalProps {
  visible: boolean;
  onDismiss: () => void;
  prompt: SavedPrompt | null;
  /** Put the prompt's text into the chat input. Not set: no Insert button. */
  onInsert?: () => void;
}

export function ViewPromptDetailModal({
  visible,
  onDismiss,
  prompt,
  onInsert,
}: ViewPromptDetailModalProps) {
  if (!prompt) return null;

  return (
    <Dialog open={visible} onOpenChange={(open) => !open && onDismiss()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{prompt.name}</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-4 py-2">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-sm">
            <dt className="font-medium text-muted-foreground">Category</dt>
            <dd>{prompt.category}</dd>
            <dt className="font-medium text-muted-foreground">Created</dt>
            <dd className="tabular-nums">{prompt.createdAt.toLocaleDateString()}</dd>
          </dl>
          <div className="space-y-2">
            <span id="prompt-content-label" className="text-sm font-medium text-muted-foreground">
              Prompt content
            </span>
            <div
              role="region"
              aria-labelledby="prompt-content-label"
              // Scrolls inside: focusable, so the keyboard can scroll it
              tabIndex={0}
              className="max-h-[400px] overflow-auto rounded-md border bg-muted/50 p-4 text-sm"
            >
              <MessageResponse>{prompt.content}</MessageResponse>
            </div>
          </div>
        </div>

        {/* Copy apart on the left; Done, then the one primary action on the right. The footer's
            own gap-2 spaces the buttons: never set sm:gap-0 (dialog-footer.test.ts) */}
        <DialogFooter className="sm:items-center">
          <CopyToClipboard
            text={prompt.content}
            variant="outline"
            size="default"
            showText
            className="sm:mr-auto"
          />
          {/* "Done", not "Close": the X button is already "Close" */}
          <Button variant={onInsert ? 'outline' : 'default'} onClick={onDismiss}>
            Done
          </Button>
          {onInsert && <Button onClick={onInsert}>Insert into chat</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
