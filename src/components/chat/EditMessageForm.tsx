/**
 * EditMessageForm
 *
 * Edits one of your messages in place of its bubble. **Send** deletes the messages below it and
 * asks the selected model again, so the form says how many messages go before you send. It keeps
 * the message's files. Enter sends, Shift+Enter starts a new line, and Escape cancels.
 */
import { TriangleAlert } from 'lucide-react';

import { type KeyboardEvent, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

interface EditMessageFormProps {
  /** The text of the message as it is stored */
  initialText: string;
  /** How many messages are below this one; Send deletes them */
  removedCount: number;
  /** The message has files: it can be sent with no text */
  hasFiles: boolean;
  onCancel: () => void;
  onSend: (text: string) => void;
}

/** "the message below" or "the 4 messages below" */
const removedMessagesText = (count: number): string =>
  count === 1 ? 'the message below' : `the ${count} messages below`;

export function EditMessageForm({
  initialText,
  removedCount,
  hasFiles,
  onCancel,
  onSend,
}: EditMessageFormProps) {
  const [text, setText] = useState(initialText);
  const noticeId = useId();
  // The same text needs no edit (Regenerate sends it again), and an empty message needs a file
  const canSend = text.trim() !== initialText.trim() && (text.trim().length > 0 || hasFiles);

  const send = () => {
    if (canSend) onSend(text);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Not while an input method composes a character (as the chat rename does)
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };

  return (
    <form
      className="ml-auto flex w-full flex-col gap-2 rounded-lg bg-surface-quiet p-3 compact:p-2"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <Textarea
        aria-label="Edit message"
        aria-describedby={removedCount > 0 ? noticeId : undefined}
        autoFocus
        // The cursor goes to the end of the text
        onFocus={(event) => {
          const end = event.currentTarget.value.length;
          event.currentTarget.setSelectionRange(end, end);
        }}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={handleKeyDown}
        className="max-h-80 bg-background text-[15px] md:text-[15px]"
      />
      <div className="flex flex-wrap items-center gap-2">
        {removedCount > 0 && (
          <p
            id={noticeId}
            className="flex min-w-0 flex-1 items-start gap-1.5 text-xs text-muted-foreground"
          >
            <TriangleAlert className="mt-px size-3.5 shrink-0 text-status-warn" aria-hidden />
            <span>
              Send deletes {removedMessagesText(removedCount)}, and the selected model answers
              again. You cannot undo this.
            </span>
          </p>
        )}
        <div className="ml-auto flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={!canSend}>
            Send
          </Button>
        </div>
      </div>
    </form>
  );
}
