'use client';

import type { FileUIPart, UIMessage } from 'ai';
import { PaperclipIcon, XIcon } from 'lucide-react';
import { Streamdown } from 'streamdown';

import type { ComponentProps, HTMLAttributes } from 'react';
import { memo } from 'react';

import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import { replyRehypePlugins, replyRemarkPlugins } from './reply-plugins';
import { useStreamdownCode } from './streamdown-code';

export type MessageProps = HTMLAttributes<HTMLDivElement> & {
  from: UIMessage['role'];
};

export const Message = ({ className, from, ...props }: MessageProps) => (
  <div
    className={cn(
      'group flex w-full max-w-[95%] flex-col gap-2 compact:gap-1',
      from === 'user' ? 'is-user ml-auto justify-end' : 'is-assistant',
      className
    )}
    {...props}
  />
);

export type MessageContentProps = HTMLAttributes<HTMLDivElement>;

export const MessageContent = ({ children, className, ...props }: MessageContentProps) => (
  <div
    className={cn(
      'is-user:dark flex w-fit max-w-full min-w-0 flex-col gap-2 overflow-hidden text-sm',
      'group-[.is-user]:ml-auto group-[.is-user]:rounded-lg group-[.is-user]:bg-surface-quiet group-[.is-user]:px-4 group-[.is-user]:py-3 group-[.is-user]:text-foreground',
      'group-[.is-user]:compact:px-3 group-[.is-user]:compact:py-2',
      'group-[.is-assistant]:text-foreground',
      className
    )}
    {...props}
  >
    {children}
  </div>
);

export type MessageAvatarProps = HTMLAttributes<HTMLDivElement> & { initials: string };

export const MessageAvatar = ({ initials, className, ...props }: MessageAvatarProps) => (
  <div
    aria-hidden="true"
    className={cn(
      'flex size-7 shrink-0 select-none items-center justify-center rounded-full bg-surface-quiet text-[11px] font-semibold text-foreground ring-1 ring-border compact:size-6 compact:text-[10px]',
      className
    )}
    title={initials}
    {...props}
  >
    {initials}
  </div>
);

export type MessageActionsProps = ComponentProps<'div'>;

export const MessageActions = ({ className, children, ...props }: MessageActionsProps) => (
  <div className={cn('flex items-center gap-1', className)} {...props}>
    {children}
  </div>
);

export type MessageActionProps = ComponentProps<typeof Button> & {
  tooltip?: string;
  label?: string;
};

export const MessageAction = ({
  tooltip,
  children,
  label,
  variant = 'ghost',
  size = 'icon-sm',
  ...props
}: MessageActionProps) => {
  const button = (
    <Button size={size} type="button" variant={variant} {...props}>
      {children}
      <span className="sr-only">{label || tooltip}</span>
    </Button>
  );

  if (tooltip) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent>
          <p>{tooltip}</p>
        </TooltipContent>
      </Tooltip>
    );
  }

  return button;
};

export type MessageResponseProps = ComponentProps<typeof Streamdown>;

export const MessageResponse = memo(
  ({ className, ...props }: MessageResponseProps) => {
    // Syntax highlighting with the themes of the color theme (re-renders on a theme change)
    const codeProps = useStreamdownCode();
    return (
      <Streamdown
        className={cn('size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0', className)}
        rehypePlugins={replyRehypePlugins}
        remarkPlugins={replyRemarkPlugins}
        {...codeProps}
        {...props}
      />
    );
  },
  (prevProps, nextProps) => prevProps.children === nextProps.children
);

MessageResponse.displayName = 'MessageResponse';

export type MessageAttachmentProps = HTMLAttributes<HTMLDivElement> & {
  data: FileUIPart;
  className?: string;
  onRemove?: () => void;
  /** Size of the file in bytes, shown in words on a file chip */
  size?: number;
  /** The app did not keep the bytes: the tile says "File not kept" */
  notKept?: boolean;
  /** Opens the image full size; the thumbnail then is a button */
  onOpen?: () => void;
};

/** The size of a file in words, for example "340 KB" or "1.2 MB" */
function fileSizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The type of a file in words: the extension of the name, else the media type's subtype */
function fileTypeText(filename: string, mediaType: string): string {
  const extension = /\.([a-z0-9]{1,8})$/i.exec(filename)?.[1];
  if (extension) return extension.toUpperCase();
  const subtype = mediaType.split('/')[1];
  return subtype && !subtype.includes('.') && subtype.length <= 8 ? subtype.toUpperCase() : 'File';
}

export function MessageAttachment({
  data,
  className,
  onRemove,
  size,
  notKept = false,
  onOpen,
  ...props
}: MessageAttachmentProps) {
  const filename = data.filename || '';
  const mediaType = data.mediaType?.startsWith('image/') && data.url && !notKept ? 'image' : 'file';
  const isImage = mediaType === 'image';
  const attachmentLabel = filename || (isImage ? 'Image' : 'Attachment');
  const details = notKept
    ? 'File not kept'
    : [fileTypeText(filename, data.mediaType || ''), size !== undefined && fileSizeText(size)]
        .filter(Boolean)
        .join(' · ');

  const thumbnail = (
    <img
      alt={filename || 'attachment'}
      className="size-full bg-muted object-contain"
      height={100}
      src={data.url}
      width={100}
    />
  );

  return (
    <div
      className={cn(
        'group relative overflow-hidden rounded-lg',
        isImage ? 'size-24' : 'flex max-w-64 items-center gap-2 bg-muted py-2 pr-2 pl-3',
        className
      )}
      {...props}
    >
      {isImage ? (
        <>
          {onOpen ? (
            <button
              aria-label={`Open ${attachmentLabel}`}
              className="size-full rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-hidden"
              onClick={onOpen}
              title={attachmentLabel}
              type="button"
            >
              {thumbnail}
            </button>
          ) : (
            thumbnail
          )}
          {onRemove && (
            <Button
              aria-label="Remove attachment"
              className="absolute top-2 right-2 size-6 rounded-full bg-background p-0 opacity-0 transition-opacity hover:bg-background group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 [&>svg]:size-3"
              onClick={(e) => {
                e.stopPropagation();
                onRemove();
              }}
              type="button"
              variant="ghost"
            >
              <XIcon />
              <span className="sr-only">Remove</span>
            </Button>
          )}
        </>
      ) : (
        <>
          <PaperclipIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 flex-col text-left">
            <span className="truncate text-sm text-foreground" title={attachmentLabel}>
              {attachmentLabel}
            </span>
            <span className="text-xs text-muted-foreground tabular-nums">{details}</span>
          </div>
          {onRemove && (
            <Button
              aria-label="Remove attachment"
              className="size-6 shrink-0 rounded-full p-0 opacity-0 transition-opacity hover:bg-accent group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 [&>svg]:size-3"
              onClick={(e) => {
                e.stopPropagation();
                onRemove();
              }}
              type="button"
              variant="ghost"
            >
              <XIcon />
              <span className="sr-only">Remove</span>
            </Button>
          )}
        </>
      )}
    </div>
  );
}

export type MessageAttachmentsProps = ComponentProps<'div'>;

export function MessageAttachments({ children, className, ...props }: MessageAttachmentsProps) {
  if (!children) {
    return null;
  }

  return (
    <div className={cn('ml-auto flex w-fit flex-wrap items-start gap-2', className)} {...props}>
      {children}
    </div>
  );
}
