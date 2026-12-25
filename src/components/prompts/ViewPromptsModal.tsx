import {
  AlertTriangle,
  CornerDownLeft,
  Eye,
  Import,
  Loader2,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';

import { useMemo, useRef, useState } from 'react';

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
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from '@/components/ui/pagination';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import type { SavedPrompt } from '../../db';
import { useSavedPrompts } from '../../hooks';
import { promptsService } from '../../services';
import { PROMPT_FILE_ACCEPT, promptImportSummary } from '../../utils/promptImport';
import { SavePromptDialog } from '../chat/SavePromptDialog';
import { CopyToClipboard } from '../shared';
import { ViewPromptDetailModal } from './ViewPromptDetailModal';

interface ViewPromptsModalProps {
  visible: boolean;
  onDismiss: () => void;
  /** Put a prompt's text into the chat input. Not set: no Insert action. */
  onInsertPrompt?: (text: string) => void;
}

const PAGE_SIZE = 10;
/** A row action: 32 px, and 44 px on a touch screen */
const rowAction = 'size-8 pointer-coarse:size-11';

export function ViewPromptsModal({ visible, onDismiss, onInsertPrompt }: ViewPromptsModalProps) {
  const { prompts, categories } = useSavedPrompts();
  const [searchText, setSearchText] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedPrompt, setSelectedPrompt] = useState<SavedPrompt | null>(null);
  const [showDetailModal, setShowDetailModal] = useState(false);

  const [showNewPrompt, setShowNewPrompt] = useState(false);

  // Delete confirmation state
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [promptToDelete, setPromptToDelete] = useState<SavedPrompt | null>(null);

  // Filter prompts based on search and category
  const filteredPrompts = useMemo(() => {
    let result = prompts;

    if (searchText) {
      const lowerSearch = searchText.toLowerCase();
      result = result.filter(
        (p) =>
          p.name.toLowerCase().includes(lowerSearch) ||
          p.content.toLowerCase().includes(lowerSearch)
      );
    }

    if (selectedCategory && selectedCategory !== 'all') {
      result = result.filter((p) => p.category === selectedCategory);
    }

    return result;
  }, [prompts, searchText, selectedCategory]);

  const totalPages = Math.ceil(filteredPrompts.length / PAGE_SIZE);
  // The list can shrink under the current page (a delete): never show a page past the last one
  const page = Math.min(currentPage, Math.max(1, totalPages));
  // Write the clamp back, so that a list that grows again does not jump to the old page
  if (page !== currentPage) setCurrentPage(page);
  const tableScrollRef = useRef<HTMLDivElement>(null);

  // Paginate
  const paginatedPrompts = useMemo(() => {
    const startIndex = (page - 1) * PAGE_SIZE;
    return filteredPrompts.slice(startIndex, startIndex + PAGE_SIZE);
  }, [filteredPrompts, page]);

  const goToPage = (next: number) => {
    setCurrentPage(Math.min(Math.max(1, next), totalPages));
    if (tableScrollRef.current) tableScrollRef.current.scrollTop = 0;
  };

  // New prompts are at the top of the full list
  const showNewest = () => {
    setSearchText('');
    setSelectedCategory('all');
    setCurrentPage(1);
  };

  // Import: the file dialog of the browser; the files are read in the browser
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isImporting, setIsImporting] = useState(false);
  const handleImportFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setIsImporting(true);
    try {
      const result = await promptsService.importFiles(files);
      const { title, description } = promptImportSummary(result);
      if (result.imported.length > 0) {
        showNewest();
        toast.success(title, { description });
      } else {
        toast.error(title, { description });
      }
    } catch (err) {
      console.error('Failed to import prompts:', err);
      toast.error('No prompts imported', { description: 'Cannot save the prompts.' });
    } finally {
      setIsImporting(false);
    }
  };

  const handleViewPrompt = (prompt: SavedPrompt) => {
    setSelectedPrompt(prompt);
    setShowDetailModal(true);
  };

  const handleDeleteClick = (prompt: SavedPrompt) => {
    setPromptToDelete(prompt);
    setShowDeleteConfirm(true);
  };

  const handleConfirmDelete = async () => {
    if (!promptToDelete) return;
    try {
      await promptsService.deletePrompt(promptToDelete.id);
    } catch (err) {
      console.error('Failed to delete prompt:', err);
      toast.error('Could not delete the prompt');
    } finally {
      setShowDeleteConfirm(false);
      setPromptToDelete(null);
    }
  };

  const handleCancelDelete = () => {
    setShowDeleteConfirm(false);
    setPromptToDelete(null);
  };

  const handleClose = () => {
    showNewest();
    onDismiss();
  };

  return (
    <>
      <Dialog open={visible} onOpenChange={(open) => !open && handleClose()}>
        <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle>Saved Prompts</DialogTitle>
            <DialogDescription>Total prompts: {filteredPrompts.length}</DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-4 flex-1 overflow-hidden">
            {/* Search and Filter: stacked below `sm`, so the search field keeps its width (#149) */}
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <div className="relative flex-1 sm:min-w-[200px] sm:max-w-[300px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  value={searchText}
                  onChange={(e) => {
                    setSearchText(e.target.value);
                    setCurrentPage(1);
                  }}
                  placeholder="Search prompts..."
                  aria-label="Search prompts"
                  className="pl-9"
                />
              </div>
              <Select
                value={selectedCategory}
                onValueChange={(value) => {
                  setSelectedCategory(value);
                  setCurrentPage(1);
                }}
              >
                <SelectTrigger className="w-full sm:w-[200px]">
                  <SelectValue placeholder="Filter by category" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Categories</SelectItem>
                  {categories.map((cat) => (
                    <SelectItem key={cat} value={cat}>
                      {cat}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {/* One group, so that the two buttons wrap together */}
              <div className="flex gap-3 sm:ml-auto">
                <Button variant="outline" className="flex-1" onClick={() => setShowNewPrompt(true)}>
                  <Plus className="size-4" aria-hidden />
                  New prompt
                </Button>
                <Button
                  variant="outline"
                  className="flex-1"
                  disabled={isImporting}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {isImporting ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <Import className="size-4" aria-hidden />
                  )}
                  Import
                </Button>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={PROMPT_FILE_ACCEPT}
                aria-label="Import prompt files"
                className="hidden"
                tabIndex={-1}
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  // The same files can be picked again
                  event.target.value = '';
                  void handleImportFiles(files);
                }}
              />
            </div>

            {/* Prompts Table */}
            <div ref={tableScrollRef} className="flex-1 overflow-auto border rounded-md">
              <Table>
                {/* Below `sm` each row has three lines (the name; the category and the date; the
                    actions), so every action is on screen with no sideways scroll (#149) */}
                <TableHeader className="max-sm:hidden">
                  <TableRow>
                    <TableHead className="w-[200px]">Prompt Name</TableHead>
                    <TableHead className="w-[120px]">Category</TableHead>
                    <TableHead className="w-[120px]">Created On</TableHead>
                    <TableHead className="w-[120px] text-center">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedPrompts.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} className="h-32 text-center">
                        {prompts.length > 0 ? (
                          <div className="flex flex-col items-center gap-2">
                            <p className="font-medium">No prompts match</p>
                            <p className="text-sm text-muted-foreground">
                              Change the search text or the category.
                            </p>
                          </div>
                        ) : (
                          <div className="flex flex-col items-center gap-2">
                            <p className="font-medium">No saved prompts</p>
                            <p className="text-sm text-muted-foreground">
                              To write a prompt, click New prompt. To add prompts from Markdown or
                              text files, click Import. You can also click the bookmark under one of
                              your messages.
                            </p>
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  ) : (
                    paginatedPrompts.map((prompt) => (
                      <TableRow
                        key={prompt.id}
                        data-testid="prompt-row"
                        className="max-sm:flex max-sm:flex-wrap max-sm:items-center"
                      >
                        <TableCell className="font-medium max-sm:basis-full max-sm:pb-0 max-sm:break-words">
                          {prompt.name}
                        </TableCell>
                        <TableCell className="max-sm:pr-0">
                          <span className="text-sm text-muted-foreground">{prompt.category}</span>
                        </TableCell>
                        <TableCell className="max-sm:text-sm max-sm:text-muted-foreground tabular-nums">
                          {new Date(prompt.createdAt).toLocaleDateString()}
                        </TableCell>
                        <TableCell className="max-sm:ml-auto max-sm:py-1">
                          <div className="flex items-center justify-center gap-1">
                            {onInsertPrompt && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className={rowAction}
                                    aria-label="Insert into chat"
                                    onClick={() => {
                                      onInsertPrompt(prompt.content);
                                      handleClose();
                                    }}
                                  >
                                    <CornerDownLeft className="h-4 w-4" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>Insert into chat</TooltipContent>
                              </Tooltip>
                            )}
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className={rowAction}
                                  aria-label="View prompt"
                                  onClick={() => handleViewPrompt(prompt)}
                                >
                                  <Eye className="h-4 w-4" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>View prompt</TooltipContent>
                            </Tooltip>
                            <CopyToClipboard
                              text={prompt.content}
                              size="icon"
                              className={rowAction}
                            />
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className={cn(
                                    rowAction,
                                    'text-destructive hover:text-destructive'
                                  )}
                                  aria-label="Delete prompt"
                                  onClick={() => handleDeleteClick(prompt)}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Delete prompt</TooltipContent>
                            </Tooltip>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="flex flex-col items-center gap-2 pb-1">
                {/* pb-1 leaves room for the 4 px focus ring: the wrapper above clips overflow */}
                <p role="status" className="text-xs text-muted-foreground tabular-nums">
                  Page {page} of {totalPages}
                </p>
                <Pagination>
                  <PaginationContent>
                    <PaginationItem>
                      <PaginationPrevious
                        onClick={() => goToPage(page - 1)}
                        aria-disabled={page === 1}
                      />
                    </PaginationItem>
                    {Array.from({ length: totalPages }, (_, i) => i + 1).map((n) => (
                      <PaginationItem key={n}>
                        <PaginationLink
                          onClick={() => goToPage(n)}
                          isActive={page === n}
                          aria-label={`Page ${n}`}
                        >
                          {n}
                        </PaginationLink>
                      </PaginationItem>
                    ))}
                    <PaginationItem>
                      <PaginationNext
                        onClick={() => goToPage(page + 1)}
                        aria-disabled={page === totalPages}
                      />
                    </PaginationItem>
                  </PaginationContent>
                </Pagination>
              </div>
            )}
          </div>

          <DialogFooter className="gap-2 sm:items-center">
            <p className="text-xs text-muted-foreground sm:mr-auto">
              Tip: type / at the start of the message box to use a saved prompt.
            </p>
            {/* "Done", not "Close": the X button is already "Close" */}
            <Button variant="outline" onClick={handleClose}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ViewPromptDetailModal
        visible={showDetailModal}
        onDismiss={() => setShowDetailModal(false)}
        prompt={selectedPrompt}
        onInsert={
          onInsertPrompt && selectedPrompt
            ? () => {
                onInsertPrompt(selectedPrompt.content);
                setShowDetailModal(false);
                handleClose();
              }
            : undefined
        }
      />

      <SavePromptDialog open={showNewPrompt} onOpenChange={setShowNewPrompt} onSaved={showNewest} />

      {/* Delete Confirmation Dialog */}
      <Dialog open={showDeleteConfirm} onOpenChange={(open) => !open && handleCancelDelete()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete prompt</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete the prompt <strong>"{promptToDelete?.name}"</strong>?
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2 text-sm text-status-warn">
            <AlertTriangle className="h-4 w-4" />
            <span>This action cannot be undone.</span>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={handleCancelDelete}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleConfirmDelete}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
