/**
 * The built-in FetchV2 server on the MCP Servers tab: its switch, a check, and the reason when
 * the app uses the user's own FetchV2 server in its place.
 */
import { useId } from 'react';

import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { MCPServersMap } from '@/types/mcp';
import { BUILT_IN_FETCH, BUILT_IN_FETCH_VERSION, ownFetchServer } from '@/utils/mcpServers';

import { MCPServerCheck } from './MCPServerCheck';

const link = 'text-primary hover:underline';

interface BuiltInFetchProps {
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  servers: MCPServersMap | undefined;
}

export function BuiltInFetch({ enabled, onEnabledChange, servers }: BuiltInFetchProps) {
  const id = useId();
  const own = ownFetchServer(servers);
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <Label htmlFor={id}>Let the model read web pages</Label>
          <p id={`${id}-help`} className="text-xs text-muted-foreground">
            Built in: the{' '}
            <a
              href="https://github.com/praveenc/fetchv2-mcp-server"
              target="_blank"
              rel="noopener noreferrer"
              className={link}
            >
              FetchV2
            </a>{' '}
            MCP server {BUILT_IN_FETCH_VERSION}. It needs{' '}
            <a
              href="https://docs.astral.sh/uv/getting-started/installation/"
              target="_blank"
              rel="noopener noreferrer"
              className={link}
            >
              uv
            </a>
            , and it downloads its packages one time.
          </p>
        </div>
        <Switch
          id={id}
          aria-describedby={`${id}-help`}
          checked={enabled}
          onCheckedChange={onEnabledChange}
        />
      </div>
      {own ? (
        <p className="text-xs text-muted-foreground">
          The app uses your own server “{own.name.trim()}” in its place.
        </p>
      ) : (
        <MCPServerCheck config={{ ...BUILT_IN_FETCH, enabled }} />
      )}
    </div>
  );
}
