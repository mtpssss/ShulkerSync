import { useState, useRef, useEffect, useImperativeHandle, forwardRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { listen } from '@tauri-apps/api/event';
import {
  Terminal,
  Send,
  Trash2,
  Copy,
  Download,
  Search,
  ChevronUp,
  ChevronDown,
  Filter,
  X,
  Loader2,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { Card } from '../components/ui/Card';
import { Button, IconButton, ToggleButton } from '../components/ui/Button';
import { Input, Select } from '../components/ui/Input';
import { Badge, StatusBadge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Portal';
import { useServersStore, useUIStore } from '../lib/store';
import { useToast } from '../components/ui/Toast';
import { formatDateTime, generateId } from '../lib/utils';
import { sendServerCommand } from '../lib/minecraftApi';
import type { LogEntry, ConsoleCommand } from '../lib/types';

// ========================================
// Console Page
// ========================================

export function ConsolePage() {
  const { serverId } = useParams<{ serverId: string }>();
  const navigate = useNavigate();
  const { servers, statuses } = useServersStore();

  const server = serverId ? servers[serverId] : null;
  const status = serverId ? statuses[serverId] : null;

  if (!server) {
    return (
      <div className="flex items-center justify-center h-full">
        <Card variant="glass" padding="xl" className="text-center max-w-md">
          <Terminal className="w-16 h-16 text-text-muted/50 mx-auto mb-4" />
          <h2 className="text-xl font-semibold text-text-primary mb-2">No Server Selected</h2>
          <p className="text-text-muted mb-6">Select a server from the sidebar to access the console.</p>
          <Button variant="primary" leftIcon={<Terminal className="w-4 h-4" />} onClick={() => navigate('/servers')}>
            Browse Servers
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <ConsoleView server={server} status={status} />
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
  const { logs, addLog, clearLogs: clearLogsAction } = useServersStore();
  const { addToast } = useToast();

  const serverLogs = logs[server.id] || [];
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [filter, setFilter] = useState<'all' | 'info' | 'warn' | 'error'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [commandHistory, setCommandHistory] = useState<ConsoleCommand[]>([]);

  const logsEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    listen<LogEntry>('server-log', event => {
      if (event.payload.serverId === server.id) {
        addLog({
          ...event.payload,
          timestamp: new Date(event.payload.timestamp),
        });
      }
    }).then(stopListening => {
      if (disposed) stopListening();
      else unlisten = stopListening;
    }).catch(cause => {
      addToast({ type: 'error', title: 'Console unavailable', message: String(cause) });
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [server.id, addLog, addToast]);

  const filteredLogs = serverLogs
    .filter(log => filter === 'all' || log.level === filter)
    .filter(log => !searchQuery || log.message.toLowerCase().includes(searchQuery.toLowerCase()));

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
    <div className={cn('flex flex-col h-full', expanded && 'fixed inset-4 z-50 bg-bg-primary')}>
      {/* Header */}
      <div className="flex items-center justify-between p-4 border-b border-border-primary bg-bg-secondary/50 flex-shrink-0">
        <div className="flex items-center gap-4">
          <div className="w-10 h-10 rounded-xl bg-accent-primary/10 flex items-center justify-center">
            <Terminal className="w-5 h-5 text-accent-primary" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-text-primary">{server.name}</h1>
            <div className="flex items-center gap-2 text-sm text-text-muted">
              <StatusBadge state={status?.state as any} size="sm" showLabel />
              {status?.pid && <Badge variant="neutral" className="font-mono">PID: {status.pid}</Badge>}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden sm:flex items-center gap-2">
            <Select
              value={filter}
              onChange={(e) => setFilter(e.target.value as any)}
              options={[
                { value: 'all', label: 'All' },
                { value: 'info', label: 'Info' },
                { value: 'warn', label: 'Warn' },
                { value: 'error', label: 'Error' },
              ]}
              className="w-28"
            />
            <Input
              placeholder="Search..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              leftIcon={<Search className="w-4 h-4" />}
              className="w-48"
            />
          </div>
          <ToggleButton
            pressed={autoScroll}
            onChange={setAutoScroll}
            variant="ghost"
            size="icon"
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

      {/* Console Output */}
      <div className="flex-1 overflow-hidden relative" ref={containerRef}>
        <div className="h-full overflow-y-auto p-4 font-mono text-sm bg-bg-primary" style={{ fontFamily: 'var(--font-mono)' }}>
          <div className="space-y-1 min-h-full">
            {filteredLogs.length === 0 ? (
              <div className="flex items-center justify-center h-64 text-text-muted/50">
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
                    'flex items-start gap-2 px-2 py-0.5 rounded',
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
                  <span className="flex-1 break-all whitespace-pre-wrap text-sm leading-relaxed">
                    {log.message}
                  </span>
                </div>
              ))
            )}
            <div ref={logsEndRef} />
          </div>
        </div>

        {/* Input Area */}
        <div className="absolute bottom-0 left-0 right-0 border-t border-border-primary bg-bg-secondary/95 backdrop-blur-sm p-3">
          <div className="flex items-center gap-2">
            <span className="text-green-400 font-mono text-sm shrink-0">&gt;</span>
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              className="flex-1 bg-transparent border-none text-white font-mono text-sm focus:outline-none"
              placeholder="Enter command... (↑/↓ for history)"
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