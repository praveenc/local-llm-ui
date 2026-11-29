/**
 * The class names of a ChatNotice action (see ChatNotice.tsx), kept apart from the component
 * so that the component file exports components only (fast refresh)
 */
import { cn } from '@/lib/utils';

/** Sonner's toast button: 24 px high, 12 px text. `primary` is its inverted action button. */
export const noticeButton = (primary = false) =>
  cn(
    'h-6 gap-1 rounded px-2 text-xs font-medium shadow-none [&_svg]:size-3',
    primary
      ? 'bg-popover-foreground text-popover hover:bg-popover-foreground/90 hover:text-popover'
      : 'bg-popover-foreground/8 text-popover-foreground hover:bg-popover-foreground/12'
  );
