import { BookMarked, Plus, Settings } from 'lucide-react';

import { useCallback, useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';

import { useKiroSessions } from '../../hooks/useKiroSessions';
import { setReplyOpener } from '../../services/replyNotices';
import { ViewPromptsModal } from '../prompts';
import { ConversationList } from './ConversationList';
import { KiroSessionList } from './KiroSessionList';
import { ChatSearchInput } from './sidebarParts';

interface SidebarProps {
  onNewChat?: () => void;
  /** Put a saved prompt's text into the chat input */
  onInsertPrompt?: (text: string) => void;
  /** AppShell owns the Preferences dialog, so it also opens from the chat */
  onOpenPreferences?: () => void;
  activeConversationId?: string | null;
  onSelectConversation?: (id: string) => void;
}

export function Sidebar({
  onNewChat,
  onInsertPrompt,
  onOpenPreferences,
  activeConversationId,
  onSelectConversation,
}: SidebarProps) {
  const [promptsOpen, setPromptsOpen] = useState(false);
  // One Search chats field filters Conversations and Kiro sessions
  const [query, setQuery] = useState('');

  // The open chat, and the open chat when each Kiro import started. An import opens its chat
  // only when the user did not open another chat during the import (#183).
  const openChat = useRef(activeConversationId ?? null);
  useEffect(() => {
    openChat.current = activeConversationId ?? null;
  }, [activeConversationId]);
  const openAtImportStart = useRef(new Map<string, string | null>());
  const openConversation = useCallback(
    (id: string, sessionId: string) => {
      const openAtStart = openAtImportStart.current.get(sessionId);
      openAtImportStart.current.delete(sessionId);
      if (openAtStart !== undefined && openAtStart !== openChat.current) return;
      onSelectConversation?.(id);
    },
    [onSelectConversation]
  );
  const kiro = useKiroSessions(openConversation);
  const { rows, syncIfNewer } = kiro;
  // An import starts when its row shows "Importing…". The render of the click comes before
  // any other click of the user.
  useEffect(() => {
    const starts = openAtImportStart.current;
    const importing = new Set(
      Object.entries(rows).flatMap(([sessionId, row]) => ('importing' in row ? [sessionId] : []))
    );
    for (const sessionId of starts.keys()) {
      if (!importing.has(sessionId)) starts.delete(sessionId);
    }
    for (const sessionId of importing) {
      if (!starts.has(sessionId)) starts.set(sessionId, openChat.current);
    }
  }, [rows]);
  // Opening an imported Kiro chat first adds the turns that Kiro made since (in the terminal)
  const selectConversation = useCallback(
    (id: string) => {
      onSelectConversation?.(id);
      syncIfNewer(id);
    },
    [onSelectConversation, syncIfNewer]
  );
  // The Open action of a reply toast opens the chat as a click on its row does
  useEffect(() => setReplyOpener(selectConversation), [selectConversation]);

  return (
    <div className="flex h-full flex-col">
      {/* New Conversation Button */}
      <div className="p-3 compact:p-2">
        <Button onClick={onNewChat} className="w-full justify-start gap-2" variant="outline">
          <Plus className="h-4 w-4" />
          New Conversation
        </Button>
      </div>

      <Separator />

      {/* Conversations */}
      <div className="flex-1 flex flex-col min-h-0">
        <div className="px-3 py-2">
          <h2 className="text-[13px] text-muted-foreground font-normal">Conversations</h2>
        </div>
        <ChatSearchInput value={query} onChange={setQuery} />
        <ScrollArea className="flex-1">
          <nav aria-label="Conversations">
            {onNewChat && onSelectConversation && (
              <ConversationList
                query={query}
                activeConversationId={activeConversationId ?? null}
                onSelectConversation={selectConversation}
                onNewChat={onNewChat}
              />
            )}
          </nav>
          {/* Only when Kiro is signed in and the switch in Preferences → Providers is on (D11) */}
          {kiro.enabled && onSelectConversation && <KiroSessionList query={query} kiro={kiro} />}
        </ScrollArea>
      </div>

      <Separator />

      {/* Footer Actions */}
      <div className="p-2 space-y-1 bg-muted/50 border-t border-sidebar-border">
        <Button
          variant="ghost"
          className="w-full justify-start gap-2 h-9 compact:h-8"
          onClick={() => setPromptsOpen(true)}
        >
          <BookMarked className="h-4 w-4" />
          Saved Prompts
        </Button>
        <Button
          variant="ghost"
          className="w-full justify-start gap-2 h-9 compact:h-8"
          onClick={onOpenPreferences}
        >
          <Settings className="h-4 w-4" />
          Preferences
        </Button>
      </div>

      {/* Modals */}
      <ViewPromptsModal
        visible={promptsOpen}
        onDismiss={() => setPromptsOpen(false)}
        onInsertPrompt={onInsertPrompt}
      />
    </div>
  );
}
