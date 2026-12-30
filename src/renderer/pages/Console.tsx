import { useState, useRef, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Terminal,
  Send,
  Trash2,
  Copy,
  Download,
  Search,
  ChevronUp,
  ChevronDown,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { AsciiEmptyState } from '../components/ui/MinecraftArt';
import { Button, ToggleButton } from '../components/ui/Button';
import { Input, Select } from '../components/ui/Input';
import { Badge, StatusBadge } from '../components/ui/Badge';
import {
  GlobalServerSwitcherBar,
  useResolvedServer,
} from '../components/minecraft/ActiveServerContext';
import { useServersStore } from '../lib/store';
import { useToast } from '../components/ui/Toast';
import { formatDateTime } from '../lib/utils';
import { sendServerCommand } from '../lib/minecraftApi';
import type { LogEntry } from '../lib/types';

// ========================================
// Console Page
// ========================================

export function ConsolePage() {
  const navigate = useNavigate();
  const { server, status, allServers, isRouteBound, selectServer } = useResolvedServer();

  if (!server) {
    return (
      <div className="mx-auto max-w-3xl py-8">
        <AsciiEmptyState
          preset="creeper"
          tag="NO SERVERS YET"
          title="Create a server to open the interactive console"
          description="Stream real-time stdout logs and dispatch administrative commands directly to a running server."
          action={
            <Button variant="primary" leftIcon={<Terminal className="w-4 h-4" />} onClick={() => navigate('/servers')}>
              Go to Servers
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col h-full min-h-0 overflow-hidden">
      {!isRouteBound && (
        <GlobalServerSwitcherBar
          activeServer={server}
          status={status}
          allServers={allServers}
          onSelect={selectServer}
          sectionLabel="Console"
        />
      )}
      <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
        <ConsoleView server={server} status={status} />
      </div>
    </div>
  );
}

// ========================================
// Console View Component
// ========================================

interface ConsoleViewProps {
  server: { id: string; name: string };
  status: { state: string; pid?: number } | null;
}

function ConsoleView({ server, status }: ConsoleViewProps) {
  const { logs, clearLogs: clearLogsAction } = useServersStore();
  const { addToast } = useToast();

  const serverLogs = logs[server.id] || [];
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [filter, setFilter] = useState<'all' | 'info' | 'warn' | 'error'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [expanded, setExpanded] = useState(false);

  const logsEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const filteredLogs = useMemo(
    () =>
      serverLogs
        .filter(log => filter === 'all' || log.level === filter)
        .filter(log => !searchQuery || log.message.toLowerCase().includes(searchQuery.toLowerCase()))
        .reverse(),
    [serverLogs, filter, searchQuery],
  );

  // Auto-scroll to bottom
  useEffect(() => {
    if (autoScroll && logsEndRef.current) {
      logsEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [filteredLogs, autoScroll]);

  // Focus input on mount
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (input.trim()) {
        void sendServerCommand(server.id, input.trim()).catch(cause => {
          addToast({ type: 'error', title: 'Command failed', message: String(cause) });
        });
        setHistory(prev => [input.trim(), ...prev.slice(0, 49)]);
        setHistoryIndex(-1);
        setInput('');
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (historyIndex < history.length - 1) {
        const nextIndex = historyIndex + 1;
        setHistoryIndex(nextIndex);
        setInput(history[nextIndex] || '');
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIndex > 0) {
        const nextIndex = historyIndex - 1;
        setHistoryIndex(nextIndex);
        setInput(history[nextIndex] || '');
      } else if (historyIndex === 0) {
        setHistoryIndex(-1);
        setInput('');
      }
    }
  };

  const handleSendCommand = () => {
    if (input.trim()) {
      void sendServerCommand(server.id, input.trim()).catch(cause => {
        addToast({ type: 'error', title: 'Command failed', message: String(cause) });
      });
      setHistory(prev => [input.trim(), ...prev.slice(0, 49)]);
      setHistoryIndex(-1);
      setInput('');
    }
  };

  const handleClearLogs = () => {
    clearLogsAction(server.id);
    addToast({ type: 'success', title: 'Logs cleared' });
  };

  const handleCopyLogs = () => {
    const text = filteredLogs
      .map(log => `[${formatDateTime(log.timestamp)}] [${log.level.toUpperCase()}] ${log.message}`)
      .join('\n');
    navigator.clipboard.writeText(text);
    addToast({ type: 'success', title: 'Logs copied to clipboard' });
  };

  const handleDownloadLogs = () => {
    const text = filteredLogs
      .map(log => `[${formatDateTime(log.timestamp)}] [${log.level.toUpperCase()}] ${log.message}`)
      .join('\n');
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${server.name}-console-${Date.now()}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const getLevelColor = (level: LogEntry['level']) => {
    switch (level) {
      case 'error': return 'text-red-400';
      case 'warn': return 'text-yellow-400';
      case 'debug': return 'text-blue-400';
      default: return 'text-gray-300';
    }
  };

  const getLevelBadge = (level: LogEntry['level']) => {
    switch (level) {
      case 'error': return 'bg-red-500/10 text-red-400 border-red-500/20';
      case 'warn': return 'bg-yellow-500/10 text-yellow-400 border-yellow-500/20';
      case 'debug': return 'bg-blue-500/10 text-blue-400 border-blue-500/20';
      default: return 'bg-gray-500/10 text-gray-400 border-gray-500/20';
    }
  };

  return (
    <div className={cn('glass flex flex-1 flex-col h-full min-h-0 overflow-hidden rounded-2xl', expanded && 'fixed inset-4 z-50 glass-strong')}>
      {/* Pinned Console Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-border-primary shrink-0">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl border border-border-secondary bg-bg-tertiary/75 flex items-center justify-center">
            <Terminal className="w-5 h-5 text-text-primary" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-text-primary">{server.name}</h1>
            <div className="flex items-center gap-2 text-xs text-text-muted">
              <StatusBadge state={status?.state as any} size="sm" showLabel />
              {status?.pid && <Badge variant="neutral" size="sm" className="font-mono">PID: {status.pid}</Badge>}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Select
            value={filter}
            onChange={(e) => setFilter(e.target.value as any)}
            options={[
              { value: 'all', label: 'All Levels' },
              { value: 'info', label: 'Info' },
              { value: 'warn', label: 'Warn' },
              { value: 'error', label: 'Error' },
            ]}
            fullWidth={false}
            className="w-32"
          />
          <Input
            placeholder="Filter output…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            leftIcon={<Search className="w-4 h-4" />}
            fullWidth={false}
            className="w-48"
          />
          <ToggleButton
            pressed={autoScroll}
            onChange={setAutoScroll}
            variant="secondary"
            size="icon"
            className="h-10 w-10"
            aria-label={autoScroll ? 'Disable auto-scroll' : 'Enable auto-scroll'}
          >
            {autoScroll ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </ToggleButton>
          <Button variant="ghost" size="icon" onClick={handleCopyLogs} aria-label="Copy logs">
            <Copy className="w-4 h-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={handleDownloadLogs} aria-label="Download logs">
            <Download className="w-4 h-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={handleClearLogs} aria-label="Clear logs">
            <Trash2 className="w-4 h-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => setExpanded(!expanded)} aria-label={expanded ? 'Minimize' : 'Maximize'}>
            {expanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </Button>
        </div>
      </div>

      {/* Isolated Scrollable Log Output Container */}
      <div
        ref={containerRef}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-4 sm:p-5 font-mono text-sm bg-bg-primary/45 scrollbar-thin"
        style={{ fontFamily: 'var(--font-mono)' }}
      >
        <div className="space-y-1 min-w-0">
          {filteredLogs.length === 0 ? (
            <div className="flex items-center justify-center h-56 text-text-muted/50">
              <div className="text-center">
                <Terminal className="w-12 h-12 mx-auto mb-3 opacity-50" />
                <p>No console output yet</p>
                <p className="text-xs mt-1">Start the server to see logs here</p>
              </div>
            </div>
          ) : (
            filteredLogs.slice().reverse().map((log, index) => (
              <div
                key={`${log.id}-${index}`}
                className={cn(
                  'flex items-start gap-2 px-2 py-0.5 rounded min-w-0',
                  'hover:bg-bg-tertiary/50 transition-colors',
                  getLevelColor(log.level)
                )}
              >
                <span className="text-text-muted/50 shrink-0 font-mono text-xs w-20">
                  {formatDateTime(log.timestamp).split(', ')[1]}
                </span>
                <span className={cn('px-1.5 py-0.5 rounded text-xs font-medium shrink-0', getLevelBadge(log.level))}>
                  {log.level.toUpperCase()}
                </span>
                <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] whitespace-pre-wrap text-sm leading-relaxed">
                  {log.message}
                </span>
              </div>
            ))
          )}
          <div ref={logsEndRef} />
        </div>
      </div>

      {/* Pinned Bottom Command Input Bar */}
      <div className="shrink-0 border-t border-border-primary glass-strong p-3.5">
        <div className="flex items-center gap-2.5">
          <span className="text-text-primary font-mono text-sm font-bold shrink-0">&gt;_</span>
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            className="flex-1 min-w-0 bg-transparent border-none text-text-primary placeholder-text-muted font-mono text-sm focus:outline-none"
            placeholder="Enter command… (↑/↓ for history)"
            disabled={status?.state !== 'running'}
          />
          <Button
            variant="primary"
            size="icon"
            onClick={handleSendCommand}
            disabled={!input.trim() || status?.state !== 'running'}
            aria-label="Send command"
          >
            <Send className="w-4 h-4" />
          </Button>
        </div>
        {status?.state !== 'running' && (
          <p className="text-xs text-text-muted mt-1 text-center">
            Server is not running. Start the server to send commands.
          </p>
        )}
      </div>
    </div>
  );
}

// ========================================
// Console Panel (for embedding in server detail)
// ========================================

export function ConsolePanel({ serverId }: { serverId: string }) {
  const { servers, statuses } = useServersStore();
  const server = servers[serverId];
  const status = statuses[serverId];

  if (!server) return null;

  return <ConsoleView server={server} status={status} />;
}