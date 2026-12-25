/**
 * SavePromptDialog
 *
 * Saves a prompt. With `text` (the chat input, a message) it is the "Save Prompt" dialog for that
 * text. Without `text` it is the "New Prompt" dialog, where the user types the prompt.
 */
import { toast } from 'sonner';

import { useState } from 'react';

import { usePromptMutations, useSavedPrompts } from '../../hooks';
import { SavePromptModal } from '../prompts/SavePromptModal';

interface SavePromptDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The text to save as a prompt. Not set: the user types it in the dialog. */
  text?: string;
  onSaved?: () => void;
}

export function SavePromptDialog({ open, onOpenChange, text, onSaved }: SavePromptDialogProps) {
  const [draft, setDraft] = useState('');
  const content = text ?? draft.trim();
  const { prompts, categories } = useSavedPrompts();
  // A text is saved one time: the dialog names the prompt that has it, and Save is off
  const savedAs = content.trim()
    ? prompts.find((prompt) => prompt.content.trim() === content.trim())?.name
    : undefined;
  const { savePrompt } = usePromptMutations();

  const handleSave = async (name: string, category: string) => {
    try {
      await savePrompt(name, content, category);
      toast.success('Prompt saved');
      onSaved?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save prompt');
      // The modal stays open when onSave throws
      throw err;
    }
  };

  return (
    <SavePromptModal
      visible={open}
      onDismiss={() => {
        setDraft('');
        onOpenChange(false);
      }}
      promptContent={text ?? draft}
      onContentChange={text === undefined ? setDraft : undefined}
      existingCategories={categories}
      savedAs={savedAs}
      onSave={handleSave}
    />
  );
}
