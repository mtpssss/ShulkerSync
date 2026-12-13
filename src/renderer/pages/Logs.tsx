import { useState, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  FileText,
  Filter,
  Search,
  Download,
  Copy,
  Trash2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Loader2,
  AlertCircle,
  Info,
  AlertTriangle,
  Bug,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { Card } from '../components/ui/Card';
import { Button, IconButton, ToggleButton } from '../components/ui/Button';
import { Input, Select } from '../components/ui/Input';
import { Badge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Portal';
import { useServersStore, useUIStore } from '../lib/store';
import { useToast } from '../components/ui/Toast';
import { formatDateTime, generateId } from '../lib/utils';
import type { LogEntry } from '../lib/types';

// ========================================
// Logs Page
// ========================================

export function LogsPage() {
  const { serverId } = useParams<{ serverId: string }>();
  const navigate = useNavigate();
  const { servers, logs } = useServersStore();

  const server = serverId ? servers[serverId] : null;
  const serverLogs = serverId ? logs[serverId] || [] : [];

  if (!server) {
    return (
      <div className="flex items-center justify-center h-full">
        <Card variant="glass" padding="xl" className="text-center max-w-md">
          <FileText className="w-16 h-16 text-text-muted/50 mx-auto mb-4" />
          <h2 className="text-xl font-semibold text-text-primary mb-2">No Server Selected</h2>
          <p className="text-text-muted mb-6">Select a server to view its logs.</p>
          <Button variant="primary" leftIcon={<FileText className="w-4 h-4" />} asChild>
            <navigate to="/servers">Browse Servers</navigate>
          </Button>
        </Card>
      </div>
    );
  }

  return <LogsView server={server} logs={serverLogs} />;
}

// ========================================
// Logs View Component
// ========================================

interface LogsViewProps {
  server: { id: string; name: string };
  logs: LogEntry[];
}

function LogsView({ server, logs }: LogsViewProps) {
  const { addToast } = useToast();
  const [filter, setFilter] = useState<'all' | 'info' | 'warn' | 'error' | 'debug'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showTimestamps, setShowTimestamps] = useState(true);
  const [wrapLines, setWrapLines] = useState(true);

  const filteredLogs = useMemo(() => {
    return logs
      .filter(log => filter === 'all' || log.level === filter)
      .filter(log => !searchQuery || log.message.toLowerCase().includes(searchQuery.toLowerCase()));
  }, [logs, filter, searchQuery]);

  const stats = useMemo(() => ({
    total: logs.length,
    info: logs.filter(l => l.level === 'info').length,
    warn: logs.filter(l => l.level === 'warn').length,
    error: logs.filter(l => l.level === 'error').length,
    debug: logs.filter(l => l.level === 'debug').length,
  }), [logs]);

  const handleClearLogs = () => {
    useServersStore.getState().clearLogs(server.id);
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
    a.download = `${server.name}-logs-${Date.now()}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const getLevelIcon = (level: LogEntry['level']) => {
    switch (level) {
      case 'error': return <AlertCircle className="w-4 h-4 text-red-400" />;
      case 'warn': return <AlertTriangle className="w-4 h-4 text-yellow-400" />;
      case 'debug': return <Bug className="w-4 h-4 text-blue-400" />;
      default: return <Info className="w-4 h-4 text-gray-400" />;
    }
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
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 p-4 border-b border-border-primary bg-bg-secondary/50">
        <div className="flex items-center gap-4">
          <div className="w-10 h-10 rounded-xl bg-accent-primary/10 flex items-center justify-center">
            <FileText className="w-5 h-5 text-accent-primary" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-text-primary">{server.name}</h1>
            <p className="text-sm text-text-muted">{logs.length} total entries • {filteredLogs.length} filtered</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 border border-border-primary rounded-xl overflow-hidden">
            {(['all', 'info', 'warn', 'error', 'debug'] as const).map(f => (
              <ToggleButton
                key={f}
                pressed={filter === f}
                onChange={(v) => v && setFilter(f)}
                variant="ghost"
                size="sm"
                className={cn(
                  'text-xs',
                  filter === f && f !== 'all' && getLevelBadge(f).replace('bg-', 'data-[pressed=true]:bg-')
                )}
              >
                {f.charAt(0).toUpperCase() + f.slice(1)}
              </ToggleButton>
            ))}
          </div>

          <Input
            placeholder="Search logs..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            leftIcon={<Search className="w-4 h-4" />}
            className="w-64"
          />

          <div className="flex items-center gap-1 border border-border-primary rounded-xl overflow-hidden">
            <ToggleButton
              pressed={showTimestamps}
              onChange={setShowTimestamps}
              variant="ghost"
              size="icon"
              aria-label={showTimestamps ? 'Hide timestamps' : 'Show timestamps'}
            >
              <span className="text-xs font-mono">00:00</span>
            </ToggleButton>
            <ToggleButton
              pressed={wrapLines}
              onChange={setWrapLines}
              variant="ghost"
              size="icon"
              aria-label={wrapLines ? 'Disable line wrap' : 'Enable line wrap'}
            >
              {wrapLines ? <span className="text-xs">↩</span> : <span className="text-xs">→</span>}
            </ToggleButton>
          </div>

          <Button variant="ghost" size="icon" onClick={handleCopyLogs} aria-label="Copy logs">
            <Copy className="w-4 h-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={handleDownloadLogs} aria-label="Download logs">
            <Download className="w-4 h-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={handleClearLogs} aria-label="Clear logs">
            <Trash2 className="w-4 h-4" />
          </Button>
        </div>
      </div>

      {/* Stats Bar */}
      <div className="flex items-center gap-4 px-4 py-2 border-b border-border-primary bg-bg-secondary/30 text-xs text-text-muted">
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-gray-400" />
          Info: {stats.info}
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-yellow-400" />
          Warn: {stats.warn}
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-red-400" />
          Error: {stats.error}
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-blue-400" />
          Debug: {stats.debug}
        </span>
      </div>

      {/* Log Entries */}
      <div className="flex-1 overflow-auto p-4">
        {filteredLogs.length === 0 ? (
          <div className="flex items-center justify-center h-64 text-text-muted/50">
            <div className="text-center">
              <FileText className="w-12 h-12 mx-auto mb-3 opacity-50" />
              <p>No logs match your filters</p>
              <p className="text-xs mt-1">Try adjusting the filter or search</p>
            </div>
          </div>
        ) : (
          <div className="space-y-1 font-mono text-sm" style={{ fontFamily: 'var(--font-mono)' }}>
            {filteredLogs.slice().reverse().map((log, index) => (
              <LogEntryRow
                key={`${log.id}-${index}`}
                log={log}
                index={index}
                showTimestamps={showTimestamps}
                wrapLines={wrapLines}
                expanded={expanded === log.id}
                onToggleExpand={() => setExpanded(expanded === log.id ? null : log.id)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ========================================
// Log Entry Row
// ========================================

interface LogEntryRowProps {
  log: LogEntry;
  index: number;
  showTimestamps: boolean;
  wrapLines: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
}

function LogEntryRow({ log, showTimestamps, wrapLines, expanded, onToggleExpand }: LogEntryRowProps) {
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

  const getLevelIcon = (level: LogEntry['level']) => {
    switch (level) {
      case 'error': return '❌';
      case 'warn': return '⚠️';
      case 'debug': return '🔍';
      default: return 'ℹ️';
    }
  };

  return (
    <div
      className={cn(
        'flex items-start gap-3 px-2 py-1.5 rounded-lg',
        'hover:bg-bg-tertiary/50 transition-colors',
        'border-l-2 border-transparent hover:border-accent-primary/50',
        getLevelColor(log.level)
      )}
      style={{ whiteSpace: wrapLines ? 'pre-wrap' : 'pre' }}
    >
      {showTimestamps && (
        <span className="text-text-muted/50 shrink-0 font-mono text-xs w-20 select-none">
          {formatDateTime(log.timestamp).split(', ')[1]}
        </span>
      )}
      <span className={cn('px-2 py-0.5 rounded text-xs font-medium shrink-0 select-none', getLevelBadge(log.level))}>
        {log.level.toUpperCase()}
      </span>
      <span className="flex-1 break-all text-sm leading-relaxed select-text" onClick={onToggleExpand}>
        {log.message}
      </span>
      {log.message.length > 200 && (
        <IconButton
          variant="ghost"
          size="sm"
          onClick={onToggleExpand}
          aria-label={expanded ? 'Collapse' : 'Expand'}
        >
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </IconButton>
      )}
    </div>
  );
}