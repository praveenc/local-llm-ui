/**
 * StorageImport
 *
 * The gate between the first-run screen and the app (design 0002, §4). It moves the chats from
 * IndexedDB to the local server one time, and shows **Moving your chats** while it runs. On a
 * failure it shows the error, **Retry**, and **Download a backup**. There is no **Skip**: the app
 * would show no chats.
 */
import { type ReactNode, useCallback, useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';

import {
  buildBackupJson,
  needsStorageImport,
  runStorageImport,
  storageImportDone,
} from '../services/storageImport';

type Phase = 'checking' | 'importing' | 'failed' | 'done';

const errorText = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

async function downloadBackup() {
  const url = URL.createObjectURL(
    new Blob([await buildBackupJson()], { type: 'application/json' })
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `local-llm-ui-backup-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url));
}

export function StorageImport({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>(() => (storageImportDone() ? 'done' : 'checking'));
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState('');

  const fail = useCallback((err: unknown) => {
    setError(errorText(err, 'The import failed.'));
    setPhase('failed');
  }, []);
  const start = useCallback(() => {
    setError('');
    setPhase('importing');
    runStorageImport((done, total) => setProgress({ done, total })).then(
      () => setPhase('done'),
      fail
    );
  }, [fail]);

  useEffect(() => {
    if (storageImportDone()) return;
    needsStorageImport().then((needed) => (needed ? start() : setPhase('done')), fail);
  }, [start, fail]);

  const handleDownload = async () => {
    try {
      await downloadBackup();
    } catch (err) {
      setError(errorText(err, 'Could not make the backup.'));
    }
  };

  if (phase === 'done') return children;
  if (phase === 'checking') return <div className="min-h-svh bg-background" aria-busy="true" />;

  const { done, total } = progress;
  const label = `${done} of ${total} chats`;
  return (
    <main className="flex min-h-svh items-center justify-center bg-background p-4">
      <section aria-labelledby="storage-import-title" className="w-full max-w-md space-y-4">
        <div className="space-y-1">
          <h1 id="storage-import-title" className="text-xl font-semibold text-foreground">
            Moving your chats
          </h1>
          <p className="text-sm text-muted-foreground">
            The app now keeps your chats on this computer, not in the browser. This occurs one time.
            The browser keeps its copy.
          </p>
        </div>

        <Progress
          aria-label="Chats moved"
          value={total ? Math.round((done / total) * 100) : 0}
          getValueLabel={() => label}
        />
        <p role="status" className="text-sm tabular-nums text-muted-foreground">
          {label}
        </p>

        {phase === 'failed' && (
          <>
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                className="sm:mr-auto"
                onClick={() => void handleDownload()}
              >
                Download a backup
              </Button>
              <Button type="button" onClick={start}>
                Retry
              </Button>
            </div>
          </>
        )}
      </section>
    </main>
  );
}
