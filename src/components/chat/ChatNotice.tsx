/**
 * ChatNotice
 *
 * A card for a problem in the open chat, drawn like the app's toasts. The values are the ones
 * that sonner's own styles draw (they win over the class names in `components/ui/sonner.tsx`):
 * the `--popover` surface and text and the `--border` border (the Toaster's `--normal-*`
 * variables), 16 px padding, 13 px text, an 8 px radius, the shadow `0 4px 12px rgba(0,0,0,.1)`,
 * 356 px wide, sonner's error icon in the text color, a 500 title, and a 24 px action button.
 *
 * Unlike a toast it stays while its problem lasts, because it has actions. `ChatNoticeStack`
 * puts the cards right above the chat input, so they never cover the toasts at the top.
 */
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** Sonner's error icon (the same path), so both kinds of notice show the same mark */
function ErrorIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 20 20"
      fill="currentColor"
      className="size-4 shrink-0"
      aria-hidden="true"
    >
      <path
        fillRule="evenodd"
        d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z"
        clipRule="evenodd"
      />
    </svg>
  );
}

interface ChatNoticeProps {
  title: string;
  /** The message lines and the actions */
  children?: ReactNode;
  /** Closes the card; unset: no close button */
  onDismiss?: () => void;
  className?: string;
}

export function ChatNotice({ title, children, onDismiss, className }: ChatNoticeProps) {
  return (
    <div
      role="alert"
      className={cn(
        'relative w-[356px] max-w-full rounded-lg border border-border bg-popover p-4 text-[13px] text-popover-foreground shadow-[0_4px_12px_rgba(0,0,0,0.1)]',
        className
      )}
    >
      {onDismiss && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="absolute right-1.5 top-1.5 size-6 text-popover-foreground/60 hover:text-popover-foreground"
          aria-label="Dismiss"
          onClick={onDismiss}
        >
          <svg viewBox="0 0 24 24" className="size-3" aria-hidden="true">
            <path d="M18 6 6 18M6 6l12 12" stroke="currentColor" strokeWidth="1.5" fill="none" />
          </svg>
        </Button>
      )}
      <div className="flex items-start gap-1.5">
        {/* Sonner's icon box: 16 px, with its own small offsets */}
        <span className="-ml-[3px] mr-1 flex h-[19.5px] items-center">
          <ErrorIcon />
        </span>
        <div className={cn('flex min-w-0 flex-1 flex-col gap-0.5', onDismiss && 'pr-5')}>
          <p className="font-medium leading-normal">{title}</p>
          {children}
        </div>
      </div>
    </div>
  );
}

/** A message line, in the color of a toast description */
export function ChatNoticeText({ children }: { children: ReactNode }) {
  return <p className="break-words leading-[1.4] text-popover-foreground/80">{children}</p>;
}

/** The notices of the open chat, in the flow right above the chat input */
export function ChatNoticeStack({ children }: { children: ReactNode }) {
  return <div className="flex flex-col items-center gap-2 pb-2 empty:hidden">{children}</div>;
}
