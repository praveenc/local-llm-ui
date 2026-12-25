import { Info, Loader2 } from 'lucide-react';

import type { FormEvent } from 'react';
import { useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

interface SavePromptModalProps {
  visible: boolean;
  onDismiss: () => void;
  onSave: (name: string, category: string) => Promise<void>;
  promptContent: string;
  /** Set: the user types the prompt here. Not set: the dialog shows a preview of it. */
  onContentChange?: (content: string) => void;
  existingCategories?: string[];
  /** The name of the saved prompt with the same text: Save is off */
  savedAs?: string;
}

export function SavePromptModal({
  visible,
  onDismiss,
  onSave,
  promptContent,
  onContentChange,
  existingCategories = [],
  savedAs,
}: SavePromptModalProps) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [nameError, setNameError] = useState('');
  const [contentError, setContentError] = useState('');
  const nameInputRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLTextAreaElement>(null);

  const handleSave = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const noName = !name.trim();
    const noContent = Boolean(onContentChange) && !promptContent.trim();
    if (noName) setNameError('Please enter a name for the prompt');
    if (noContent) setContentError('Please enter the prompt text');
    if (noName || noContent) {
      (noName ? nameInputRef : contentRef).current?.focus();
      return;
    }

    setIsSaving(true);
    try {
      const finalCategory = category.trim() || 'default';
      await onSave(name.trim(), finalCategory);
      handleClose();
    } catch {
      // Error handled by parent
    } finally {
      setIsSaving(false);
    }
  };

  const handleClose = () => {
    setName('');
    setCategory('');
    setNameError('');
    setContentError('');
    onDismiss();
  };

  return (
    <Dialog
      open={visible}
      // Escape, a click outside, and the X button wait for the save to end
      onOpenChange={(open) => !open && !isSaving && handleClose()}
    >
      <DialogContent
        className={cn(
          'max-h-[85vh] overflow-y-auto',
          onContentChange ? 'sm:max-w-2xl' : 'sm:max-w-md'
        )}
        // A click outside does not discard a prompt that the user typed
        onInteractOutside={(e) => onContentChange && promptContent.trim() && e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{onContentChange ? 'New Prompt' : 'Save Prompt'}</DialogTitle>
          <DialogDescription>
            {onContentChange
              ? 'Write a prompt and save it for later use.'
              : 'Save this prompt for later use.'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSave} noValidate className="grid gap-4">
          <div className="flex flex-col gap-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="prompt-name">Prompt Name</Label>
              <Input
                ref={nameInputRef}
                id="prompt-name"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameError('');
                }}
                placeholder="Enter a name for this prompt"
                autoFocus
                aria-required="true"
                aria-invalid={nameError ? true : undefined}
                aria-describedby={nameError ? 'prompt-name-error' : undefined}
                className={cn(nameError && 'border-destructive')}
              />
              {nameError && (
                <p id="prompt-name-error" className="text-sm text-destructive">
                  {nameError}
                </p>
              )}
            </div>

            {onContentChange && (
              <div className="space-y-2">
                <Label htmlFor="prompt-text">Prompt Text</Label>
                <Textarea
                  ref={contentRef}
                  id="prompt-text"
                  value={promptContent}
                  onChange={(e) => {
                    onContentChange(e.target.value);
                    setContentError('');
                  }}
                  placeholder="Type or paste the prompt"
                  aria-required="true"
                  aria-invalid={contentError ? true : undefined}
                  aria-describedby={contentError ? 'prompt-text-error' : undefined}
                  className="min-h-40 max-h-[35vh]"
                />
                {contentError && (
                  <p id="prompt-text-error" className="text-sm text-destructive">
                    {contentError}
                  </p>
                )}
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="category">Category</Label>
              <p id="category-hint" className="text-sm text-muted-foreground">
                Organize your prompts with a category (optional, defaults to 'default')
              </p>
              <Input
                id="category"
                aria-describedby="category-hint"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Enter or select a category"
              />
              {existingCategories.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-2">
                  {existingCategories.slice(0, 5).map((cat) => (
                    <Button
                      key={cat}
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs"
                      onClick={() => setCategory(cat)}
                    >
                      {cat}
                    </Button>
                  ))}
                </div>
              )}
            </div>

            {savedAs && (
              <p
                id="prompt-saved-as"
                role="status"
                className="flex items-start gap-2 rounded-md border bg-muted/50 p-3 text-sm"
              >
                <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span>
                  This text is already saved as <strong>{savedAs}</strong>.
                </span>
              </p>
            )}

            {!onContentChange && (
              <div className="space-y-2">
                <p className="text-sm font-medium leading-none">Prompt Preview</p>
                <div className="rounded-md border bg-muted/50 p-3 text-sm text-muted-foreground max-h-[100px] overflow-auto whitespace-pre-wrap font-mono">
                  {promptContent.length > 300 ? `${promptContent.slice(0, 300)}...` : promptContent}
                </div>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={handleClose} disabled={isSaving}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isSaving || Boolean(savedAs)}
              aria-describedby={savedAs ? 'prompt-saved-as' : undefined}
            >
              {isSaving ? (
                <span className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving...
                </span>
              ) : (
                'Save'
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
