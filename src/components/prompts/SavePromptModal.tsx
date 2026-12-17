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
import { cn } from '@/lib/utils';

interface SavePromptModalProps {
  visible: boolean;
  onDismiss: () => void;
  onSave: (name: string, category: string) => Promise<void>;
  promptContent: string;
  existingCategories?: string[];
  /** The name of the saved prompt with the same text: Save is off */
  savedAs?: string;
}

export function SavePromptModal({
  visible,
  onDismiss,
  onSave,
  promptContent,
  existingCategories = [],
  savedAs,
}: SavePromptModalProps) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [nameError, setNameError] = useState('');
  const nameInputRef = useRef<HTMLInputElement>(null);

  const handleSave = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!name.trim()) {
      setNameError('Please enter a name for the prompt');
      nameInputRef.current?.focus();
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
    onDismiss();
  };

  return (
    <Dialog
      open={visible}
      // Escape, a click outside, and the X button wait for the save to end
      onOpenChange={(open) => !open && !isSaving && handleClose()}
    >
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Save Prompt</DialogTitle>
          <DialogDescription>Save this prompt for later use.</DialogDescription>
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

            <div className="space-y-2">
              <p className="text-sm font-medium leading-none">Prompt Preview</p>
              <div className="rounded-md border bg-muted/50 p-3 text-sm text-muted-foreground max-h-[100px] overflow-auto whitespace-pre-wrap font-mono">
                {promptContent.length > 300 ? `${promptContent.slice(0, 300)}...` : promptContent}
              </div>
            </div>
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
