/**
 * SavePromptDialog
 *
 * The "Save Prompt" dialog for the text in the chat input. The "Save text as prompt" item in
 * the chat input's + menu opens it.
 */
import { toast } from 'sonner';

import { usePromptMutations, useSavedPrompts } from '../../hooks';
import { SavePromptModal } from '../prompts/SavePromptModal';

interface SavePromptDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The text to save as a prompt */
  text: string;
}

export function SavePromptDialog({ open, onOpenChange, text }: SavePromptDialogProps) {
  const { prompts, categories } = useSavedPrompts();
  // A text is saved one time: the dialog names the prompt that has it, and Save is off
  const savedAs = text.trim()
    ? prompts.find((prompt) => prompt.content.trim() === text.trim())?.name
    : undefined;
  const { savePrompt } = usePromptMutations();

  const handleSave = async (name: string, category: string) => {
    try {
      await savePrompt(name, text, category);
      toast.success('Prompt saved');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save prompt');
      // The modal stays open when onSave throws
      throw err;
    }
  };

  return (
    <SavePromptModal
      visible={open}
      onDismiss={() => onOpenChange(false)}
      promptContent={text}
      existingCategories={categories}
      savedAs={savedAs}
      onSave={handleSave}
    />
  );
}
