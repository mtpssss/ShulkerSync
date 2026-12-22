import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FolderGit2,
  Github,
  Loader2,
  MessageSquare,
  Play,
  RefreshCw,
  Send,
  Server,
  Shield,
  Sliders,
  Terminal,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  GitBranch,
  Check,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { cn, generateId } from '../lib/utils';
import { Card } from '../components/ui/Card';
import { InteractiveGlassCard } from '../components/ui/InteractiveGlassCard';
import { Button } from '../components/ui/Button';
import { Input, Switch } from '../components/ui/Input';
import { Badge } from '../components/ui/Badge';
import { RollingNumber } from '../components/ui/RollingNumber';
import { GithubAvatar } from '../components/ui/SafeImage';
import { AsciiDivider, AsciiEmptyState, MinecraftPixelIcon, serverTypeToPixelIcon } from '../components/ui/MinecraftArt';
import { useGithubAccountStore, useServersStore } from '../lib/store';
import { useToast } from '../components/ui/Toast';
import {
  acceptGithubFriendRequest,
  declineGithubFriendRequest,
  discoverSharedServers,
  listIncomingFriendRequests,
  loadGithubFriends,
  materializeSharedServer,
  openExternalUrl,
  saveGithubFriends,
  sendGithubFriendRequest,
  setServerAcl,
  updateServerFriendAcl,
  type IncomingFriendRequest,
} from '../lib/minecraftApi';
import {
  DEFAULT_BACKUP_CONFIG,
  DEFAULT_GIT_CONFIG,
  DEFAULT_JAVA_CONFIG,
  DEFAULT_MEMORY_CONFIG,
  DEFAULT_NETWORK_CONFIG,
  type FriendRecord,
  type ServerAclPermissions,
  type ServerConfig,
  type ServerType,
  type SharedServerRecord,
} from '../lib/types';

const SNAPPY_EASE = [0.22, 1, 0.36, 1] as const;

const DEFAULT_ACL: ServerAclPermissions = {
  canStartStop: false,
  canSyncWorld: false,
  canEditConfigMods: false,
  canViewLogs: false,
};

function parseGithubRepoFullName(repoUrl?: string): string {
  if (!repoUrl) return '';
  const match = repoUrl.match(/github\.com[/:]([^/]+\/[^/.]+?)(?:\.git)?$/i);
  if (match) return match[1];
  if (/^[^/\s]+\/[^/\s]+$/.test(repoUrl.trim())) return repoUrl.trim();
  return '';
}

export function FriendsPage() {
  const navigate = useNavigate();
  const { addToast } = useToast();
  const {
    authMode,
    user,
    repository,
    friends,
    incomingFriendRequests,
    sharedServers,
    setFriends,
    setIncomingFriendRequests,
    setSharedServers,
  } = useGithubAccountStore();
  const { servers, addServer, updateServer } = useServersStore();

  const [usernameInput, setUsernameInput] = useState('');
  const [addingFriend, setAddingFriend] = useState(false);
  const [loadingFriends, setLoadingFriends] = useState(false);
  const [copiedInviteCode, setCopiedInviteCode] = useState(false);
  const [processingRequestKey, setProcessingRequestKey] = useState<string | null>(null);
  const [scanningShared, setScanningShared] = useState(false);
  const [expandedFriend, setExpandedFriend] = useState<string | null>(null);
  const [savingAclKey, setSavingAclKey] = useState<string | null>(null);
  const [repoOverrides, setRepoOverrides] = useState<Record<string, string>>({});

  const isGuest = authMode !== 'github' || !user || !repository;
  const ownedServers = Object.values(servers).filter(s => !s.sharedOwner);

  const refreshSocialState = async (repoFullName: string) => {
    setLoadingFriends(true);
    try {
      const incoming = await listIncomingFriendRequests(repoFullName).catch(
        () => [] as IncomingFriendRequest[],
      );
      setIncomingFriendRequests(incoming);
      const loadedFriends = await loadGithubFriends(repoFullName).catch(() => null);
      if (loadedFriends) setFriends(loadedFriends);
    } finally {
      setLoadingFriends(false);
    }
  };

  useEffect(() => {
    if (isGuest || !repository) return;
    void refreshSocialState(repository.fullName);
  }, [isGuest, repository?.fullName]);

  if (isGuest) {
    return (
      <div className="mx-auto max-w-3xl py-8 animate-in">
        <AsciiEmptyState
          preset="ender-chest"
          tag="GUEST MODE · CLOUD DISABLED"
          title="Friends & Shared Servers are unavailable in Guest Mode"
          description="Sign in with GitHub and bind a private storage repository to add friends, manage granular server ACL permissions, and automatically receive shared servers—100% free via GitHub API."
          action={
            <Button
              variant="primary"
              leftIcon={<Github className="h-4 w-4" />}
              onClick={() => navigate('/settings?tab=account')}
            >
              Sign in with GitHub
            </Button>
          }
        />
      </div>
    );
  }

  const handleAddFriend = async () => {
    const clean = usernameInput
      .trim()
      .replace(/^(shulker-invite:|shulker:|https?:\/\/github\.com\/|github\.com\/)/i, '')
      .replace(/^@/, '')
      .split('/')[0]
      .trim();
    if (!clean) return;
    if (clean.toLowerCase() === user.login.toLowerCase()) {
      addToast({ type: 'warning', title: 'Cannot add yourself', message: 'Enter a friend’s GitHub username.' });
      return;
    }
    if (friends.some(f => f.username.toLowerCase() === clean.toLowerCase())) {
      addToast({ type: 'info', title: `@${clean} is already in your friends list` });
      return;
    }
    setAddingFriend(true);
    try {
      const record = await sendGithubFriendRequest(repository.fullName, clean);
      const next = friends.some(f => f.username.toLowerCase() === record.username.toLowerCase())
        ? friends
        : [record, ...friends];
      setFriends(next);
      setUsernameInput('');
      setExpandedFriend(record.username);
      addToast({
        type: 'success',
        title: `Friend request sent to @${record.username}`,
        message: 'They will see your incoming request in Friends & ACL and can accept it in one click.',
      });
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not send friend request', message: String(cause) });
    } finally {
      setAddingFriend(false);
    }
  };

  const handleAcceptRequest = async (req: IncomingFriendRequest) => {
    const key = `${req.fromUsername}:${req.invitationId ?? 'none'}`;
    setProcessingRequestKey(key);
    try {
      const updatedFriends = await acceptGithubFriendRequest(repository.fullName, req);
      setFriends(updatedFriends);
      setIncomingFriendRequests(
        incomingFriendRequests.filter(
          item => item.fromUsername.toLowerCase() !== req.fromUsername.toLowerCase(),
        ),
      );
      addToast({
        type: 'success',
        title: `Accepted @${req.fromUsername}`,
        message: 'Mutual friendship established! Scanning shared servers…',
      });
      await handleScanSharedServers();
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not accept request', message: String(cause) });
    } finally {
      setProcessingRequestKey(null);
    }
  };

  const handleDeclineRequest = async (req: IncomingFriendRequest) => {
    const key = `${req.fromUsername}:${req.invitationId ?? 'none'}`;
    setProcessingRequestKey(key);
    try {
      await declineGithubFriendRequest(req.invitationId);
      setIncomingFriendRequests(
        incomingFriendRequests.filter(
          item => item.fromUsername.toLowerCase() !== req.fromUsername.toLowerCase(),
        ),
      );
      addToast({ type: 'info', title: `Declined request from @${req.fromUsername}` });
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not decline request', message: String(cause) });
    } finally {
      setProcessingRequestKey(null);
    }
  };

  const handleCopyInviteCode = async () => {
    const code = `shulker:@${user.login}`;
    await navigator.clipboard.writeText(code).catch(() => {});
    setCopiedInviteCode(true);
    addToast({
      type: 'success',
      title: 'Invite code copied',
      message: `Send "${code}" to your friend — they only need to paste it once.`,
    });
    window.setTimeout(() => setCopiedInviteCode(false), 2000);
  };

  const handleRemoveFriend = async (username: string) => {
    const next = friends.filter(f => f.username !== username);
    try {
      await saveGithubFriends(repository.fullName, next);
      setFriends(next);
      if (expandedFriend === username) setExpandedFriend(null);
      addToast({ type: 'success', title: `Removed @${username}` });
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not update friends list', message: String(cause) });
    }
  };

  const togglePermissionLocal = (
    username: string,
    serverId: string,
    key: keyof ServerAclPermissions,
    value: boolean
  ) => {
    const next = friends.map(friend => {
      if (friend.username !== username) return friend;
      const current = friend.serverPermissions[serverId] ?? { ...DEFAULT_ACL };
      return {
        ...friend,
        serverPermissions: {
          ...friend.serverPermissions,
          [serverId]: {
            ...current,
            [key]: value,
          },
        },
      };
    });
    setFriends(next);
  };

  const handleApplyServerAcl = async (friend: FriendRecord, server: ServerConfig) => {
    const repoPath =
      repoOverrides[server.id]?.trim() ||
      parseGithubRepoFullName(server.git.repoUrl) ||
      repository.fullName;

    const perms = friend.serverPermissions[server.id] ?? { ...DEFAULT_ACL };
    const key = `${friend.username}:${server.id}`;
    setSavingAclKey(key);
    try {
      const result = await updateServerFriendAcl({
        serverRepoFullName: repoPath,
        serverId: server.id,
        serverName: server.name,
        minecraftVersion: server.version,
        loader: server.type,
        friendUsername: friend.username,
        permissions: perms,
      });
      await saveGithubFriends(repository.fullName, friends);
      addToast({
        type: 'success',
        title: `ACL updated for @${friend.username}`,
        message: `${server.name}: collaborator ${result.collaboratorAction} on ${result.repositoryFullName}`,
      });
    } catch (cause) {
      addToast({ type: 'error', title: 'ACL update failed', message: String(cause) });
    } finally {
      setSavingAclKey(null);
    }
  };

  const handleScanSharedServers = async () => {
    setScanningShared(true);
    try {
      const discovered = await discoverSharedServers();
      setSharedServers(discovered);

      // Sync discovered ACLs into local server entries if already added
      for (const shared of discovered) {
        const existing = Object.values(servers).find(
          s => s.id === shared.serverId || s.sharedRepository === shared.repositoryFullName
        );
        if (existing) {
          updateServer(existing.id, {
            aclPermissions: shared.permissions,
            sharedOwner: shared.owner,
            sharedRepository: shared.repositoryFullName,
          });
          await setServerAcl(existing.id, shared.permissions).catch(() => {});
        }
      }

      addToast({
        type: 'success',
        title: 'Shared servers scanned',
        message: discovered.length
          ? `Found ${discovered.length} shared server${discovered.length === 1 ? '' : 's'} with active ACLs.`
          : 'No shared servers found yet. Ask a friend to grant you permissions.',
      });
    } catch (cause) {
      addToast({ type: 'error', title: 'Discovery failed', message: String(cause) });
    } finally {
      setScanningShared(false);
    }
  };

  const handleImportSharedServer = async (shared: SharedServerRecord) => {
    const existing = servers[shared.serverId];
    if (existing) {
      updateServer(existing.id, {
        aclPermissions: shared.permissions,
        sharedOwner: shared.owner,
        sharedRepository: shared.repositoryFullName,
      });
      await setServerAcl(existing.id, shared.permissions).catch(() => {});
      navigate(`/servers/${existing.id}/console`);
      return;
    }

    const validTypes: ServerType[] = [
      'vanilla', 'forge', 'fabric', 'neoforge', 'quilt', 'paper', 'spigot', 'purpur', 'custom',
    ];
    const loader = validTypes.includes(shared.loader as ServerType)
      ? (shared.loader as ServerType)
      : 'vanilla';

    const imported: ServerConfig = {
      id: shared.serverId || generateId('srv_'),
      name: `${shared.serverName} (@${shared.owner})`,
      type: loader,
      version: shared.minecraftVersion || '1.21.1',
      java: { ...DEFAULT_JAVA_CONFIG },
      memory: { ...DEFAULT_MEMORY_CONFIG },
      jvmArgs: [],
      serverJar: 'server.jar',
      serverDir: `Shared/${shared.owner}/${shared.serverName}`,
      network: { ...DEFAULT_NETWORK_CONFIG },
      git: {
        ...DEFAULT_GIT_CONFIG,
        enabled: true,
        repoUrl: `https://github.com/${shared.repositoryFullName}.git`,
        branch: shared.gitBranch || `server/${shared.serverId.replace(/[^a-zA-Z0-9_-]/g, '-')}`,
        autoSync: false,
        syncOnStart: true,
        syncOnStop: true,
      },
      backups: { ...DEFAULT_BACKUP_CONFIG },
      scheduling: [],
      mods: [],
      plugins: [],
      worlds: [],
      properties: {},
      createdAt: new Date(),
      updatedAt: new Date(),
      tags: ['shared', `@${shared.owner}`],
      favorite: false,
      sharedOwner: shared.owner,
      sharedRepository: shared.repositoryFullName,
      aclPermissions: shared.permissions,
    };
    addServer(imported);
    await setServerAcl(imported.id, shared.permissions).catch(() => {});
    addToast({
      type: 'info',
      title: `Syncing shared server "${shared.serverName}"…`,
      message: 'Cloning repository and preparing local server files.',
    });
    try {
      const materialized = await materializeSharedServer(imported);
      updateServer(imported.id, {
        serverDir: materialized.serverDir,
        serverJar: materialized.serverJar || imported.serverJar,
      });
      addToast({
        type: 'success',
        title: `Shared server "${shared.serverName}" ready`,
        message: 'Synced locally with active ACL permissions. Ready to start!',
      });
    } catch (cause) {
      addToast({
        type: 'warning',
        title: `Added "${shared.serverName}" (sync pending)`,
        message: `Will sync automatically when you click Start. (${String(cause)})`,
      });
    }
    navigate('/servers');
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 animate-in">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2 font-mono text-xs text-accent-primary">
            <Shield className="h-3.5 w-3.5" />
            <span>GITHUB API ACL · ZERO BACKEND</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-text-primary">
            Friends &amp; Server Permissions
          </h1>
          <p className="mt-1 text-sm text-text-muted">
            Add GitHub friends and assign granular per-server permissions. Collaborator invites and{' '}
            <code className="font-mono text-text-secondary">shulkersync/acl.json</code> are managed automatically.
          </p>
        </div>

        <Button
          variant="secondary"
          onClick={() => {
            void refreshSocialState(repository.fullName);
            void handleScanSharedServers();
          }}
          disabled={scanningShared || loadingFriends}
          leftIcon={
            scanningShared || loadingFriends ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )
          }
        >
          {scanningShared ? 'Scanning…' : 'Sync Requests & Shared Servers'}
        </Button>
      </div>

      {/* Incoming Friend Requests */}
      <AnimatePresence>
        {incomingFriendRequests.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: SNAPPY_EASE }}
            className="space-y-3"
          >
            <div className="flex items-center gap-2">
              <AsciiDivider
                label={`Incoming Friend Requests (${incomingFriendRequests.length})`}
                className="flex-1"
              />
              <Badge variant="warning" size="sm">
                <Bell className="h-3 w-3" /> {incomingFriendRequests.length} pending
              </Badge>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {incomingFriendRequests.map(req => {
                const reqKey = `${req.fromUsername}:${req.invitationId ?? 'none'}`;
                const busy = processingRequestKey === reqKey;
                return (
                  <InteractiveGlassCard key={reqKey} padding="md" tiltDegree={2.2}>
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <GithubAvatar
                          src={req.avatarUrl}
                          login={req.fromUsername}
                          size={42}
                          className="rounded-xl border border-border-secondary"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="truncate font-semibold text-text-primary">
                              @{req.fromUsername}
                            </p>
                            <Badge variant="neutral" size="sm" className="font-mono text-[10px]">
                              Request
                            </Badge>
                          </div>
                          <p className="truncate font-mono text-[11px] text-text-muted">
                            {req.repositoryFullName}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={busy}
                          leftIcon={
                            busy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <UserCheck className="h-3.5 w-3.5" />
                            )
                          }
                          onClick={() => void handleAcceptRequest(req)}
                        >
                          Accept
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          leftIcon={<X className="h-3.5 w-3.5" />}
                          onClick={() => void handleDeclineRequest(req)}
                        >
                          Decline
                        </Button>
                      </div>
                    </div>
                  </InteractiveGlassCard>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Send Friend Invite + Copy My Invite Code */}
      <InteractiveGlassCard padding="lg" tiltDegree={1.6} hoverLift={-2} hoverScale={1.003}>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
          <Input
            label="Send Friend Invite (GitHub Username or Invite Code)"
            placeholder="e.g. octocat, @octocat, or shulker:@octocat"
            value={usernameInput}
            onChange={e => setUsernameInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') void handleAddFriend();
            }}
            leftIcon={<Github className="h-4 w-4" />}
            className="flex-1"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              onClick={() => void handleAddFriend()}
              disabled={addingFriend || !usernameInput.trim()}
              leftIcon={
                addingFriend ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <UserPlus className="h-4 w-4" />
                )
              }
            >
              {addingFriend ? 'Sending…' : 'Send Invite'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void handleCopyInviteCode()}
              leftIcon={
                copiedInviteCode ? (
                  <Check className="h-4 w-4 text-semantic-success" />
                ) : (
                  <Copy className="h-4 w-4" />
                )
              }
              title={`Copy your invite code: shulker:@${user.login}`}
            >
              {copiedInviteCode ? 'Copied!' : `Copy Invite (shulker:@${user.login})`}
            </Button>
          </div>
        </div>
        <p className="mt-2.5 text-xs text-text-muted">
          Only one person needs to send an invite. Your friend will receive an instant notification and can click{' '}
          <span className="font-semibold text-text-secondary">Accept</span> to establish mutual friendship automatically.
        </p>
      </InteractiveGlassCard>

      {/* Friends List + Granular ACL Panel */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <AsciiDivider label={`Your Friends (${friends.length})`} className="flex-1" />
          {loadingFriends && <Loader2 className="ml-3 h-4 w-4 animate-spin text-text-muted" />}
        </div>

        {friends.length === 0 ? (
          <AsciiEmptyState
            preset="enderman"
            tag="NO FRIENDS YET"
            title="Your friend list is empty"
            description="Add a friend by their GitHub username above to grant granular server access without sharing tokens or manually choosing contributor repositories."
          />
        ) : (
          <div className="space-y-3">
            {friends.map(friend => {
              const isExpanded = expandedFriend === friend.username;
              const grantedCount = Object.values(friend.serverPermissions).filter(
                p => p.canStartStop || p.canSyncWorld || p.canEditConfigMods || p.canViewLogs
              ).length;

              return (
                <Card key={friend.username} padding="none" className="overflow-hidden bg-bg-secondary">
                  {/* Friend Row */}
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => setExpandedFriend(isExpanded ? null : friend.username)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setExpandedFriend(isExpanded ? null : friend.username);
                      }
                    }}
                    className="flex cursor-pointer flex-wrap items-center justify-between gap-3 p-4 hover:bg-bg-tertiary/40 transition-colors"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <GithubAvatar
                        src={friend.avatarUrl}
                        login={friend.username}
                        size={40}
                        className="rounded-lg"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-text-primary">
                            @{friend.username}
                          </span>
                          <Badge
                            variant={friend.status === 'pending' ? 'warning' : 'success'}
                            size="sm"
                            className="font-mono text-[10px]"
                          >
                            {friend.status === 'pending' ? 'Invite Sent' : 'Mutual'}
                          </Badge>
                          <Badge variant={grantedCount > 0 ? 'primary' : 'neutral'} size="sm">
                            <RollingNumber value={grantedCount} /> server{grantedCount === 1 ? '' : 's'} shared
                          </Badge>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-3 font-mono text-xs text-text-muted">
                          {friend.discordTag && (
                            <span className="inline-flex items-center gap-1 text-text-secondary">
                              <MessageSquare className="h-3 w-3 text-accent-primary" />
                              Discord: {friend.discordTag}
                            </span>
                          )}
                          {friend.telegramTag && (
                            <span className="inline-flex items-center gap-1 text-text-secondary">
                              <Send className="h-3 w-3 text-semantic-info" />
                              TG: {friend.telegramTag}
                            </span>
                          )}
                          {!friend.discordTag && !friend.telegramTag && (
                            <span>GitHub collaborator ACL ready</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={e => {
                          e.stopPropagation();
                          void openExternalUrl(friend.htmlUrl);
                        }}
                        aria-label={`Open @${friend.username} on GitHub`}
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={e => {
                          e.stopPropagation();
                          void handleRemoveFriend(friend.username);
                        }}
                        aria-label={`Remove @${friend.username}`}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-semantic-error" />
                      </Button>
                      <span className="inline-flex items-center gap-1 rounded-md border border-border-primary bg-bg-tertiary px-2.5 py-1 font-mono text-xs text-text-secondary">
                        ACL
                        {isExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                      </span>
                    </div>
                  </div>

                  {/* Granular ACL Matrix Drawer */}
                  <AnimatePresence initial={false}>
                    {isExpanded && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.18, ease: SNAPPY_EASE }}
                        className="overflow-hidden border-t border-border-primary bg-bg-primary/60"
                      >
                        <div className="space-y-4 p-4 sm:p-5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-mono text-xs uppercase tracking-wider text-text-muted">
                              Granular Server ACL Matrix for @{friend.username}
                            </p>
                            <span className="font-mono text-[11px] text-text-muted">
                              Auto-syncs GitHub Collaborators + shulkersync/acl.json
                            </span>
                          </div>

                          {ownedServers.length === 0 ? (
                            <p className="rounded-lg border border-dashed border-border-primary p-4 text-center text-sm text-text-muted">
                              Create a local server first to grant @{friend.username} permissions to it.
                            </p>
                          ) : (
                            <div className="space-y-3">
                              {ownedServers.map(server => {
                                const perms = friend.serverPermissions[server.id] ?? DEFAULT_ACL;
                                const key = `${friend.username}:${server.id}`;
                                const saving = savingAclKey === key;
                                const defaultRepo =
                                  parseGithubRepoFullName(server.git.repoUrl) || repository.fullName;

                                return (
                                  <div
                                    key={server.id}
                                    className="rounded-lg border border-border-primary bg-bg-secondary p-4 space-y-3"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                      <div className="flex items-center gap-2.5">
                                        <div className="flex h-8 w-8 items-center justify-center rounded-md border border-border-primary bg-bg-tertiary">
                                          <MinecraftPixelIcon
                                            type={serverTypeToPixelIcon(server.type)}
                                            className="h-5 w-5"
                                          />
                                        </div>
                                        <div>
                                          <p className="font-medium text-text-primary">{server.name}</p>
                                          <p className="font-mono text-xs text-text-muted">
                                            {server.type} · MC {server.version}
                                          </p>
                                        </div>
                                      </div>

                                      <div className="flex flex-wrap items-center gap-2">
                                        <div className="flex items-center gap-1.5 rounded-md border border-border-primary bg-bg-tertiary px-2 py-1">
                                          <FolderGit2 className="h-3.5 w-3.5 text-text-muted" />
                                          <input
                                            type="text"
                                            value={repoOverrides[server.id] ?? defaultRepo}
                                            onChange={e =>
                                              setRepoOverrides(prev => ({
                                                ...prev,
                                                [server.id]: e.target.value,
                                              }))
                                            }
                                            placeholder="owner/server-repo"
                                            aria-label={`Private GitHub repo for ${server.name}`}
                                            className="w-44 bg-transparent font-mono text-xs text-text-primary focus:outline-none"
                                          />
                                        </div>
                                        <Button
                                          type="button"
                                          variant="primary"
                                          size="sm"
                                          disabled={saving}
                                          onClick={() => void handleApplyServerAcl(friend, server)}
                                          leftIcon={
                                            saving ? (
                                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                            ) : (
                                              <Check className="h-3.5 w-3.5" />
                                            )
                                          }
                                        >
                                          {saving ? 'Syncing ACL…' : 'Apply ACL'}
                                        </Button>
                                      </div>
                                    </div>

                                    {/* 4 Granular Permission Toggles */}
                                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                                      <AclToggleTile
                                        icon={<Play className="h-3.5 w-3.5" />}
                                        label="Start / Stop"
                                        description="Control server & console"
                                        checked={perms.canStartStop}
                                        onChange={v =>
                                          togglePermissionLocal(friend.username, server.id, 'canStartStop', v)
                                        }
                                      />
                                      <AclToggleTile
                                        icon={<GitBranch className="h-3.5 w-3.5" />}
                                        label="Sync World"
                                        description="Pull & push world saves"
                                        checked={perms.canSyncWorld}
                                        onChange={v =>
                                          togglePermissionLocal(friend.username, server.id, 'canSyncWorld', v)
                                        }
                                      />
                                      <AclToggleTile
                                        icon={<Sliders className="h-3.5 w-3.5" />}
                                        label="Configs & Mods"
                                        description="Edit properties & mods"
                                        checked={perms.canEditConfigMods}
                                        onChange={v =>
                                          togglePermissionLocal(
                                            friend.username,
                                            server.id,
                                            'canEditConfigMods',
                                            v
                                          )
                                        }
                                      />
                                      <AclToggleTile
                                        icon={<Terminal className="h-3.5 w-3.5" />}
                                        label="View Logs"
                                        description="Read live server logs"
                                        checked={perms.canViewLogs}
                                        onChange={v =>
                                          togglePermissionLocal(friend.username, server.id, 'canViewLogs', v)
                                        }
                                      />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Discovered Shared Servers */}
      <div className="space-y-3 pt-2">
        <AsciiDivider label={`Shared With Me (${sharedServers.length})`} />

        {sharedServers.length === 0 ? (
          <Card padding="md" className="bg-bg-secondary/60 text-center">
            <Users className="mx-auto h-7 w-7 text-text-muted/60" />
            <p className="mt-2 text-sm font-medium text-text-primary">No shared servers discovered yet</p>
            <p className="mt-1 text-xs text-text-muted">
              When a friend grants you permissions on their server, click "Sync Shared Servers" to load it automatically with your ACL role.
            </p>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {sharedServers.map(shared => {
              const alreadyAdded = Boolean(servers[shared.serverId]);
              return (
                <InteractiveGlassCard key={`${shared.repositoryFullName}-${shared.serverId}`} padding="lg" tiltDegree={4.5} className="space-y-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border-primary bg-bg-tertiary">
                        <MinecraftPixelIcon
                          type={serverTypeToPixelIcon(shared.loader)}
                          className="h-6 w-6"
                        />
                      </div>
                      <div className="min-w-0">
                        <h3 className="truncate font-semibold text-text-primary">{shared.serverName}</h3>
                        <p className="truncate font-mono text-xs text-text-muted">
                          owner @{shared.owner} · {shared.repositoryFullName}
                        </p>
                      </div>
                    </div>
                    <Badge variant="primary" size="sm">
                      {shared.loader} {shared.minecraftVersion}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <PermissionPill label="Start/Stop" allowed={shared.permissions.canStartStop} />
                    <PermissionPill label="World Sync" allowed={shared.permissions.canSyncWorld} />
                    <PermissionPill label="Configs/Mods" allowed={shared.permissions.canEditConfigMods} />
                    <PermissionPill label="Logs" allowed={shared.permissions.canViewLogs} />
                  </div>

                  <div className="flex justify-end border-t border-border-primary pt-3">
                    <Button
                      variant={alreadyAdded ? 'secondary' : 'primary'}
                      size="sm"
                      leftIcon={<Server className="h-3.5 w-3.5" />}
                      onClick={() => void handleImportSharedServer(shared)}
                    >
                      {alreadyAdded ? 'Open Server' : 'Add to My Servers'}
                    </Button>
                  </div>
                </InteractiveGlassCard>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function AclToggleTile({
  icon,
  label,
  description,
  checked,
  onChange,
}: {
  icon: React.ReactNode;
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-2 rounded-lg border p-2.5 transition-colors',
        checked
          ? 'border-accent-primary/35 bg-accent-primary/5'
          : 'border-border-primary bg-bg-tertiary/30'
      )}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-xs font-medium text-text-primary">
          <span className={checked ? 'text-accent-primary' : 'text-text-muted'}>{icon}</span>
          <span className="truncate">{label}</span>
        </div>
        <p className="truncate text-[11px] text-text-muted">{description}</p>
      </div>
      <Switch
        size="sm"
        checked={checked}
        onChange={e => onChange(e.target.checked)}
        aria-label={label}
      />
    </div>
  );
}

function PermissionPill({ label, allowed }: { label: string; allowed: boolean }) {
  return (
    <span
      className={cn(
        'rounded border px-2 py-0.5 font-mono text-[10px] uppercase',
        allowed
          ? 'border-accent-primary/30 bg-accent-primary/10 text-accent-primary'
          : 'border-border-primary bg-bg-tertiary/40 text-text-muted line-through'
      )}
    >
      {label}
    </span>
  );
}
