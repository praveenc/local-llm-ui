import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { StorageImport } from '../StorageImport';

const service = vi.hoisted(() => ({
  storageImportDone: vi.fn(() => false),
  needsStorageImport: vi.fn(async () => true),
  runStorageImport: vi.fn(),
  buildBackupJson: vi.fn(async () => '{"v":1}'),
}));
vi.mock('../../services/storageImport', () => service);

const renderGate = () =>
  render(
    <StorageImport>
      <p>The app</p>
    </StorageImport>
  );

beforeEach(() => {
  vi.clearAllMocks();
  service.storageImportDone.mockReturnValue(false);
  service.needsStorageImport.mockResolvedValue(true);
});

describe('StorageImport', () => {
  it('shows the app at once when the import is done', () => {
    service.storageImportDone.mockReturnValue(true);
    renderGate();
    expect(screen.getByText('The app')).toBeInTheDocument();
    expect(service.needsStorageImport).not.toHaveBeenCalled();
  });

  it('shows the app with no screen when there is nothing to import', async () => {
    service.needsStorageImport.mockResolvedValue(false);
    renderGate();
    expect(await screen.findByText('The app')).toBeInTheDocument();
    expect(service.runStorageImport).not.toHaveBeenCalled();
  });

  it('shows the progress while it moves the chats, then the app', async () => {
    let finish = () => {};
    service.runStorageImport.mockImplementation(
      (onProgress: (done: number, total: number) => void) => {
        onProgress(1, 2);
        return new Promise<void>((resolve) => (finish = resolve));
      }
    );
    renderGate();

    expect(await screen.findByRole('heading', { name: 'Moving your chats' })).toBeInTheDocument();
    const bar = screen.getByRole('progressbar', { name: 'Chats moved' });
    expect(bar).toHaveAttribute('aria-valuenow', '50');
    expect(bar).toHaveAttribute('aria-valuetext', '1 of 2 chats');
    expect(screen.getByRole('status')).toHaveTextContent('1 of 2 chats');
    expect(screen.queryByRole('button', { name: /skip/i })).not.toBeInTheDocument();

    finish();
    expect(await screen.findByText('The app')).toBeInTheDocument();
  });

  it('shows the error, then Retry imports again', async () => {
    service.runStorageImport.mockRejectedValueOnce(new Error('The storage is not available.'));
    service.runStorageImport.mockResolvedValueOnce(undefined);
    renderGate();

    expect(await screen.findByRole('alert')).toHaveTextContent('The storage is not available.');
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('The app')).toBeInTheDocument();
    expect(service.runStorageImport).toHaveBeenCalledTimes(2);
  });

  it('downloads a backup of the old chats after a failure', async () => {
    service.runStorageImport.mockRejectedValue(new Error('Failed'));
    const createObjectURL = vi.fn((blob: Blob) => (void blob, 'blob:backup'));
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderGate();

    await userEvent.click(await screen.findByRole('button', { name: 'Download a backup' }));

    expect(service.buildBackupJson).toHaveBeenCalled();
    expect(await createObjectURL.mock.calls[0][0].text()).toBe('{"v":1}');
    expect(click.mock.instances[0]).toMatchObject({ href: 'blob:backup' });
    expect((click.mock.instances[0] as HTMLAnchorElement).download).toMatch(
      /^local-llm-ui-backup-\d{4}-\d{2}-\d{2}\.json$/
    );
    vi.unstubAllGlobals();
    click.mockRestore();
  });
});
