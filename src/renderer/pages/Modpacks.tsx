import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowDownCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  Download,
  FileDown,
  FileUp,
  FolderOpen,
  GitFork,
  HardDrive,
  Inbox,
  Layers,
  Link2,
  Loader2,
  MoreVertical,
  Package,
  PackagePlus,
  RefreshCw,
  Search,
  Send,
  Server,
  Settings2,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  Unlink,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { cn, formatBytes } from '../lib/utils';
import { Button } from '../components/ui/Button';
import { Input, Select, Switch, Textarea } from '../components/ui/Input';
import { Badge } from '../components/ui/Badge';
import { Card } from '../components/ui/Card';
import { ConfirmDialog, Modal } from '../components/ui/Portal';
import { DropdownMenu } from '../components/ui/DropdownMenu';
import { InteractiveGlassCard } from '../components/ui/InteractiveGlassCard';
import { RollingNumber } from '../components/ui/RollingNumber';
import { SafeImage } from '../components/ui/SafeImage';
import { AsciiEmptyState } from '../components/ui/MinecraftArt';
import { CoreVersionSelector, MODDED_LOADERS } from '../components/minecraft/CoreVersionSelector';
import { ModrinthModPicker } from '../components/minecraft/ModrinthModPicker';
import { useToast } from '../components/ui/Toast';
import { useT } from '../lib/i18n';
import { useGithubAccountStore, useServersStore } from '../lib/store';
import {
  applyModpackToServer,
  createModpackFromLauncher,
  detectLauncherInstances,
  inferModSource,
  linkModpackLauncher,
  pullModpackFromLauncher,
  scanModpackMods,
  syncModpackCustomMods,
  syncModpackToLauncher,
  unlinkModpackLauncher,
  uploadCustomModpackMods,
  createModpackFolder,
  deleteModpack,
  duplicateModpack,
  fetchModrinthProjectIcons,
  fetchModrinthProjectVersions,
  getModrinthProjectDetails,
  listIncomingSharedModpacks,
  listModpackFolders,
  listModpackModsDisk,
  loadGithubFriends,
  openLocalFolder,
  removeModpackMod,
  respondSharedModpack,
  shareModpackWithFriend,
  toggleModpackMod,
  updateModpackFolder,
  updateModpackMetadata,
} from '../lib/minecraftApi';
import {
  buildModpackManifest,
  decodeDataUrlToBytes,
  exportModpackManifestToPc,
  parseModpackManifestText,
  resolveManifestModsForDownload,
} from '../lib/modpackManifest';
import type {
  DetectedLauncherInstance,
  ModrinthModSelection,
  ModpackFolderRecord,
  SharedModpackShare,
} from '../lib/minecraftApi';
import type { FriendRecord, ModpackDiskModEntry, ServerType } from '../lib/types';

async function encodeIconFile(file: File): Promise<{ bytes: number[]; preview: string }> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not prepare the modpack icon image.');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, 64, 64);
  bitmap.close();
  const png = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      blob => (blob ? resolve(blob) : reject(new Error('Could not encode the icon as PNG.'))),
      'image/png',
    );
  });
  return {
    bytes: Array.from(new Uint8Array(await png.arrayBuffer())),
    preview: canvas.toDataURL('image/png'),
  };
}

async function copyModpackShareSummary(pack: ModpackFolderRecord): Promise<void> {
  const lines = [
    `ShulkerSync Modpack: ${pack.name}`,
    pack.description ? `Description: ${pack.description}` : null,
    `Minecraft ${pack.minecraftVersion} · ${pack.loader.toUpperCase()} ${pack.loaderVersion}`,
    `Mods (${pack.mods.length}): ${pack.mods.map(m => `${m.title} (${m.versionNumber})`).join(', ') || 'None yet'}`,
  ].filter(Boolean);
  await navigator.clipboard.writeText(lines.join('\n'));
}

// ========================================
// Configure Modpack Modal (Name, Cover/Icon, Description)
// ========================================

function ConfigureModpackModal({
  pack,
  onClose,
  onSaved,
}: {
  pack: ModpackFolderRecord | null;
  onClose: () => void;
  onSaved: (updated: ModpackFolderRecord) => void;
}) {
  const [name, setName] = useState(pack?.name ?? '');
  const [description, setDescription] = useState(pack?.description ?? '');
  const [iconBytes, setIconBytes] = useState<number[] | undefined>(undefined);
  const [iconPreview, setIconPreview] = useState<string | undefined>(pack?.icon);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { addToast } = useToast();

  useEffect(() => {
    if (pack) {
      setName(pack.name);
      setDescription(pack.description ?? '');
      setIconBytes(undefined);
      setIconPreview(pack.icon);
      setError(null);
    }
  }, [pack]);

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0];
    if (!file) return;
    try {
      const encoded = await encodeIconFile(file);
      setIconBytes(encoded.bytes);
      setIconPreview(encoded.preview);
      setError(null);
    } catch (cause) {
      setError(String(cause));
    } finally {
      e.currentTarget.value = '';
    }
  };

  const handleSave = async () => {
    if (!pack || !name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await updateModpackMetadata(
        pack.id,
        name.trim(),
        description.trim() || null,
        iconBytes ?? null,
      );
      onSaved(updated);
      addToast({ type: 'success', title: 'Modpack updated', message: updated.name });
      onClose();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={Boolean(pack)} onClose={onClose} title="Configure Modpack" size="md">
      <div className="space-y-4">
        <Input
          label="Modpack Name"
          value={name}
          onChange={e => setName(e.target.value)}
          maxLength={80}
        />

        <Textarea
          label="Description"
          placeholder="Describe the theme, gameplay tweaks, or server notes for this modpack…"
          value={description}
          onChange={e => setDescription(e.target.value)}
          rows={3}
        />

        <div className="flex items-center gap-4 rounded-xl border border-border-primary bg-bg-tertiary/45 p-3.5">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border-secondary bg-bg-secondary">
            {iconPreview ? (
              <SafeImage src={iconPreview} alt={name} className="h-full w-full object-cover" />
            ) : (
              <Layers className="h-6 w-6 text-text-muted" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-text-primary">Cover / Icon</p>
            <p className="text-xs text-text-muted">PNG, JPEG, or WebP scaled to 64 × 64 PNG.</p>
            <label className="btn btn-secondary btn-sm mt-2 inline-flex cursor-pointer">
              Change Cover
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={e => void handleFile(e)}
              />
            </label>
          </div>
        </div>

        {error && <p className="text-xs text-semantic-error">{error}</p>}

        <Modal.Footer className="-mx-6 -mb-6 mt-2">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={saving || !name.trim()}
            loading={saving}
            onClick={() => void handleSave()}
          >
            Save Changes
          </Button>
        </Modal.Footer>
      </div>
    </Modal>
  );
}

// ========================================
// Share Modpack with Friend Modal
// ========================================

function ShareModpackModal({
  pack,
  onClose,
}: {
  pack: ModpackFolderRecord | null;
  onClose: () => void;
}) {
  const { authMode, repository, friends, setFriends } = useGithubAccountStore();
  const [targetUsername, setTargetUsername] = useState('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingFriends, setLoadingFriends] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { addToast } = useToast();

  const canShareViaGithub = Boolean(
    isTauri() && authMode === 'github' && repository?.fullName,
  );

  useEffect(() => {
    if (!pack) return;
    setTargetUsername('');
    setNote('');
    setError(null);

    if (canShareViaGithub && repository?.fullName && friends.length === 0) {
      setLoadingFriends(true);
      loadGithubFriends(repository.fullName)
        .then(list => setFriends(list))
        .catch(() => {})
        .finally(() => setLoadingFriends(false));
    }
  }, [pack, canShareViaGithub, repository?.fullName, friends.length, setFriends]);

  const handleSend = async () => {
    if (!pack || !repository?.fullName) return;
    const cleanTarget = targetUsername.trim().replace(/^@/, '');
    if (!cleanTarget) {
      setError('Select a friend or enter a GitHub username.');
      return;
    }
    setSending(true);
    setError(null);
    try {
      // Automatically upload any custom (non-Modrinth) .jar mods to GitHub Vault before sharing
      const syncedPack = await syncModpackCustomMods(pack.id, repository.fullName).catch(() => pack);
      const manifest = buildModpackManifest(syncedPack);
      await shareModpackWithFriend(
        repository.fullName,
        cleanTarget,
        manifest,
        note.trim() || null,
      );
      addToast({
        type: 'success',
        title: `Shared "${pack.name}" with @${cleanTarget}`,
        message: 'It will appear on their Modpacks page with Accept / Decline buttons.',
      });
      onClose();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      isOpen={Boolean(pack)}
      onClose={onClose}
      title={pack ? `Share "${pack.name}"` : 'Share Modpack'}
      size="md"
    >
      {pack && (
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-xl border border-border-primary bg-bg-tertiary/45 p-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border-secondary bg-bg-secondary">
              {pack.icon ? (
                <SafeImage src={pack.icon} alt={pack.name} className="h-full w-full object-cover" />
              ) : (
                <Package className="h-5 w-5 text-text-muted" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-text-primary">{pack.name}</p>
              <p className="font-mono text-xs text-text-muted">
                {pack.loader.toUpperCase()} · MC {pack.minecraftVersion} · {pack.mods.length} mod
                {pack.mods.length === 1 ? '' : 's'}
              </p>
            </div>
          </div>

          {canShareViaGithub ? (
            <>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-text-secondary">
                    Choose a Friend
                  </label>
                  {loadingFriends && <Loader2 className="h-3.5 w-3.5 animate-spin text-text-muted" />}
                </div>
                {friends.length > 0 ? (
                  <div className="grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                    {friends.map((friend: FriendRecord) => {
                      const active =
                        targetUsername.trim().replace(/^@/, '').toLowerCase() ===
                        friend.username.toLowerCase();
                      return (
                        <button
                          key={friend.username}
                          type="button"
                          onClick={() => setTargetUsername(friend.username)}
                          className={cn(
                            'flex items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors',
                            active
                              ? 'border-accent-primary bg-accent-primary/15 text-text-primary'
                              : 'border-border-primary bg-bg-tertiary/40 text-text-secondary hover:border-border-secondary hover:text-text-primary',
                          )}
                        >
                          {friend.avatarUrl ? (
                            <SafeImage
                              src={friend.avatarUrl}
                              alt={friend.username}
                              className="h-6 w-6 rounded-full object-cover"
                            />
                          ) : (
                            <Users className="h-4 w-4 text-text-muted" />
                          )}
                          <span className="truncate font-mono text-xs">@{friend.username}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="rounded-xl border border-dashed border-border-primary px-3 py-2.5 text-xs text-text-muted">
                    No friends added yet. Enter your friend&apos;s GitHub username below or add friends on the Friends page.
                  </p>
                )}
              </div>

              <Input
                label="Recipient GitHub Username *"
                placeholder="@friend-username"
                value={targetUsername}
                onChange={e => setTargetUsername(e.target.value)}
              />

              <Input
                label="Message (optional)"
                placeholder="Try this modpack on our server!"
                value={note}
                onChange={e => setNote(e.target.value)}
                maxLength={160}
              />
            </>
          ) : (
            <div className="rounded-xl border border-border-primary bg-bg-tertiary/40 p-3.5 text-xs text-text-muted">
              Sign in with GitHub and connect a private Vault repository in{' '}
              <strong className="text-text-primary">Settings → Account</strong> to send modpacks directly to friends inside ShulkerSync.
            </div>
          )}

          {error && (
            <p role="alert" className="text-xs text-semantic-error">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-primary pt-3">
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                leftIcon={<FileDown className="h-3.5 w-3.5" />}
                onClick={() =>
                  void exportModpackManifestToPc(pack).then(res => {
                    if (res) {
                      addToast({
                        type: 'success',
                        title: `Exported "${pack.name}"`,
                        message: `Saved ${res.modCount} mod links to ${res.savedPath}`,
                      });
                    }
                  })
                }
              >
                Export File
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                leftIcon={<Copy className="h-3.5 w-3.5" />}
                onClick={() =>
                  void copyModpackShareSummary(pack).then(() =>
                    addToast({
                      type: 'success',
                      title: 'Summary copied',
                      message: 'Mod list copied to clipboard.',
                    }),
                  )
                }
              >
                Copy Text
              </Button>
            </div>

            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={onClose} disabled={sending}>
                Cancel
              </Button>
              {canShareViaGithub && (
                <Button
                  variant="primary"
                  disabled={sending || !targetUsername.trim()}
                  loading={sending}
                  leftIcon={!sending ? <Send className="h-3.5 w-3.5" /> : undefined}
                  onClick={() => void handleSend()}
                >
                  {sending ? 'Sending…' : 'Send to Friend'}
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

// ========================================
// MultiMC / Forks Link & Import Modals
// ========================================

function LinkLauncherModal({
  pack,
  isOpen,
  onClose,
  onLinked,
}: {
  pack: ModpackFolderRecord;
  isOpen: boolean;
  onClose: () => void;
  onLinked: (updated: ModpackFolderRecord) => void;
}) {
  const [instances, setInstances] = useState<DetectedLauncherInstance[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [selectedPath, setSelectedPath] = useState(pack.linkedLauncher?.instancePath ?? '');
  const [autoSync, setAutoSync] = useState(pack.linkedLauncher?.autoSync ?? true);
  const [syncConfigs, setSyncConfigs] = useState(pack.linkedLauncher?.syncConfigs ?? false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { addToast } = useToast();

  const scan = useCallback(async () => {
    if (!isTauri()) return;
    setDetecting(true);
    try {
      const found = await detectLauncherInstances();
      setInstances(found);
    } catch {
      setInstances([]);
    } finally {
      setDetecting(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setSelectedPath(pack.linkedLauncher?.instancePath ?? '');
      setAutoSync(pack.linkedLauncher?.autoSync ?? true);
      setSyncConfigs(pack.linkedLauncher?.syncConfigs ?? false);
      setErr(null);
      void scan();
    }
  }, [isOpen, pack.linkedLauncher, scan]);

  const handleBrowse = async () => {
    try {
      const picked = await openDialog({
        directory: true,
        multiple: false,
        title: 'Select MultiMC / Prism / PolyMC Instance Folder (or .minecraft / mods)',
      });
      if (typeof picked === 'string' && picked.trim()) {
        setSelectedPath(picked.trim());
        setErr(null);
      }
    } catch (cause) {
      setErr(String(cause));
    }
  };

  const handleSave = async () => {
    const clean = selectedPath.trim();
    if (!clean) {
      setErr('Choose a detected instance or browse to a MultiMC / Prism folder.');
      return;
    }
    setSaving(true);
    setErr(null);
    try {
      const updated = await linkModpackLauncher({
        packId: pack.id,
        targetPath: clean,
        autoSync,
        syncConfigs,
      });
      onLinked(updated);
      addToast({
        type: 'success',
        title: `Linked to ${updated.linkedLauncher?.launcher ?? 'Launcher'}`,
        message: `Bound to "${updated.linkedLauncher?.instanceName ?? clean}".`,
      });
      onClose();
    } catch (cause) {
      setErr(String(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Link MultiMC / Fork Instance"
      size="lg"
    >
      <div className="space-y-4">
        <p className="text-sm text-text-muted">
          Bind <strong className="text-text-primary">{pack.name}</strong> to a{' '}
          <strong className="text-text-primary">MultiMC, Prism Launcher, PolyMC, UltimMC, Fjord, ElyPrism</strong>{' '}
          or compatible fork instance. You can select the instance folder, <code className="font-mono text-xs">.minecraft</code>, or <code className="font-mono text-xs">mods/</code> directly.
        </p>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs uppercase tracking-wider text-text-muted">
              Detected Instances ({instances.length})
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              leftIcon={<RefreshCw className={cn('h-3.5 w-3.5', detecting && 'animate-spin')} />}
              onClick={() => void scan()}
              disabled={detecting}
            >
              Rescan
            </Button>
          </div>

          {detecting ? (
            <div className="flex items-center gap-2 rounded-xl border border-border-primary bg-bg-tertiary/40 p-4 text-xs text-text-muted">
              <Loader2 className="h-4 w-4 animate-spin text-accent-primary" />
              Scanning MultiMC, Prism Launcher, PolyMC & fork folders…
            </div>
          ) : instances.length === 0 ? (
            <div className="rounded-xl border border-border-primary bg-bg-tertiary/35 p-4 text-xs text-text-muted">
              No instances auto-detected in standard folders. Click <strong>Browse Folder…</strong> below to pick any portable MultiMC / Prism instance.
            </div>
          ) : (
            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
              {instances.map(inst => {
                const isSelected = selectedPath.toLowerCase() === inst.instancePath.toLowerCase();
                const isMatch =
                  inst.minecraftVersion === pack.minecraftVersion &&
                  inst.loader?.toLowerCase() === pack.loader.toLowerCase();
                return (
                  <button
                    key={inst.instancePath}
                    type="button"
                    onClick={() => {
                      setSelectedPath(inst.instancePath);
                      setErr(null);
                    }}
                    className={cn(
                      'flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors',
                      isSelected
                        ? 'border-accent-primary bg-accent-primary/10'
                        : 'border-border-primary bg-bg-tertiary/40 hover:border-border-secondary hover:bg-bg-tertiary/70',
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-text-primary">
                          {inst.instanceName}
                        </span>
                        <Badge variant="neutral" size="sm" className="font-mono text-[10px]">
                          {inst.launcher}
                        </Badge>
                        {isMatch && (
                          <Badge variant="success" size="sm" className="font-mono text-[9px]">
                            EXACT MATCH
                          </Badge>
                        )}
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-text-muted">
                        {inst.loader ? inst.loader.toUpperCase() : 'UNKNOWN'} · MC {inst.minecraftVersion ?? '?'} · {inst.modCount} mod{inst.modCount === 1 ? '' : 's'}
                      </p>
                    </div>
                    {isSelected && <Check className="h-4 w-4 shrink-0 text-accent-primary" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Input
              label="Instance Folder Path"
              value={selectedPath}
              onChange={e => {
                setSelectedPath(e.target.value);
                setErr(null);
              }}
              placeholder="C:\Users\...\PrismLauncher\instances\MyPack"
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            leftIcon={<FolderOpen className="h-4 w-4" />}
            onClick={() => void handleBrowse()}
          >
            Browse…
          </Button>
        </div>

        <div className="space-y-2.5 rounded-xl border border-border-primary bg-bg-tertiary/35 p-3.5">
          <Switch
            checked={autoSync}
            onChange={e => setAutoSync(e.target.checked)}
            label="Auto-sync mods to launcher when modpack changes"
            description="Automatically mirrors all mods (including client-only mods) to the linked instance when you add, remove, upload, or toggle mods."
          />
          <Switch
            checked={syncConfigs}
            onChange={e => setSyncConfigs(e.target.checked)}
            label="Also sync config/ folder on push"
            description="Copies files from this modpack’s config/ directory into the launcher’s config/ directory."
          />
        </div>

        {err && (
          <p role="alert" className="text-xs text-semantic-error">
            {err}
          </p>
        )}

        <Modal.Footer className="-mx-6 -mb-6 mt-2">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={!selectedPath.trim() || saving}
            leftIcon={<Link2 className="h-4 w-4" />}
            onClick={() => void handleSave()}
          >
            Save Link
          </Button>
        </Modal.Footer>
      </div>
    </Modal>
  );
}

function ImportLauncherModal({
  isOpen,
  onClose,
  onImported,
}: {
  isOpen: boolean;
  onClose: () => void;
  onImported: (pack: ModpackFolderRecord, summary: string) => void;
}) {
  const [instances, setInstances] = useState<DetectedLauncherInstance[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [selectedPath, setSelectedPath] = useState('');
  const [customName, setCustomName] = useState('');
  const [autoSync, setAutoSync] = useState(true);
  const [importing, setImporting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const scan = useCallback(async () => {
    if (!isTauri()) return;
    setDetecting(true);
    try {
      setInstances(await detectLauncherInstances());
    } catch {
      setInstances([]);
    } finally {
      setDetecting(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setSelectedPath('');
      setCustomName('');
      setAutoSync(true);
      setErr(null);
      void scan();
    }
  }, [isOpen, scan]);

  const handleBrowse = async () => {
    try {
      const picked = await openDialog({
        directory: true,
        multiple: false,
        title: 'Choose MultiMC / Prism / PolyMC Instance Folder',
      });
      if (typeof picked === 'string' && picked.trim()) {
        setSelectedPath(picked.trim());
        setErr(null);
      }
    } catch (cause) {
      setErr(String(cause));
    }
  };

  const handleImport = async () => {
    const clean = selectedPath.trim();
    if (!clean) {
      setErr('Choose an instance folder to import.');
      return;
    }
    setImporting(true);
    setErr(null);
    try {
      const [created, syncRes] = await createModpackFromLauncher({
        instancePath: clean,
        customName: customName.trim() || null,
        autoSync,
      });
      onImported(created, syncRes.message);
      onClose();
    } catch (cause) {
      setErr(String(cause));
    } finally {
      setImporting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Import from MultiMC / Prism / Fork"
      size="lg"
    >
      <div className="space-y-4">
        <p className="text-sm text-text-muted">
          Create a new ShulkerSync modpack directly from an existing{' '}
          <strong className="text-text-primary">MultiMC, Prism Launcher, PolyMC, UltimMC, Fjord</strong>{' '}
          or compatible fork instance. Mods will be pulled and identified via Modrinth SHA-1 and linked for two-way sync.
        </p>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs uppercase tracking-wider text-text-muted">
              Detected Instances ({instances.length})
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              leftIcon={<RefreshCw className={cn('h-3.5 w-3.5', detecting && 'animate-spin')} />}
              onClick={() => void scan()}
              disabled={detecting}
            >
              Rescan
            </Button>
          </div>
          {detecting ? (
            <div className="flex items-center gap-2 rounded-xl border border-border-primary bg-bg-tertiary/40 p-4 text-xs text-text-muted">
              <Loader2 className="h-4 w-4 animate-spin text-accent-primary" />
              Scanning launcher instances…
            </div>
          ) : instances.length === 0 ? (
            <div className="rounded-xl border border-border-primary bg-bg-tertiary/35 p-4 text-xs text-text-muted">
              No instances found automatically. Use <strong>Browse…</strong> to select any portable instance folder.
            </div>
          ) : (
            <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
              {instances.map(inst => {
                const isSelected = selectedPath.toLowerCase() === inst.instancePath.toLowerCase();
                return (
                  <button
                    key={inst.instancePath}
                    type="button"
                    onClick={() => {
                      setSelectedPath(inst.instancePath);
                      setCustomName(inst.instanceName);
                      setErr(null);
                    }}
                    className={cn(
                      'flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors',
                      isSelected
                        ? 'border-accent-primary bg-accent-primary/10'
                        : 'border-border-primary bg-bg-tertiary/40 hover:border-border-secondary hover:bg-bg-tertiary/70',
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-text-primary">
                          {inst.instanceName}
                        </span>
                        <Badge variant="neutral" size="sm" className="font-mono text-[10px]">
                          {inst.launcher}
                        </Badge>
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-text-muted">
                        {inst.loader ? inst.loader.toUpperCase() : 'UNKNOWN'} · MC {inst.minecraftVersion ?? '?'} · {inst.modCount} mod{inst.modCount === 1 ? '' : 's'}
                      </p>
                    </div>
                    {isSelected && <Check className="h-4 w-4 shrink-0 text-accent-primary" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Input
              label="Instance Folder Path"
              value={selectedPath}
              onChange={e => setSelectedPath(e.target.value)}
              placeholder="C:\...\MultiMC\instances\MyInstance"
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            leftIcon={<FolderOpen className="h-4 w-4" />}
            onClick={() => void handleBrowse()}
          >
            Browse…
          </Button>
        </div>

        <Input
          label="Modpack Name (Optional)"
          value={customName}
          onChange={e => setCustomName(e.target.value)}
          placeholder="Defaults to instance name"
        />

        <Switch
          checked={autoSync}
          onChange={e => setAutoSync(e.target.checked)}
          label="Keep linked with Auto-sync enabled"
          description="Changes made in ShulkerSync will automatically sync back to this instance."
        />

        {err && (
          <p role="alert" className="text-xs text-semantic-error">
            {err}
          </p>
        )}

        <Modal.Footer className="-mx-6 -mb-6 mt-2">
          <Button variant="secondary" onClick={onClose} disabled={importing}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={importing}
            disabled={!selectedPath.trim() || importing}
            leftIcon={<Download className="h-4 w-4" />}
            onClick={() => void handleImport()}
          >
            {importing ? 'Importing & identifying…' : 'Import & Link'}
          </Button>
        </Modal.Footer>
      </div>
    </Modal>
  );
}

// ========================================
// Modpacks Overview Page
// ========================================

export function ModpacksPage() {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [minecraftVersion, setMinecraftVersion] = useState('1.21.1');
  const [loader, setLoader] = useState<ServerType>('fabric');
  const [loaderVersion, setLoaderVersion] = useState('');
  const [iconBytes, setIconBytes] = useState<number[]>();
  const [iconPreview, setIconPreview] = useState<string>();
  const [packs, setPacks] = useState<ModpackFolderRecord[]>([]);
  const [packSearch, setPackSearch] = useState('');
  const [packLoaderFilter, setPackLoaderFilter] = useState<string>('all');
  const [loadingPacks, setLoadingPacks] = useState(true);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{
    title: string;
    percent: number;
    message: string;
  } | null>(null);
  const [acceptProgress, setAcceptProgress] = useState<
    Record<string, { percent: number; message: string }>
  >({});
  const activeImportPackIdRef = useRef<string | null>(null);
  const activeAcceptRef = useRef<{ shareId: string; packId: string | null } | null>(null);
  const [configuringPack, setConfiguringPack] = useState<ModpackFolderRecord | null>(null);
  const [sharingPack, setSharingPack] = useState<ModpackFolderRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ModpackFolderRecord | null>(null);
  const [importLauncherOpen, setImportLauncherOpen] = useState(false);
  const [incomingShares, setIncomingShares] = useState<SharedModpackShare[]>([]);
  const [loadingIncoming, setLoadingIncoming] = useState(false);
  const [respondingShareId, setRespondingShareId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const { authMode, repository } = useGithubAccountStore();
  const { t } = useT();
  const { addToast } = useToast();

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | null = null;
    void listen<{
      packId: string;
      stage: string;
      currentFile: string;
      completed: number;
      total: number;
      percent: number;
      message: string;
    }>('modpack-download-progress', event => {
      const p = event.payload;
      if (activeImportPackIdRef.current && activeImportPackIdRef.current === p.packId) {
        setImportProgress(prev =>
          prev
            ? {
                ...prev,
                percent: Math.max(15, Math.min(98, Math.round(15 + p.percent * 0.83))),
                message: p.message,
              }
            : null,
        );
      }
      if (
        activeAcceptRef.current &&
        activeAcceptRef.current.packId &&
        activeAcceptRef.current.packId === p.packId
      ) {
        const sid = activeAcceptRef.current.shareId;
        setAcceptProgress(prev => ({
          ...prev,
          [sid]: {
            percent: Math.max(15, Math.min(96, Math.round(15 + p.percent * 0.81))),
            message: p.message,
          },
        }));
      }
    }).then(fn => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const refreshIncomingShares = useCallback(async () => {
    if (!isTauri() || authMode !== 'github' || !repository?.fullName) {
      setIncomingShares([]);
      return;
    }
    setLoadingIncoming(true);
    try {
      const items = await listIncomingSharedModpacks(repository.fullName);
      setIncomingShares(items);
    } catch {
      // Ignore silent background poll failures
    } finally {
      setLoadingIncoming(false);
    }
  }, [authMode, repository?.fullName]);

  useEffect(() => {
    void refreshIncomingShares();
  }, [refreshIncomingShares]);

  const handleMinecraftVersionChange = useCallback((version: string) => {
    setMinecraftVersion(version);
    setLoaderVersion('');
  }, []);

  const handleLoaderChange = useCallback((nextLoader: ServerType) => {
    setLoader(nextLoader);
    setLoaderVersion('');
  }, []);

  const handleIconChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const encoded = await encodeIconFile(file);
      setIconBytes(encoded.bytes);
      setIconPreview(encoded.preview);
      setError(null);
    } catch (cause) {
      setError(`Could not prepare the modpack icon: ${String(cause)}`);
    } finally {
      input.value = '';
    }
  };

  useEffect(() => {
    let active = true;
    setLoadingPacks(true);
    listModpackFolders()
      .then(records => {
        if (active) {
          setPacks(records);
          setError(null);
        }
      })
      .catch(cause => {
        if (active) setError(`Could not load saved modpacks: ${String(cause)}`);
      })
      .finally(() => {
        if (active) setLoadingPacks(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filteredPacks = useMemo(() => {
    const q = packSearch.trim().toLowerCase();
    return packs.filter(pack => {
      if (packLoaderFilter !== 'all' && pack.loader !== packLoaderFilter) return false;
      if (!q) return true;
      return (
        pack.name.toLowerCase().includes(q) ||
        (pack.description ?? '').toLowerCase().includes(q) ||
        pack.minecraftVersion.toLowerCase().includes(q) ||
        pack.loader.toLowerCase().includes(q) ||
        pack.mods.some(m => m.title.toLowerCase().includes(q))
      );
    });
  }, [packs, packLoaderFilter, packSearch]);

  const totalInstalledMods = useMemo(
    () => packs.reduce((acc, p) => acc + p.mods.length, 0),
    [packs],
  );

  const createModpack = async () => {
    if (!name.trim()) {
      setError('Enter a name for this modpack.');
      return;
    }
    if (!loaderVersion) {
      setError('Choose a compatible loader version before creating the modpack.');
      return;
    }

    setCreating(true);
    setError(null);
    try {
      const pack = await createModpackFolder(
        name.trim(),
        minecraftVersion,
        loader,
        loaderVersion,
        iconBytes,
      );
      setPacks(previous => [pack, ...previous]);
      addToast({
        type: 'success',
        title: 'Modpack created',
        message: 'Open it to browse Modrinth and manage mods.',
      });
      navigate(`/modpacks/${encodeURIComponent(pack.id)}`);
    } catch (cause) {
      const message = String(cause);
      setError(`Could not create modpack folder: ${message}`);
      addToast({ type: 'error', title: 'Modpack creation failed', message });
    } finally {
      setCreating(false);
    }
  };

  const handleExportPack = async (pack: ModpackFolderRecord) => {
    try {
      const result = await exportModpackManifestToPc(pack);
      if (!result) return;
      addToast({
        type: 'success',
        title: `Exported "${pack.name}"`,
        message: `Saved ${result.modCount} mod download link${result.modCount === 1 ? '' : 's'} to ${result.savedPath}`,
      });
    } catch (cause) {
      addToast({ type: 'error', title: 'Export failed', message: String(cause) });
    }
  };

  const handleImportManifestFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setImporting(true);
    setError(null);
    setImportProgress({
      title: file.name,
      percent: 5,
      message: 'Reading modpack manifest…',
    });
    try {
      const text = await file.text();
      const manifest = parseModpackManifestText(text);
      const iconBytesDecoded = decodeDataUrlToBytes(manifest.iconDataUrl);

      const existingNames = new Set(packs.map(p => p.name.toLowerCase()));
      let targetName = manifest.name;
      if (existingNames.has(targetName.toLowerCase())) {
        targetName = `${manifest.name} (Imported)`;
      }

      setImportProgress({
        title: targetName,
        percent: 10,
        message: 'Creating local modpack folder…',
      });

      const created = await createModpackFolder(
        targetName,
        manifest.minecraftVersion,
        manifest.loader,
        manifest.loaderVersion || 'latest',
        iconBytesDecoded,
      );
      activeImportPackIdRef.current = created.id;

      let finalPack = created;
      if (manifest.description) {
        try {
          finalPack = await updateModpackMetadata(
            created.id,
            created.name,
            manifest.description,
            null,
          );
        } catch {
          // Non-critical metadata update
        }
      }

      let skippedCount = 0;
      if (manifest.mods.length > 0) {
        setImportProgress({
          title: targetName,
          percent: 15,
          message: `Resolving ${manifest.mods.length} mod link${manifest.mods.length === 1 ? '' : 's'}…`,
        });
        const { resolved, skipped } = await resolveManifestModsForDownload(manifest);
        skippedCount = skipped.length;
        if (resolved.length > 0) {
          setImportProgress({
            title: targetName,
            percent: 18,
            message: `Downloading ${resolved.length} mod${resolved.length === 1 ? '' : 's'}…`,
          });
          finalPack = await updateModpackFolder(finalPack.id, resolved);
        }
      }

      setImportProgress({
        title: finalPack.name,
        percent: 100,
        message: 'Import complete!',
      });
      setPacks(prev => [finalPack, ...prev]);
      addToast({
        type: 'success',
        title: `Imported "${finalPack.name}"`,
        message:
          skippedCount > 0
            ? `Downloaded ${finalPack.mods.length} mod(s); ${skippedCount} link(s) could not be resolved.`
            : `Downloaded ${finalPack.mods.length} mod${finalPack.mods.length === 1 ? '' : 's'} from manifest links.`,
      });
      navigate(`/modpacks/${encodeURIComponent(finalPack.id)}`);
    } catch (cause) {
      const message = String(cause);
      setError(`Could not import modpack manifest: ${message}`);
      addToast({ type: 'error', title: 'Import failed', message });
    } finally {
      activeImportPackIdRef.current = null;
      setImporting(false);
      setImportProgress(null);
      input.value = '';
    }
  };

  const handleAcceptSharedPack = async (share: SharedModpackShare) => {
    if (!repository?.fullName) return;
    setRespondingShareId(`accept:${share.shareId}`);
    activeAcceptRef.current = { shareId: share.shareId, packId: null };
    setAcceptProgress(prev => ({
      ...prev,
      [share.shareId]: { percent: 8, message: 'Preparing shared modpack…' },
    }));
    try {
      const manifest = parseModpackManifestText(JSON.stringify(share.manifest));
      const iconBytesDecoded = decodeDataUrlToBytes(manifest.iconDataUrl);

      const existingNames = new Set(packs.map(p => p.name.toLowerCase()));
      let targetName = manifest.name;
      if (existingNames.has(targetName.toLowerCase())) {
        targetName = `${manifest.name} (${share.fromUsername})`;
      }

      setAcceptProgress(prev => ({
        ...prev,
        [share.shareId]: { percent: 12, message: 'Creating local modpack folder…' },
      }));

      const created = await createModpackFolder(
        targetName,
        manifest.minecraftVersion,
        manifest.loader,
        manifest.loaderVersion || 'latest',
        iconBytesDecoded,
      );
      activeAcceptRef.current = { shareId: share.shareId, packId: created.id };

      let finalPack = created;
      if (manifest.description) {
        try {
          finalPack = await updateModpackMetadata(
            created.id,
            created.name,
            manifest.description,
            null,
          );
        } catch {
          // non-critical
        }
      }

      if (manifest.mods.length > 0) {
        setAcceptProgress(prev => ({
          ...prev,
          [share.shareId]: {
            percent: 16,
            message: `Downloading ${manifest.mods.length} mod${manifest.mods.length === 1 ? '' : 's'}…`,
          },
        }));
        const { resolved } = await resolveManifestModsForDownload(manifest);
        if (resolved.length > 0) {
          finalPack = await updateModpackFolder(finalPack.id, resolved);
        }
      }

      setAcceptProgress(prev => ({
        ...prev,
        [share.shareId]: { percent: 98, message: 'Finalizing acceptance…' },
      }));
      await respondSharedModpack(repository.fullName, share.shareId, 'accepted');
      setIncomingShares(prev => prev.filter(s => s.shareId !== share.shareId));
      setPacks(prev => [finalPack, ...prev]);
      addToast({
        type: 'success',
        title: `Accepted "${finalPack.name}" from @${share.fromUsername}`,
        message: `Downloaded ${finalPack.mods.length} mod${finalPack.mods.length === 1 ? '' : 's'} into your Modpacks library.`,
      });
    } catch (cause) {
      addToast({
        type: 'error',
        title: 'Could not accept shared modpack',
        message: String(cause),
      });
    } finally {
      activeAcceptRef.current = null;
      setAcceptProgress(prev => {
        const next = { ...prev };
        delete next[share.shareId];
        return next;
      });
      setRespondingShareId(null);
    }
  };

  const handleDeclineSharedPack = async (share: SharedModpackShare) => {
    if (!repository?.fullName) return;
    setRespondingShareId(`decline:${share.shareId}`);
    try {
      await respondSharedModpack(repository.fullName, share.shareId, 'declined');
      setIncomingShares(prev => prev.filter(s => s.shareId !== share.shareId));
      addToast({
        type: 'info',
        title: 'Shared modpack declined',
        message: `Removed "${String(share.manifest?.name || 'modpack')}" from @${share.fromUsername}.`,
      });
    } catch (cause) {
      addToast({
        type: 'error',
        title: 'Could not decline shared modpack',
        message: String(cause),
      });
    } finally {
      setRespondingShareId(null);
    }
  };

  const handleDuplicatePack = async (pack: ModpackFolderRecord) => {
    try {
      const cloned = await duplicateModpack(pack.id);
      setPacks(prev => [cloned, ...prev]);
      addToast({ type: 'success', title: 'Modpack duplicated', message: cloned.name });
    } catch (cause) {
      addToast({ type: 'error', title: 'Duplicate failed', message: String(cause) });
    }
  };

  const handleDeletePack = async () => {
    if (!deleteTarget) return;
    try {
      await deleteModpack(deleteTarget.id);
      setPacks(prev => prev.filter(p => p.id !== deleteTarget.id));
      addToast({ type: 'success', title: 'Modpack deleted', message: deleteTarget.name });
      setDeleteTarget(null);
    } catch (cause) {
      addToast({ type: 'error', title: 'Delete failed', message: String(cause) });
    }
  };

  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 space-y-6">
      <header className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="mb-2 flex items-center gap-2 text-text-secondary">
            <Layers className="h-5 w-5 text-text-primary" />
            <span className="font-mono text-xs uppercase tracking-wider">
              {t('modpacks.tag')}
            </span>
          </div>
          <h1 className="text-2xl font-bold text-text-primary sm:text-3xl">{t('modpacks.title')}</h1>
          <p className="mt-1 max-w-2xl text-sm text-text-muted">
            {t('modpacks.subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 font-mono text-xs text-text-secondary">
          <input
            ref={importInputRef}
            type="file"
            accept=".json,.shulkermodpack,application/json"
            className="sr-only"
            onChange={e => void handleImportManifestFile(e)}
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={<Link2 className="h-3.5 w-3.5" />}
            onClick={() => setImportLauncherOpen(true)}
          >
            From MultiMC / Prism
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={importing}
            leftIcon={
              importing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileUp className="h-3.5 w-3.5" />
              )
            }
            onClick={() => importInputRef.current?.click()}
          >
            {importing ? t('modpacks.importing') : t('modpacks.import')}
          </Button>
          <span className="rounded-xl border border-border-primary bg-bg-tertiary/55 px-3 py-2">
            <RollingNumber value={packs.length} /> packs ·{' '}
            <RollingNumber value={totalInstalledMods} /> mods
          </span>
        </div>
      </header>

      {/* Live Import Progress Banner */}
      {importProgress && (
        <div className="glass-strong rounded-2xl border border-accent-primary/40 p-4 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent-primary" />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-text-primary">
                  Importing &ldquo;{importProgress.title}&rdquo;
                </p>
                <p className="truncate font-mono text-xs text-text-secondary">
                  {importProgress.message}
                </p>
              </div>
            </div>
            <span className="shrink-0 font-mono text-sm font-semibold text-text-primary tabular-nums">
              <RollingNumber value={importProgress.percent} />%
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-bg-tertiary/80">
            <div
              className="h-full rounded-full bg-accent-primary shadow-glow transition-[width] duration-200 ease-out"
              style={{ width: `${Math.min(100, Math.max(4, importProgress.percent))}%` }}
            />
          </div>
        </div>
      )}

      <InteractiveGlassCard padding="lg" className="min-w-0">
        <div className="space-y-5">
          <div className="grid gap-4 lg:grid-cols-[minmax(15rem,0.8fr)_minmax(0,1.8fr)]">
            <Input
              label="Modpack name *"
              value={name}
              onChange={event => setName(event.target.value)}
              placeholder="My survival pack"
              maxLength={80}
              required
            />
            <CoreVersionSelector
              minecraftVersion={minecraftVersion}
              loader={loader}
              coreVersion={loaderVersion}
              onMinecraftVersionChange={handleMinecraftVersionChange}
              onLoaderChange={handleLoaderChange}
              onCoreVersionChange={setLoaderVersion}
              availableLoaders={MODDED_LOADERS}
            />
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-4 rounded-xl border border-border-primary bg-bg-tertiary/45 p-4">
            <div className="flex h-16 w-16 flex-shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border-secondary bg-bg-secondary">
              {iconPreview ? (
                <img
                  src={iconPreview}
                  alt="Modpack icon preview"
                  className="h-full w-full object-cover"
                />
              ) : (
                <Layers className="h-7 w-7 text-text-muted" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-text-primary">Modpack icon</p>
              <p className="mt-1 text-xs text-text-muted">
                Optional image, automatically scaled to 64 × 64 PNG.
              </p>
              <label className="btn btn-secondary btn-sm mt-3 inline-flex cursor-pointer">
                Choose image
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={event => void handleIconChange(event)}
                />
              </label>
            </div>
          </div>

          {error && (
            <p role="alert" className="flex items-start gap-2 text-sm text-semantic-error">
              <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
              <span>{error}</span>
            </p>
          )}

          <div className="flex flex-col-reverse gap-3 border-t border-border-primary pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="font-mono text-xs text-text-muted">
              Destination: Documents\ShulkerSync Modpacks\<em>name</em>
            </p>
            <Button
              type="button"
              variant="primary"
              onClick={() => void createModpack()}
              disabled={creating || !loaderVersion}
              leftIcon={
                creating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <PackagePlus className="h-4 w-4" />
                )
              }
            >
              {creating ? 'Creating…' : 'Create modpack'}
            </Button>
          </div>
        </div>
      </InteractiveGlassCard>

      {/* Incoming Shared Modpacks from Friends (Accept / Decline) */}
      {(incomingShares.length > 0 || loadingIncoming) && (
        <section className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Inbox className="h-4 w-4 text-text-primary" />
              <h2 className="text-lg font-semibold text-text-primary">
                Shared with You (<RollingNumber value={incomingShares.length} />)
              </h2>
              {loadingIncoming && <Loader2 className="h-4 w-4 animate-spin text-text-muted" />}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={loadingIncoming}
              onClick={() => void refreshIncomingShares()}
              leftIcon={<RefreshCw className={cn('h-3.5 w-3.5', loadingIncoming && 'animate-spin')} />}
            >
              Check Inbox
            </Button>
          </div>

          {incomingShares.length > 0 && (
            <div className="grid gap-3.5 xl:grid-cols-2">
              {incomingShares.map(share => {
                const m = share.manifest as {
                  name?: string;
                  description?: string;
                  minecraftVersion?: string;
                  loader?: string;
                  iconDataUrl?: string;
                  mods?: unknown[];
                };
                const packTitle = m?.name || 'Shared Modpack';
                const modsCount = Array.isArray(m?.mods) ? m.mods.length : 0;
                const accepting = respondingShareId === `accept:${share.shareId}`;
                const declining = respondingShareId === `decline:${share.shareId}`;
                const busy = respondingShareId !== null;
                return (
                  <InteractiveGlassCard
                    key={share.shareId}
                    padding="lg"
                    className="border-accent-primary/40 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {share.fromAvatarUrl ? (
                            <SafeImage
                              src={share.fromAvatarUrl}
                              alt={share.fromUsername}
                              className="h-5 w-5 rounded-full object-cover"
                            />
                          ) : (
                            <Users className="h-4 w-4 text-text-muted" />
                          )}
                          <span className="truncate font-mono text-xs text-text-secondary">
                            from <strong className="text-text-primary">@{share.fromUsername}</strong>
                          </span>
                        </div>
                        <Badge variant="primary" size="sm" className="font-mono text-[10px]">
                          INCOMING
                        </Badge>
                      </div>

                      <div className="flex items-center gap-3.5">
                        {m?.iconDataUrl ? (
                          <SafeImage
                            src={m.iconDataUrl}
                            alt={packTitle}
                            className="h-12 w-12 shrink-0 rounded-xl border border-border-primary object-cover"
                          />
                        ) : (
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border-secondary bg-bg-tertiary/75">
                            <Package className="h-5 w-5 text-text-primary" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <h3 className="truncate text-base font-semibold text-text-primary">
                            {packTitle}
                          </h3>
                          {m?.description && (
                            <p className="mt-0.5 line-clamp-1 text-xs text-text-muted">
                              {m.description}
                            </p>
                          )}
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            {m?.loader && (
                              <Badge variant="neutral" size="sm" className="uppercase font-mono text-[10px]">
                                {m.loader}
                              </Badge>
                            )}
                            {m?.minecraftVersion && (
                              <Badge variant="neutral" size="sm" className="font-mono text-[11px]">
                                MC {m.minecraftVersion}
                              </Badge>
                            )}
                            <Badge variant="primary" size="sm" className="font-mono text-[11px]">
                              {modsCount} mod{modsCount === 1 ? '' : 's'}
                            </Badge>
                          </div>
                        </div>
                      </div>

                      {share.message && (
                        <p className="rounded-xl border border-border-primary bg-bg-tertiary/45 px-3 py-2 text-xs italic text-text-secondary">
                          &ldquo;{share.message}&rdquo;
                        </p>
                      )}

                      {acceptProgress[share.shareId] && (
                        <div className="space-y-1.5 rounded-xl border border-accent-primary/35 bg-accent-primary/[0.06] px-3 py-2.5">
                          <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                            <span className="truncate text-text-secondary">
                              {acceptProgress[share.shareId].message}
                            </span>
                            <span className="shrink-0 font-semibold text-text-primary tabular-nums">
                              <RollingNumber value={acceptProgress[share.shareId].percent} />%
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-bg-tertiary/80">
                            <div
                              className="h-full rounded-full bg-accent-primary shadow-glow transition-[width] duration-200 ease-out"
                              style={{
                                width: `${Math.min(100, Math.max(5, acceptProgress[share.shareId].percent))}%`,
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-end gap-2 border-t border-border-primary/70 pt-3">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        className="text-semantic-error hover:bg-semantic-error/10"
                        leftIcon={
                          declining ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <X className="h-3.5 w-3.5" />
                          )
                        }
                        onClick={() => void handleDeclineSharedPack(share)}
                      >
                        {declining ? 'Declining…' : 'Decline'}
                      </Button>
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={busy}
                        leftIcon={
                          accepting ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Check className="h-3.5 w-3.5" />
                          )
                        }
                        onClick={() => void handleAcceptSharedPack(share)}
                      >
                        {accepting ? 'Downloading…' : 'Accept'}
                      </Button>
                    </div>
                  </InteractiveGlassCard>
                );
              })}
            </div>
          )}
        </section>
      )}

      <section className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg font-semibold text-text-primary">{t('modpacks.saved')}</h2>
            {loadingPacks && <Loader2 className="h-4 w-4 animate-spin text-text-muted" />}
          </div>

          {packs.length > 0 && (
            <div className="flex flex-wrap items-center gap-2.5">
              <Input
                placeholder="Search modpacks or included mods…"
                value={packSearch}
                onChange={e => setPackSearch(e.target.value)}
                leftIcon={<Search className="h-4 w-4" />}
                clearable
                className="w-64"
              />
              <Select
                value={packLoaderFilter}
                onChange={e => setPackLoaderFilter(e.target.value)}
                fullWidth={false}
                className="w-36"
                options={[
                  { value: 'all', label: 'All Loaders' },
                  { value: 'fabric', label: 'Fabric' },
                  { value: 'forge', label: 'Forge' },
                  { value: 'neoforge', label: 'NeoForge' },
                  { value: 'quilt', label: 'Quilt' },
                ]}
              />
            </div>
          )}
        </div>

        {filteredPacks.length === 0 && !loadingPacks ? (
          <AsciiEmptyState
            preset="creeper"
            tag={packs.length === 0 ? 'NO MODPACKS' : 'NO MATCHES'}
            title={packs.length === 0 ? 'No modpacks yet' : 'No modpacks match your filter'}
            description={
              packs.length === 0
                ? 'Create a modpack above with your Minecraft version and loader, then open it to browse and install compatible mods from Modrinth.'
                : 'Clear your search query or loader filter to see all saved modpacks.'
            }
          />
        ) : (
          <div className="grid gap-4 xl:grid-cols-2">
            {filteredPacks.map((pack, idx) => (
              <motion.div
                key={pack.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.2,
                  delay: Math.min(idx * 0.04, 0.24),
                  ease: [0.22, 1, 0.36, 1],
                }}
              >
                <InteractiveGlassCard
                  padding="lg"
                  className="cursor-pointer text-left h-full flex flex-col justify-between"
                  onClick={() => navigate(`/modpacks/${encodeURIComponent(pack.id)}`)}
                >
                  <div>
                    <div className="flex min-w-0 items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3.5">
                        {pack.icon ? (
                          <SafeImage
                            src={pack.icon}
                            alt={pack.name}
                            className="h-12 w-12 flex-shrink-0 rounded-xl border border-border-primary object-cover"
                          />
                        ) : (
                          <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-xl border border-border-secondary bg-bg-tertiary/75">
                            <Package className="h-5 w-5 text-text-primary" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <h3 className="truncate text-base font-semibold text-text-primary">
                            {pack.name}
                          </h3>
                          {pack.description && (
                            <p className="mt-0.5 line-clamp-1 text-xs text-text-muted">
                              {pack.description}
                            </p>
                          )}
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <Badge
                              variant="neutral"
                              size="sm"
                              className="uppercase font-mono text-[10px]"
                            >
                              {pack.loader}
                            </Badge>
                            <Badge variant="neutral" size="sm" className="font-mono text-[11px]">
                              MC {pack.minecraftVersion}
                            </Badge>
                            <Badge variant="primary" size="sm" className="font-mono text-[11px]">
                              <RollingNumber value={pack.mods.length} suffix=" mods" />
                            </Badge>
                            {pack.linkedLauncher && (
                              <Badge variant="success" size="sm" className="font-mono text-[10px]">
                                <Link2 className="mr-1 inline h-2.5 w-2.5" />
                                {pack.linkedLauncher.launcher}
                              </Badge>
                            )}
                          </div>
                        </div>
                      </div>

                      <div
                        className="flex items-center shrink-0"
                        onClick={e => e.stopPropagation()}
                      >
                        <DropdownMenu
                          align="end"
                          trigger={({ onClick, ref }) => (
                            <button
                              ref={ref}
                              type="button"
                              onClick={onClick}
                              className="btn btn-ghost btn-icon h-8 w-8"
                              aria-label="More Actions"
                            >
                              <MoreVertical className="h-4 w-4" />
                            </button>
                          )}
                          items={[
                            {
                              label: 'Share with Friend',
                              icon: <Share2 className="h-4 w-4" />,
                              onClick: () => setSharingPack(pack),
                            },
                            {
                              label: 'Export Manifest (.json)',
                              icon: <FileDown className="h-4 w-4" />,
                              onClick: () => void handleExportPack(pack),
                            },
                            {
                              label: 'Copy Share Summary',
                              icon: <Copy className="h-4 w-4" />,
                              onClick: () =>
                                void copyModpackShareSummary(pack).then(() =>
                                  addToast({
                                    type: 'success',
                                    title: 'Modpack summary copied',
                                    message: 'Ready to paste and share with friends.',
                                  }),
                                ),
                            },
                            {
                              label: 'Configure Modpack',
                              icon: <Settings2 className="h-4 w-4" />,
                              onClick: () => setConfiguringPack(pack),
                            },
                            {
                              label: 'Open Folder',
                              icon: <FolderOpen className="h-4 w-4" />,
                              onClick: () => void openLocalFolder(pack.path),
                            },
                            {
                              label: 'Duplicate Modpack',
                              icon: <Copy className="h-4 w-4" />,
                              onClick: () => void handleDuplicatePack(pack),
                            },
                            { type: 'separator' },
                            {
                              label: 'Delete Modpack',
                              icon: <Trash2 className="h-4 w-4" />,
                              danger: true,
                              onClick: () => setDeleteTarget(pack),
                            },
                          ]}
                        />
                      </div>
                    </div>

                    {pack.mods.length > 0 && (
                      <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
                        {pack.mods.slice(0, 4).map(mod => (
                          <span
                            key={mod.fileName || mod.projectId}
                            className="rounded-md border border-border-primary bg-bg-tertiary/65 px-2 py-0.5 font-mono text-[11px] text-text-secondary truncate max-w-[150px]"
                          >
                            {mod.title}
                          </span>
                        ))}
                        {pack.mods.length > 4 && (
                          <span className="rounded-md border border-border-primary bg-bg-secondary/70 px-2 py-0.5 font-mono text-[11px] text-text-muted">
                            +{pack.mods.length - 4} more
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div
                    className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-border-primary bg-bg-tertiary/55 px-3 py-1.5"
                    onClick={e => e.stopPropagation()}
                  >
                    <p
                      className="min-w-0 flex-1 truncate font-mono text-[11px] text-text-muted"
                      title={pack.path}
                    >
                      {pack.path}
                    </p>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        title="Share with Friend"
                        aria-label="Share with Friend"
                        onClick={() => setSharingPack(pack)}
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-text-secondary hover:bg-bg-secondary hover:text-text-primary transition-colors"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Export Manifest (.json)"
                        aria-label="Export Manifest"
                        onClick={() => void handleExportPack(pack)}
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-text-secondary hover:bg-bg-secondary hover:text-text-primary transition-colors"
                      >
                        <FileDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Open Folder"
                        aria-label="Open Folder"
                        onClick={() => void openLocalFolder(pack.path)}
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-text-secondary hover:bg-bg-secondary hover:text-text-primary transition-colors"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </InteractiveGlassCard>
              </motion.div>
            ))}
          </div>
        )}
      </section>

      <ConfigureModpackModal
        pack={configuringPack}
        onClose={() => setConfiguringPack(null)}
        onSaved={updated =>
          setPacks(prev => prev.map(p => (p.id === updated.id ? updated : p)))
        }
      />

      <ShareModpackModal pack={sharingPack} onClose={() => setSharingPack(null)} />

      <ImportLauncherModal
        isOpen={importLauncherOpen}
        onClose={() => setImportLauncherOpen(false)}
        onImported={(created, summary) => {
          setPacks(prev => [created, ...prev]);
          addToast({
            type: 'success',
            title: `Imported "${created.name}"`,
            message: summary,
          });
          navigate(`/modpacks/${encodeURIComponent(created.id)}`);
        }}
      />

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDeletePack()}
        title="Delete Modpack"
        message={
          deleteTarget
            ? `Delete "${deleteTarget.name}" and its isolated mods folder from disk? This cannot be undone.`
            : ''
        }
        variant="danger"
        confirmText="Delete"
      />
    </div>
  );
}

// ========================================
// Modpack Detail Page
// ========================================

type ModVersionStatus =
  | { state: 'up-to-date'; current: string }
  | { state: 'update-available'; current: string; latest: string; latestFile: ModrinthModSelection }
  | { state: 'incompatible'; current: string; reason: string }
  | { state: 'local'; reason: string };

export function ModpackDetailPage() {
  const navigate = useNavigate();
  const { modpackId } = useParams<{ modpackId: string }>();
  const [pack, setPack] = useState<ModpackFolderRecord>();
  const [diskMods, setDiskMods] = useState<ModpackDiskModEntry[]>([]);
  const [selectedMods, setSelectedMods] = useState<ModrinthModSelection[]>([]);
  const [checkedKeys, setCheckedKeys] = useState<Set<string>>(new Set());
  const [versionStatuses, setVersionStatuses] = useState<Record<string, ModVersionStatus>>({});
  const [modIcons, setModIcons] = useState<Record<string, string>>({});
  const [showAllMods, setShowAllMods] = useState(false);
  const [modSearch, setModSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'enabled' | 'disabled' | 'queued'>(
    'all',
  );
  const [sortBy, setSortBy] = useState<'name' | 'size' | 'status'>('name');
  const [busyModKey, setBusyModKey] = useState<string | null>(null);
  const [checkingAllUpdates, setCheckingAllUpdates] = useState(false);
  const [installingAllDeps, setInstallingAllDeps] = useState(false);
  const [applyModalOpen, setApplyModalOpen] = useState(false);
  const [targetServerId, setTargetServerId] = useState('');
  const [cleanExistingServerMods, setCleanExistingServerMods] = useState(true);
  const [applyingToServer, setApplyingToServer] = useState(false);
  const [linkLauncherOpen, setLinkLauncherOpen] = useState(false);
  const [launcherSyncing, setLauncherSyncing] = useState<'push' | 'pull' | null>(null);
  const [uploadingCustomMods, setUploadingCustomMods] = useState(false);
  const [scanningMods, setScanningMods] = useState(false);
  const customModInputRef = useRef<HTMLInputElement | null>(null);
  const repository = useGithubAccountStore(state => state.repository);
  const authMode = useGithubAccountStore(state => state.authMode);
  const [configureOpen, setConfigureOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingDisk, setLoadingDisk] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{ percent: number; message: string } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [legacyModsCount, setLegacyModsCount] = useState(0);
  const { addToast } = useToast();
  const serversMap = useServersStore(state => state.servers);
  const allServers = useMemo(() => Object.values(serversMap), [serversMap]);

  const refreshDiskMods = useCallback(async (targetPackId: string) => {
    if (!isTauri()) return;
    setLoadingDisk(true);
    try {
      const items = await listModpackModsDisk(targetPackId);
      setDiskMods(items);
    } catch {
      // ignore if folder hasn't been written yet
    } finally {
      setLoadingDisk(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    listModpackFolders()
      .then(records => {
        if (!active) return;
        const found = records.find(record => record.id === modpackId);
        if (!found) {
          setError('This modpack could not be found.');
          return;
        }
        const editableMods = found.mods
          .filter(mod => Boolean(mod.url))
          .map(mod => ({
            ...mod,
            url: mod.url ?? '',
            clientSide: mod.clientSide ?? 'optional',
            serverSide: mod.serverSide ?? 'optional',
            loader: (mod.loader || found.loader) as ServerType,
          }));
        setPack(found);
        setSelectedMods(editableMods);
        setLegacyModsCount(found.mods.length - editableMods.length);
        setError(null);
        void refreshDiskMods(found.id);
      })
      .catch(cause => {
        if (active) setError(`Could not load modpack: ${String(cause)}`);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [modpackId, refreshDiskMods]);

  const handleToggleDiskMod = async (mod: ModpackDiskModEntry, enabled: boolean) => {
    if (!pack) return;
    try {
      const updatedList = await toggleModpackMod(pack.id, mod.fileName, enabled);
      setDiskMods(updatedList);
      addToast({
        type: 'success',
        title: enabled ? `Enabled ${mod.title}` : `Disabled ${mod.title}`,
      });
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not toggle mod', message: String(cause) });
    }
  };

  const handleRemoveInstalledMod = async (mod: ModpackDiskModEntry) => {
    if (!pack) return;
    try {
      const updatedPack = await removeModpackMod(pack.id, mod.fileName);
      setPack(updatedPack);
      setSelectedMods(prev =>
        prev.filter(
          s =>
            s.fileName.toLowerCase() !== mod.baseFileName.toLowerCase() &&
            (!mod.projectId || s.projectId !== mod.projectId),
        ),
      );
      await refreshDiskMods(pack.id);
      addToast({ type: 'success', title: `Removed ${mod.title}` });
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not remove mod', message: String(cause) });
    }
  };

  const checkSingleModVersion = async (mod: {
    projectId?: string | null;
    title: string;
    versionNumber: string;
    baseFileName: string;
  }): Promise<ModVersionStatus> => {
    if (!pack) {
      return { state: 'local', reason: 'Modpack not loaded' };
    }
    if (!mod.projectId) {
      return { state: 'local', reason: 'Local JAR (no Modrinth project ID)' };
    }
    const versions = await fetchModrinthProjectVersions(
      mod.projectId,
      pack.minecraftVersion,
      pack.loader,
    );
    const compatible = versions.filter(
      v =>
        v.gameVersions.includes(pack.minecraftVersion) &&
        v.loaders.map(l => l.toLowerCase()).includes(pack.loader.toLowerCase()),
    );
    const latest =
      compatible.find(v => v.versionType === 'release') ??
      compatible[0] ??
      versions.find(v => v.versionType === 'release') ??
      versions[0];

    if (!latest) {
      return {
        state: 'incompatible',
        current: mod.versionNumber,
        reason: `No compatible ${pack.loader.toUpperCase()} build found for MC ${pack.minecraftVersion}`,
      };
    }
    if (latest.versionNumber === mod.versionNumber) {
      return { state: 'up-to-date', current: mod.versionNumber };
    }
    const file =
      latest.files.find(f => f.primary) ??
      latest.files.find(f => f.fileName.toLowerCase().endsWith('.jar'));
    if (!file) {
      return {
        state: 'incompatible',
        current: mod.versionNumber,
        reason: 'Latest version has no downloadable .jar file',
      };
    }
    return {
      state: 'update-available',
      current: mod.versionNumber,
      latest: latest.versionNumber,
      latestFile: {
        projectId: mod.projectId,
        title: mod.title,
        versionId: latest.id,
        versionNumber: latest.versionNumber,
        fileName: file.fileName,
        url: file.url,
        size: file.size,
        clientSide: 'optional',
        serverSide: 'optional',
        loader: pack.loader as ServerType,
      },
    };
  };

  const handleCheckModVersion = async (mod: {
    projectId?: string | null;
    title: string;
    versionNumber: string;
    baseFileName: string;
  }) => {
    setBusyModKey(`chk:${mod.baseFileName}`);
    try {
      const status = await checkSingleModVersion(mod);
      setVersionStatuses(prev => ({ ...prev, [mod.baseFileName]: status }));
      if (status.state === 'up-to-date') {
        addToast({
          type: 'success',
          title: `${mod.title} is up to date`,
          message: `Version ${status.current} matches latest ${pack?.loader.toUpperCase()} build for MC ${pack?.minecraftVersion}.`,
        });
      } else if (status.state === 'update-available') {
        addToast({
          type: 'info',
          title: `Update available for ${mod.title}`,
          message: `${status.current} → ${status.latest}. Click "Update" to install.`,
        });
      } else if (status.state === 'incompatible') {
        addToast({
          type: 'warning',
          title: `${mod.title} compatibility warning`,
          message: status.reason,
        });
      } else {
        addToast({
          type: 'info',
          title: `${mod.title}: Local JAR`,
          message: status.reason,
        });
      }
    } catch (cause) {
      addToast({ type: 'error', title: 'Version check failed', message: String(cause) });
    } finally {
      setBusyModKey(null);
    }
  };

  const handleApplyDetectedUpdate = async (
    mod: { projectId?: string | null; title: string; versionNumber: string; baseFileName: string },
    latestFile: ModrinthModSelection,
  ) => {
    setBusyModKey(`upd:${mod.baseFileName}`);
    try {
      const exists = selectedMods.some(s => s.projectId === latestFile.projectId);
      const nextList = exists
        ? selectedMods.map(s => (s.projectId === latestFile.projectId ? latestFile : s))
        : [...selectedMods, latestFile];
      setSelectedMods(nextList);
      await persistModsImmediate(
        nextList,
        `Updated ${mod.title} (${mod.versionNumber} → ${latestFile.versionNumber})`,
      );
      setVersionStatuses(prev => ({
        ...prev,
        [latestFile.fileName]: { state: 'up-to-date', current: latestFile.versionNumber },
      }));
    } finally {
      setBusyModKey(null);
    }
  };

  const handleInstallDependenciesBatch = async (
    targets: Array<{ projectId?: string | null; title: string; baseFileName: string }>,
  ) => {
    if (!pack) return;
    const withProject = targets.filter(t => Boolean(t.projectId));
    if (withProject.length === 0) {
      addToast({
        type: 'info',
        title: 'No Modrinth mods to scan',
        message: 'Dependency resolution requires mods with a Modrinth project ID.',
      });
      return;
    }
    setInstallingAllDeps(true);
    try {
      const existingIds = new Set<string>([
        ...selectedMods.map(s => s.projectId).filter(Boolean),
        ...diskMods.map(d => d.projectId ?? '').filter(Boolean),
      ]);
      const collected: ModrinthModSelection[] = [];
      const collectedIds = new Set<string>();

      for (const mod of withProject) {
        if (!mod.projectId) continue;
        try {
          const details = await getModrinthProjectDetails(
            mod.projectId,
            pack.minecraftVersion,
            pack.loader,
          );
          for (const dep of details.dependencies) {
            if (
              dep.file &&
              !existingIds.has(dep.file.projectId) &&
              !collectedIds.has(dep.file.projectId)
            ) {
              collectedIds.add(dep.file.projectId);
              collected.push(dep.file);
            }
          }
        } catch {
          // Skip individual lookup failures
        }
      }

      if (collected.length === 0) {
        addToast({
          type: 'success',
          title: 'All dependencies satisfied',
          message: `Scanned ${withProject.length} mod${withProject.length === 1 ? '' : 's'} — no missing required dependencies.`,
        });
        return;
      }

      const nextList = [...selectedMods, ...collected];
      setSelectedMods(nextList);
      await persistModsImmediate(
        nextList,
        `Installed ${collected.length} missing dependenc${collected.length === 1 ? 'y' : 'ies'} (${collected.map(c => c.title).join(', ')})`,
      );
    } catch (cause) {
      addToast({
        type: 'error',
        title: 'Dependency installation failed',
        message: String(cause),
      });
    } finally {
      setInstallingAllDeps(false);
    }
  };

  const handleInstallDependencies = async (mod: {
    projectId?: string | null;
    title: string;
    baseFileName: string;
  }) => {
    if (!pack || !mod.projectId) {
      addToast({
        type: 'info',
        title: 'Local JAR',
        message: 'Dependency lookup requires a Modrinth project ID.',
      });
      return;
    }
    setBusyModKey(`dep:${mod.baseFileName}`);
    try {
      const details = await getModrinthProjectDetails(
        mod.projectId,
        pack.minecraftVersion,
        pack.loader,
      );
      const missing = details.dependencies.filter(
        d =>
          d.file &&
          !selectedMods.some(s => s.projectId === d.file!.projectId) &&
          !diskMods.some(dm => dm.projectId === d.file!.projectId),
      );
      if (missing.length === 0) {
        addToast({
          type: 'success',
          title: 'All dependencies satisfied',
          message: `${mod.title} has no missing Modrinth dependencies.`,
        });
        return;
      }
      const nextList = [
        ...selectedMods,
        ...missing
          .map(d => d.file!)
          .filter(f => !selectedMods.some(p => p.projectId === f.projectId)),
      ];
      setSelectedMods(nextList);
      await persistModsImmediate(
        nextList,
        `Installed ${missing.length} dependenc${missing.length === 1 ? 'y' : 'ies'} (${missing.map(m => m.title).join(', ')})`,
      );
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not resolve dependencies', message: String(cause) });
    } finally {
      setBusyModKey(null);
    }
  };

  const persistModsImmediate = async (
    nextMods: ModrinthModSelection[],
    successTitle?: string,
  ) => {
    if (!pack) return;
    setSaving(true);
    setSyncProgress({ percent: 8, message: 'Preparing modpack download…' });
    setError(null);
    try {
      const updated = await updateModpackFolder(pack.id, nextMods);
      setPack(updated);
      setSelectedMods(
        updated.mods.map(mod => ({
          ...mod,
          url: mod.url ?? '',
          clientSide: mod.clientSide ?? 'optional',
          serverSide: mod.serverSide ?? 'optional',
          loader: (mod.loader || updated.loader) as ServerType,
        })),
      );
      setLegacyModsCount(0);
      await refreshDiskMods(updated.id);
      addToast({
        type: 'success',
        title: successTitle || 'Modpack synced to disk',
        message: `${updated.mods.length} mod${updated.mods.length === 1 ? '' : 's'} stored in ${updated.path}\\mods.`,
      });
    } catch (cause) {
      const message = String(cause);
      setError(`Could not download modpack mods: ${message}`);
      addToast({ type: 'error', title: 'Mod download failed', message });
    } finally {
      setSaving(false);
      setSyncProgress(null);
    }
  };

  const saveMods = async () => {
    await persistModsImmediate(selectedMods, 'Modpack synced to disk');
  };

  const unifiedMods = useMemo(() => {
    const diskBaseSet = new Set(diskMods.map(d => d.baseFileName.toLowerCase()));
    const queuedExtras = selectedMods
      .filter(s => !diskBaseSet.has(s.fileName.toLowerCase()))
      .map(s => ({
        fileName: s.fileName,
        baseFileName: s.fileName,
        enabled: true,
        size: s.size,
        projectId: s.projectId,
        title: s.title,
        versionNumber: s.versionNumber,
        loader: s.loader,
        serverSide: s.serverSide,
        onDisk: false,
        source: inferModSource(s),
        queuedOnly: true,
      }));

    const baseList = diskMods.map(d => ({
      ...d,
      source: inferModSource({ source: d.source, projectId: d.projectId }),
      queuedOnly: false,
    }));
    const combined = [...queuedExtras, ...baseList];

    const q = modSearch.trim().toLowerCase();
    const filtered = combined.filter(item => {
      if (statusFilter === 'enabled' && (!item.enabled || item.queuedOnly)) return false;
      if (statusFilter === 'disabled' && (item.enabled || item.queuedOnly)) return false;
      if (statusFilter === 'queued' && !item.queuedOnly) return false;
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !item.baseFileName.toLowerCase().includes(q) &&
        !item.versionNumber.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    return filtered.sort((a, b) => {
      if (sortBy === 'size') return b.size - a.size;
      if (sortBy === 'status') {
        const rank = (x: typeof a) => (x.queuedOnly ? 0 : x.enabled ? 1 : 2);
        return rank(a) - rank(b) || a.title.localeCompare(b.title);
      }
      return a.title.localeCompare(b.title);
    });
  }, [diskMods, modSearch, selectedMods, sortBy, statusFilter]);

  const visibleMods = showAllMods ? unifiedMods : unifiedMods.slice(0, 4);

  const toggleChecked = (key: string) => {
    setCheckedKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const allFilteredSelected =
    unifiedMods.length > 0 && unifiedMods.every(m => checkedKeys.has(m.baseFileName));

  const handleToggleSelectAll = () => {
    if (allFilteredSelected) {
      setCheckedKeys(new Set());
    } else {
      setCheckedKeys(new Set(unifiedMods.map(m => m.baseFileName)));
    }
  };

  const runBulkToggle = async (enable: boolean) => {
    if (!pack) return;
    const targets = diskMods.filter(m => checkedKeys.has(m.baseFileName) && m.enabled !== enable);
    for (const m of targets) {
      await toggleModpackMod(pack.id, m.fileName, enable).catch(() => {});
    }
    await refreshDiskMods(pack.id);
    setCheckedKeys(new Set());
    addToast({
      type: 'success',
      title: enable ? 'Enabled selected mods' : 'Disabled selected mods',
    });
  };

  const runBulkRemove = async () => {
    if (!pack || checkedKeys.size === 0) return;
    const targets = unifiedMods.filter(m => checkedKeys.has(m.baseFileName));
    for (const mod of targets) {
      if (!mod.queuedOnly) {
        await removeModpackMod(pack.id, mod.fileName).catch(() => {});
      }
    }
    const removedKeys = new Set(targets.map(t => t.baseFileName.toLowerCase()));
    const removedProjectIds = new Set(
      targets.map(t => t.projectId).filter((id): id is string => Boolean(id)),
    );
    setSelectedMods(prev =>
      prev.filter(
        s =>
          !removedKeys.has(s.fileName.toLowerCase()) &&
          (!s.projectId || !removedProjectIds.has(s.projectId)),
      ),
    );
    await refreshDiskMods(pack.id);
    setCheckedKeys(new Set());
    addToast({
      type: 'success',
      title: `Removed ${targets.length} selected mod${targets.length === 1 ? '' : 's'}`,
    });
  };

  const pendingUpdatesList = useMemo(() => {
    return Object.entries(versionStatuses)
      .filter(
        (entry): entry is [string, Extract<ModVersionStatus, { state: 'update-available' }>] =>
          entry[1].state === 'update-available',
      )
      .map(([, status]) => status.latestFile);
  }, [versionStatuses]);

  // Batch-load Modrinth avatars for all installed/queued mods in one API call
  const modIconProjectIdsKey = useMemo(() => {
    const ids = new Set<string>();
    for (const m of diskMods) {
      if (m.projectId) ids.add(m.projectId);
    }
    for (const m of selectedMods) {
      if (m.projectId) ids.add(m.projectId);
    }
    return Array.from(ids).sort().join(',');
  }, [diskMods, selectedMods]);

  useEffect(() => {
    if (!isTauri() || !modIconProjectIdsKey) return;
    const allIds = modIconProjectIdsKey.split(',').filter(Boolean);
    const missing = allIds.filter(id => !modIcons[id]);
    if (missing.length === 0) return;
    let active = true;
    fetchModrinthProjectIcons(missing)
      .then(fetched => {
        if (active && Object.keys(fetched).length > 0) {
          setModIcons(prev => ({ ...prev, ...fetched }));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [modIconProjectIdsKey]);

  useEffect(() => {
    if (!isTauri() || !pack?.id) return;
    let unlisten: (() => void) | null = null;
    void listen<{
      packId: string;
      percent: number;
      message: string;
    }>('modpack-download-progress', event => {
      if (event.payload.packId === pack.id) {
        setSyncProgress({
          percent: event.payload.percent,
          message: event.payload.message,
        });
      }
    }).then(fn => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [pack?.id]);

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-accent-primary" />
      </div>
    );
  }
  if (!pack) {
    return (
      <div className="mx-auto w-full max-w-6xl space-y-4">
        <Button
          type="button"
          variant="ghost"
          leftIcon={<ArrowLeft className="h-4 w-4" />}
          onClick={() => navigate('/modpacks')}
        >
          Back to Modpacks
        </Button>
        <p role="alert" className="text-sm text-semantic-error">
          {error || 'Modpack not found.'}
        </p>
      </div>
    );
  }

  const enabledCount = diskMods.filter(m => m.enabled).length;
  const disabledCount = diskMods.filter(m => !m.enabled).length;
  const totalPackBytes = diskMods.reduce((sum, m) => sum + (m.size || 0), 0);
  const unsavedCount = selectedMods.filter(
    s => !diskMods.some(d => d.baseFileName.toLowerCase() === s.fileName.toLowerCase()),
  ).length;

  const recommendedJavaLabel = (() => {
    const nums = pack.minecraftVersion
      .split(/[^0-9]+/)
      .filter(Boolean)
      .map(Number);
    if (nums[0] >= 26) return 'Java 25 LTS';
    if (nums[0] === 1 && (nums[1] > 20 || (nums[1] === 20 && (nums[2] ?? 0) >= 5))) {
      return 'Java 21 LTS';
    }
    if (nums[0] === 1 && nums[1] >= 17) return 'Java 17 LTS';
    return 'Java 8 LTS';
  })();

  const handleCheckVersionsBatch = async (
    targets: Array<{
      projectId?: string | null;
      title: string;
      versionNumber: string;
      baseFileName: string;
    }>,
  ) => {
    if (targets.length === 0) {
      addToast({ type: 'info', title: 'No mods to check' });
      return;
    }
    setCheckingAllUpdates(true);
    try {
      const nextStatuses: Record<string, ModVersionStatus> = {};
      let upToDate = 0;
      let updatesAvailable = 0;
      let incompatible = 0;
      let localOnly = 0;

      for (const mod of targets) {
        try {
          const status = await checkSingleModVersion(mod);
          nextStatuses[mod.baseFileName] = status;
          if (status.state === 'up-to-date') upToDate += 1;
          else if (status.state === 'update-available') updatesAvailable += 1;
          else if (status.state === 'incompatible') incompatible += 1;
          else localOnly += 1;
        } catch {
          // Skip individual lookup failures
        }
      }

      setVersionStatuses(prev => ({ ...prev, ...nextStatuses }));
      const parts = [
        upToDate > 0 ? `${upToDate} up to date` : null,
        updatesAvailable > 0 ? `${updatesAvailable} update${updatesAvailable === 1 ? '' : 's'} available` : null,
        incompatible > 0 ? `${incompatible} incompatible` : null,
        localOnly > 0 ? `${localOnly} local` : null,
      ].filter(Boolean);

      addToast({
        type: incompatible > 0 ? 'warning' : updatesAvailable > 0 ? 'info' : 'success',
        title: `Checked ${targets.length} mod${targets.length === 1 ? '' : 's'}`,
        message: parts.join(' · ') || 'Version check completed.',
      });
    } finally {
      setCheckingAllUpdates(false);
    }
  };

  const handleUpdateAllDetected = async () => {
    if (pendingUpdatesList.length === 0) return;
    const byProject = new Map(pendingUpdatesList.map(f => [f.projectId, f]));
    const nextList = selectedMods.map(s => byProject.get(s.projectId) ?? s);
    for (const file of pendingUpdatesList) {
      if (!nextList.some(s => s.projectId === file.projectId)) {
        nextList.push(file);
      }
    }
    setSelectedMods(nextList);
    await persistModsImmediate(
      nextList,
      `Updated ${pendingUpdatesList.length} mod${pendingUpdatesList.length === 1 ? '' : 's'} to latest version`,
    );
    setVersionStatuses(prev => {
      const updated = { ...prev };
      for (const file of pendingUpdatesList) {
        updated[file.fileName] = { state: 'up-to-date', current: file.versionNumber };
      }
      return updated;
    });
  };

  const handleExportCurrentPack = async () => {
    try {
      const result = await exportModpackManifestToPc(pack);
      if (!result) return;
      addToast({
        type: 'success',
        title: `Exported "${pack.name}"`,
        message: `Saved ${result.modCount} mod download link${result.modCount === 1 ? '' : 's'} to ${result.savedPath}`,
      });
    } catch (cause) {
      addToast({ type: 'error', title: 'Export failed', message: String(cause) });
    }
  };

  const handleUploadCustomJars = async (event: ChangeEvent<HTMLInputElement>) => {
    const fileList = event.target.files;
    if (!fileList || fileList.length === 0 || !pack) return;
    setUploadingCustomMods(true);
    try {
      const payloads: Array<{ fileName: string; bytes: number[] }> = [];
      for (const file of Array.from(fileList)) {
        const buf = await file.arrayBuffer();
        payloads.push({
          fileName: file.name,
          bytes: Array.from(new Uint8Array(buf)),
        });
      }
      const repoFull = authMode === 'github' ? repository?.fullName ?? null : null;
      const updated = await uploadCustomModpackMods(pack.id, payloads, repoFull);
      setPack(updated);
      setSelectedMods(
        updated.mods.map(m => ({
          projectId: m.projectId,
          title: m.title,
          versionId: m.versionId,
          versionNumber: m.versionNumber,
          fileName: m.fileName,
          url: m.url || '',
          size: m.size,
          clientSide: m.clientSide || 'optional',
          serverSide: m.serverSide || 'optional',
          loader: (m.loader || updated.loader) as ServerType,
        })),
      );
      await refreshDiskMods(pack.id);
      addToast({
        type: 'success',
        title: `Uploaded ${payloads.length} custom mod${payloads.length === 1 ? '' : 's'}`,
        message: repoFull
          ? 'Identified via Modrinth / JAR metadata and synced to GitHub Vault for sharing.'
          : 'Identified via Modrinth / JAR metadata.',
      });
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not upload custom mods', message: String(cause) });
    } finally {
      setUploadingCustomMods(false);
      event.target.value = '';
    }
  };

  const handleScanAndIdentifyMods = async () => {
    if (!pack) return;
    setScanningMods(true);
    try {
      const updated = await scanModpackMods(pack.id);
      setPack(updated);
      setSelectedMods(
        updated.mods.map(m => ({
          projectId: m.projectId,
          title: m.title,
          versionId: m.versionId,
          versionNumber: m.versionNumber,
          fileName: m.fileName,
          url: m.url || '',
          size: m.size,
          clientSide: m.clientSide || 'optional',
          serverSide: m.serverSide || 'optional',
          loader: (m.loader || updated.loader) as ServerType,
        })),
      );
      await refreshDiskMods(pack.id);
      addToast({
        type: 'success',
        title: 'Mod folder scanned',
        message: `Identified ${updated.mods.length} mod${updated.mods.length === 1 ? '' : 's'} via Modrinth SHA-1 & JAR metadata.`,
      });
    } catch (cause) {
      addToast({ type: 'error', title: 'Scan failed', message: String(cause) });
    } finally {
      setScanningMods(false);
    }
  };

  const handlePushToLauncher = async () => {
    if (!pack) return;
    setLauncherSyncing('push');
    try {
      const [updated, res] = await syncModpackToLauncher(pack.id);
      setPack(updated);
      addToast({ type: 'success', title: 'Pushed to Launcher', message: res.message });
    } catch (cause) {
      addToast({ type: 'error', title: 'Push to launcher failed', message: String(cause) });
    } finally {
      setLauncherSyncing(null);
    }
  };

  const handlePullFromLauncher = async () => {
    if (!pack) return;
    setLauncherSyncing('pull');
    try {
      const [updated, res] = await pullModpackFromLauncher(pack.id);
      setPack(updated);
      setSelectedMods(
        updated.mods.map(m => ({
          projectId: m.projectId,
          title: m.title,
          versionId: m.versionId,
          versionNumber: m.versionNumber,
          fileName: m.fileName,
          url: m.url || '',
          size: m.size,
          clientSide: m.clientSide || 'optional',
          serverSide: m.serverSide || 'optional',
          loader: (m.loader || updated.loader) as ServerType,
        })),
      );
      await refreshDiskMods(updated.id);
      addToast({ type: 'success', title: 'Pulled from Launcher', message: res.message });
    } catch (cause) {
      addToast({ type: 'error', title: 'Pull from launcher failed', message: String(cause) });
    } finally {
      setLauncherSyncing(null);
    }
  };

  const handleToggleAutoSyncLauncher = async (enabled: boolean) => {
    if (!pack?.linkedLauncher) return;
    try {
      const updated = await linkModpackLauncher({
        packId: pack.id,
        targetPath: pack.linkedLauncher.instancePath,
        launcherOverride: pack.linkedLauncher.launcher,
        autoSync: enabled,
        syncConfigs: pack.linkedLauncher.syncConfigs,
      });
      setPack(updated);
      addToast({
        type: 'info',
        title: enabled ? 'Launcher auto-sync enabled' : 'Launcher auto-sync paused',
      });
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not update auto-sync', message: String(cause) });
    }
  };

  const handleUnlinkLauncher = async () => {
    if (!pack) return;
    try {
      const updated = await unlinkModpackLauncher(pack.id);
      setPack(updated);
      addToast({ type: 'info', title: 'Launcher unlinked', message: pack.name });
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not unlink launcher', message: String(cause) });
    }
  };

  const handleApplyToServer = async () => {
    if (!targetServerId) return;
    setApplyingToServer(true);
    try {
      const res = await applyModpackToServer(pack.id, targetServerId, cleanExistingServerMods);
      const srv = serversMap[targetServerId];
      const parts = [
        `Copied ${res.copied} server-compatible mod${res.copied === 1 ? '' : 's'}.`,
      ];
      if (res.skippedClientOnly > 0) {
        parts.push(
          `Skipped ${res.skippedClientOnly} client-only (${res.skippedNames.slice(0, 4).join(', ')}${res.skippedNames.length > 4 ? '…' : ''}).`,
        );
      }
      if ((res.removedClientOnly ?? 0) > 0) {
        parts.push(
          `Deleted ${res.removedClientOnly} existing client-only mod${res.removedClientOnly === 1 ? '' : 's'} from server.`,
        );
      }
      if ((res.replacedStale ?? 0) > 0) {
        parts.push(`Cleaned ${res.replacedStale} stale mod${res.replacedStale === 1 ? '' : 's'}.`);
      }
      addToast({
        type: 'success',
        title: `Applied "${pack.name}" to ${srv?.name ?? 'server'}`,
        message: parts.join(' '),
      });
      setApplyModalOpen(false);
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not apply modpack', message: String(cause) });
    } finally {
      setApplyingToServer(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 space-y-6 pb-6">
      {/* Modpack Header with Share, Open Folder, Configure & More Actions */}
      <header className="glass rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3.5">
          <button
            type="button"
            onClick={() => navigate('/modpacks')}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border-primary bg-bg-tertiary/70 text-text-secondary hover:border-border-secondary hover:text-text-primary transition-colors"
            title="All Modpacks"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>

          {pack.icon ? (
            <SafeImage
              src={pack.icon}
              alt={pack.name}
              className="h-12 w-12 flex-shrink-0 rounded-xl border border-border-primary object-cover"
            />
          ) : (
            <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-xl border border-border-secondary bg-bg-tertiary">
              <Layers className="h-5 w-5 text-text-primary" />
            </div>
          )}

          <div className="min-w-0">
            <h1 className="truncate text-xl font-bold text-text-primary sm:text-2xl">
              {pack.name}
            </h1>
            {pack.description && (
              <p className="mt-0.5 line-clamp-1 text-xs text-text-muted">{pack.description}</p>
            )}
            <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs text-text-muted">
              <Badge variant="neutral" size="sm" className="uppercase font-mono text-[10px]">
                {pack.loader} {pack.loaderVersion}
              </Badge>
              <Badge variant="neutral" size="sm" className="font-mono text-[11px]">
                MC {pack.minecraftVersion}
              </Badge>
              <span>
                <RollingNumber value={enabledCount} /> enabled ·{' '}
                <RollingNumber value={disabledCount} /> disabled
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="primary"
            size="sm"
            leftIcon={<Server className="h-3.5 w-3.5" />}
            onClick={() => {
              if (!targetServerId && allServers.length > 0) {
                setTargetServerId(allServers[0].id);
              }
              setApplyModalOpen(true);
            }}
          >
            Apply to Server
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={checkingAllUpdates || unifiedMods.length === 0}
            leftIcon={
              checkingAllUpdates ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" />
              )
            }
            onClick={() => void handleCheckVersionsBatch(unifiedMods)}
          >
            {checkingAllUpdates ? 'Checking…' : 'Check Versions'}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={installingAllDeps || unifiedMods.length === 0}
            leftIcon={
              installingAllDeps ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <GitFork className="h-3.5 w-3.5" />
              )
            }
            onClick={() => void handleInstallDependenciesBatch(unifiedMods)}
          >
            {installingAllDeps ? 'Resolving…' : 'Install Deps'}
          </Button>
          <input
            ref={customModInputRef}
            type="file"
            accept=".jar"
            multiple
            className="hidden"
            onChange={e => void handleUploadCustomJars(e)}
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={uploadingCustomMods}
            leftIcon={
              uploadingCustomMods ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileUp className="h-3.5 w-3.5" />
              )
            }
            onClick={() => customModInputRef.current?.click()}
          >
            {uploadingCustomMods ? 'Uploading…' : 'Upload .jar'}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={scanningMods}
            leftIcon={
              scanningMods ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )
            }
            onClick={() => void handleScanAndIdentifyMods()}
          >
            {scanningMods ? 'Identifying…' : 'Identify Mods'}
          </Button>
          <div className="inline-flex items-center gap-0.5 rounded-xl border border-border-primary bg-bg-tertiary/55 p-0.5">
            <button
              type="button"
              title="Share with Friend"
              aria-label="Share with Friend"
              onClick={() => setShareOpen(true)}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-text-secondary hover:bg-bg-secondary hover:text-text-primary transition-colors"
            >
              <Share2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="Export Manifest (.json)"
              aria-label="Export Manifest"
              onClick={() => void handleExportCurrentPack()}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-text-secondary hover:bg-bg-secondary hover:text-text-primary transition-colors"
            >
              <FileDown className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="Open Mods Folder"
              aria-label="Open Mods Folder"
              onClick={() => void openLocalFolder(`${pack.path}\\mods`)}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-text-secondary hover:bg-bg-secondary hover:text-text-primary transition-colors"
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="Configure Modpack"
              aria-label="Configure Modpack"
              onClick={() => setConfigureOpen(true)}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-text-secondary hover:bg-bg-secondary hover:text-text-primary transition-colors"
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>
          </div>
          <DropdownMenu
            align="end"
            trigger={({ onClick, ref }) => (
              <button
                ref={ref}
                type="button"
                onClick={onClick}
                className="btn btn-secondary btn-icon h-[34px] w-[34px]"
                aria-label="More Actions"
              >
                <MoreVertical className="h-4 w-4" />
              </button>
            )}
            items={[
              {
                label: 'Share with Friend',
                icon: <Share2 className="h-4 w-4" />,
                onClick: () => setShareOpen(true),
              },
              {
                label: 'Export Manifest (.json)',
                icon: <FileDown className="h-4 w-4" />,
                onClick: () => void handleExportCurrentPack(),
              },
              {
                label: 'Copy Share Summary',
                icon: <Share2 className="h-4 w-4" />,
                onClick: () =>
                  void copyModpackShareSummary(pack).then(() =>
                    addToast({
                      type: 'success',
                      title: 'Modpack share summary copied',
                      message: 'Paste anywhere to share your mod list.',
                    }),
                  ),
              },
              {
                label: 'Open Pack Root Folder',
                icon: <FolderOpen className="h-4 w-4" />,
                onClick: () => void openLocalFolder(pack.path),
              },
              {
                label: 'Configure Modpack',
                icon: <Settings2 className="h-4 w-4" />,
                onClick: () => setConfigureOpen(true),
              },
              {
                label: 'Duplicate Modpack',
                icon: <Copy className="h-4 w-4" />,
                onClick: () =>
                  void duplicateModpack(pack.id)
                    .then(cloned => {
                      addToast({ type: 'success', title: 'Duplicated', message: cloned.name });
                      navigate(`/modpacks/${encodeURIComponent(cloned.id)}`);
                    })
                    .catch(e =>
                      addToast({ type: 'error', title: 'Duplicate failed', message: String(e) }),
                    ),
              },
              { type: 'separator' },
              {
                label: 'Delete Modpack',
                icon: <Trash2 className="h-4 w-4" />,
                danger: true,
                onClick: () => setDeleteOpen(true),
              },
            ]}
          />
        </div>
      </header>

      {/* MultiMC / Prism / PolyMC / Fork Binding Panel */}
      <InteractiveGlassCard padding="md" tiltDegree={1.2}>
        {pack.linkedLauncher ? (
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Link2 className="h-4 w-4 shrink-0 text-semantic-success" />
                <span className="text-sm font-semibold text-text-primary">
                  {pack.linkedLauncher.instanceName}
                </span>
                <Badge variant="success" size="sm" className="font-mono text-[10px]">
                  {pack.linkedLauncher.launcher}
                </Badge>
                {pack.linkedLauncher.lastSyncedAt && (
                  <span className="font-mono text-[10px] text-text-muted">
                    synced {new Date(pack.linkedLauncher.lastSyncedAt).toLocaleTimeString()}
                  </span>
                )}
              </div>
              <p
                className="truncate font-mono text-[11px] text-text-muted"
                title={pack.linkedLauncher.modsDir}
              >
                {pack.linkedLauncher.modsDir}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="mr-1">
                <Switch
                  checked={pack.linkedLauncher.autoSync}
                  onChange={e => void handleToggleAutoSyncLauncher(e.target.checked)}
                  label="Auto-sync"
                />
              </div>
              <Button
                type="button"
                variant="primary"
                size="sm"
                loading={launcherSyncing === 'push'}
                disabled={launcherSyncing !== null}
                leftIcon={<Upload className="h-3.5 w-3.5" />}
                onClick={() => void handlePushToLauncher()}
              >
                Push to Launcher
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={launcherSyncing === 'pull'}
                disabled={launcherSyncing !== null}
                leftIcon={<Download className="h-3.5 w-3.5" />}
                onClick={() => void handlePullFromLauncher()}
              >
                Pull from Launcher
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                title="Open instance folder"
                onClick={() => void openLocalFolder(pack.linkedLauncher!.instancePath)}
              >
                <FolderOpen className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setLinkLauncherOpen(true)}
              >
                Change
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                title="Unlink launcher instance"
                onClick={() => void handleUnlinkLauncher()}
              >
                <Unlink className="h-3.5 w-3.5 text-text-muted hover:text-semantic-error" />
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border-primary bg-bg-tertiary/60">
                <Link2 className="h-4 w-4 text-text-secondary" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-text-primary">
                  Link to MultiMC / Prism / PolyMC / Fork
                </p>
                <p className="text-xs text-text-muted">
                  Sync all mods (including client-only) to your launcher instance — servers automatically strip client-only mods.
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              leftIcon={<Link2 className="h-3.5 w-3.5" />}
              onClick={() => setLinkLauncherOpen(true)}
            >
              Link Instance
            </Button>
          </div>
        )}
      </InteractiveGlassCard>

      {/* Modpack Telemetry & Quick Info Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <InteractiveGlassCard padding="sm" tiltDegree={2.5}>
          <div className="flex items-center justify-between text-xs text-text-muted">
            <span className="font-mono uppercase tracking-wider text-[10px]">Mods Installed</span>
            <Package className="h-3.5 w-3.5" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono text-xl font-bold text-text-primary tabular-nums">
              <RollingNumber value={enabledCount} />
            </span>
            <span className="font-mono text-[11px] text-text-muted">
              enabled · {disabledCount} off
            </span>
          </div>
        </InteractiveGlassCard>

        <InteractiveGlassCard padding="sm" tiltDegree={2.5}>
          <div className="flex items-center justify-between text-xs text-text-muted">
            <span className="font-mono uppercase tracking-wider text-[10px]">Pack Disk Size</span>
            <HardDrive className="h-3.5 w-3.5" />
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold text-text-primary tabular-nums">
            {formatBytes(totalPackBytes)}
          </div>
        </InteractiveGlassCard>

        <InteractiveGlassCard padding="sm" tiltDegree={2.5}>
          <div className="flex items-center justify-between text-xs text-text-muted">
            <span className="font-mono uppercase tracking-wider text-[10px]">Required Java</span>
            <Cpu className="h-3.5 w-3.5" />
          </div>
          <div className="mt-1.5 font-mono text-base font-semibold text-text-primary">
            {recommendedJavaLabel}
          </div>
          <p className="font-mono text-[10px] text-text-muted">
            {pack.loader.toUpperCase()} · MC {pack.minecraftVersion}
          </p>
        </InteractiveGlassCard>

        <InteractiveGlassCard padding="sm" tiltDegree={2.5}>
          <div className="flex items-center justify-between text-xs text-text-muted">
            <span className="font-mono uppercase tracking-wider text-[10px]">Compatible Servers</span>
            <Server className="h-3.5 w-3.5" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono text-xl font-bold text-text-primary tabular-nums">
              <RollingNumber
                value={
                  allServers.filter(
                    s => s.type === pack.loader || s.version === pack.minecraftVersion,
                  ).length
                }
              />
            </span>
            <span className="font-mono text-[11px] text-text-muted">
              of {allServers.length} total
            </span>
          </div>
        </InteractiveGlassCard>
      </div>

      {/* Installed & Queued Mods Manager — Compact 2-per-Row Grid with Open All Toggle */}
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-text-primary">
              Installed &amp; Queued Mods (<RollingNumber value={unifiedMods.length} />)
            </h2>
            <p className="text-xs text-text-muted">
              Manage installed JARs, select all for bulk actions, check mod versions, or install missing dependencies.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {pendingUpdatesList.length > 0 && (
              <Button
                variant="primary"
                size="sm"
                disabled={saving}
                onClick={() => void handleUpdateAllDetected()}
                leftIcon={<Download className="h-3.5 w-3.5" />}
              >
                Update All ({pendingUpdatesList.length})
              </Button>
            )}
            {unifiedMods.length > 0 && (
              <Button
                variant={allFilteredSelected ? 'primary' : 'secondary'}
                size="sm"
                onClick={handleToggleSelectAll}
                leftIcon={
                  allFilteredSelected ? (
                    <CheckSquare className="h-3.5 w-3.5" />
                  ) : (
                    <Square className="h-3.5 w-3.5" />
                  )
                }
              >
                {allFilteredSelected
                  ? 'Deselect All'
                  : `Select All (${unifiedMods.length})`}
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void refreshDiskMods(pack.id)}
              leftIcon={<RefreshCw className={cn('h-3.5 w-3.5', loadingDisk && 'animate-spin')} />}
            >
              Rescan Disk
            </Button>
          </div>
        </div>

        {/* Clean Mod Management Filters */}
        <div className="flex flex-wrap items-center gap-2.5">
          <Input
            placeholder="Filter installed mods by name, version, or JAR…"
            value={modSearch}
            onChange={e => setModSearch(e.target.value)}
            leftIcon={<Search className="h-4 w-4" />}
            clearable
            className="min-w-[220px] flex-1"
          />

          <div className="inline-flex items-center gap-1 rounded-xl border border-border-primary bg-bg-tertiary/60 p-1">
            {(
              [
                { id: 'all', label: `All (${unifiedMods.length})` },
                { id: 'enabled', label: `Enabled (${enabledCount})` },
                { id: 'disabled', label: `Disabled (${disabledCount})` },
                ...(unsavedCount > 0
                  ? [{ id: 'queued' as const, label: `Queued (${unsavedCount})` }]
                  : []),
              ] as const
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={cn(
                  'rounded-lg px-2.5 py-1.5 font-mono text-[11px] transition-colors',
                  statusFilter === tab.id
                    ? 'bg-accent-primary text-text-inverse font-semibold shadow-glow'
                    : 'text-text-muted hover:text-text-primary',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <Select
            value={sortBy}
            onChange={e => setSortBy(e.target.value as 'name' | 'size' | 'status')}
            fullWidth={false}
            className="w-40"
            options={[
              { value: 'name', label: 'Sort: Name A–Z' },
              { value: 'status', label: 'Sort: Status' },
              { value: 'size', label: 'Sort: File Size' },
            ]}
          />
        </div>

        {/* Bulk Selection Actions */}
        {checkedKeys.size > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent-primary/35 bg-accent-primary/[0.08] px-3.5 py-2.5">
            <span className="font-mono text-xs text-text-primary">
              <RollingNumber value={checkedKeys.size} suffix={` / ${unifiedMods.length} selected`} />
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button variant="secondary" size="sm" onClick={() => void runBulkToggle(true)}>
                Enable
              </Button>
              <Button variant="secondary" size="sm" onClick={() => void runBulkToggle(false)}>
                Disable
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={checkingAllUpdates}
                leftIcon={
                  checkingAllUpdates ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5" />
                  )
                }
                onClick={() =>
                  void handleCheckVersionsBatch(
                    unifiedMods.filter(m => checkedKeys.has(m.baseFileName)),
                  )
                }
              >
                Check Versions
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={installingAllDeps}
                leftIcon={
                  installingAllDeps ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <GitFork className="h-3.5 w-3.5" />
                  )
                }
                onClick={() =>
                  void handleInstallDependenciesBatch(
                    unifiedMods.filter(m => checkedKeys.has(m.baseFileName)),
                  )
                }
              >
                Install Deps
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="text-semantic-error hover:bg-semantic-error/10"
                leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() => void runBulkRemove()}
              >
                Remove
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setCheckedKeys(new Set())}>
                Clear
              </Button>
            </div>
          </div>
        )}

        {/* 2-per-Row Compact Grid */}
        {unifiedMods.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border-primary py-10 text-center text-sm text-text-muted">
            {diskMods.length === 0 && selectedMods.length === 0
              ? 'No mods installed in this pack yet. Browse the Modrinth catalog below to add mods.'
              : 'No mods match your current filter.'}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {visibleMods.map(mod => {
                const isChecked = checkedKeys.has(mod.baseFileName);
                const checkingVer = busyModKey === `chk:${mod.baseFileName}`;
                const updating = busyModKey === `upd:${mod.baseFileName}`;
                const checkingDeps = busyModKey === `dep:${mod.baseFileName}`;
                const vStatus = versionStatuses[mod.baseFileName];
                return (
                  <div
                    key={`${mod.baseFileName}-${mod.queuedOnly ? 'q' : 'd'}`}
                    className={cn(
                      'cursor-reactive rounded-xl border p-3.5 flex flex-col justify-between gap-3 transition-colors',
                      isChecked
                        ? 'border-accent-primary/55 bg-accent-primary/[0.08]'
                        : 'border-border-primary bg-bg-tertiary/35 hover:border-border-secondary',
                      !mod.enabled && !mod.queuedOnly && 'opacity-65',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        {mod.projectId && modIcons[mod.projectId] ? (
                          <SafeImage
                            src={modIcons[mod.projectId]}
                            alt={mod.title}
                            className="h-10 w-10 shrink-0 rounded-xl border border-border-primary bg-bg-secondary object-cover"
                          />
                        ) : (
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border-primary bg-bg-secondary/75">
                            <Package className="h-4 w-4 text-text-muted" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-text-primary">
                            {mod.title}
                          </span>
                          <Badge variant="neutral" size="sm" className="font-mono text-[10px]">
                            {mod.versionNumber}
                          </Badge>
                          {(() => {
                            const src = inferModSource({ source: mod.source, projectId: mod.projectId });
                            if (src === 'curseforge') {
                              return (
                                <span className="inline-flex shrink-0 items-center rounded-md border border-amber-500/35 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wide text-amber-400">
                                  CurseForge
                                </span>
                              );
                            }
                            if (src === 'vault') {
                              return (
                                <span className="inline-flex shrink-0 items-center rounded-md border border-sky-500/35 bg-sky-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wide text-sky-400">
                                  Vault
                                </span>
                              );
                            }
                            if (src === 'custom') {
                              return (
                                <span className="inline-flex shrink-0 items-center rounded-md border border-border-secondary bg-bg-tertiary px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wide text-text-secondary">
                                  Local JAR
                                </span>
                              );
                            }
                            return (
                              <span className="inline-flex shrink-0 items-center rounded-md border border-emerald-500/35 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wide text-emerald-400">
                                Modrinth
                              </span>
                            );
                          })()}
                          {mod.queuedOnly ? (
                            <Badge variant="warning" size="sm" className="font-mono text-[9px]">
                              QUEUED
                            </Badge>
                          ) : mod.enabled ? (
                            <Badge variant="success" size="sm" className="font-mono text-[9px]">
                              ON
                            </Badge>
                          ) : (
                            <Badge variant="neutral" size="sm" className="font-mono text-[9px]">
                              OFF
                            </Badge>
                          )}
                          {mod.serverSide === 'unsupported' && (
                            <span
                              title="Client-only mod — kept in MultiMC/Prism, automatically removed on server"
                              className="inline-flex shrink-0 items-center rounded-md border border-violet-500/35 bg-violet-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wide text-violet-300"
                            >
                              Client Only
                            </span>
                          )}
                          {vStatus?.state === 'up-to-date' && (
                            <Badge variant="success" size="sm" className="font-mono text-[9px]">
                              <CheckCircle2 className="mr-1 h-2.5 w-2.5 inline" />
                              UP TO DATE
                            </Badge>
                          )}
                          {vStatus?.state === 'update-available' && (
                            <Badge variant="warning" size="sm" className="font-mono text-[9px]">
                              NEW: {vStatus.latest}
                            </Badge>
                          )}
                          {vStatus?.state === 'incompatible' && (
                            <Badge
                              variant="error"
                              size="sm"
                              className="font-mono text-[9px]"
                              title={vStatus.reason}
                            >
                              <ShieldAlert className="mr-1 h-2.5 w-2.5 inline" />
                              INCOMPATIBLE
                            </Badge>
                          )}
                          {vStatus?.state === 'local' && (
                            <Badge variant="neutral" size="sm" className="font-mono text-[9px]">
                              LOCAL JAR
                            </Badge>
                          )}
                        </div>
                        <p className="mt-1 truncate font-mono text-[11px] text-text-muted">
                          {mod.fileName} · {formatBytes(mod.size)}
                        </p>
                        </div>
                      </div>

                      {!mod.queuedOnly && mod.onDisk && (
                        <Switch
                          checked={mod.enabled}
                          onChange={e => void handleToggleDiskMod(mod, e.target.checked)}
                          aria-label={`Toggle ${mod.title}`}
                        />
                      )}
                    </div>

                    {/* Per-Mod Actions: Select, Check Version / Update, Install Dependencies, Remove */}
                    <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-border-primary/70 pt-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          variant={isChecked ? 'primary' : 'ghost'}
                          size="sm"
                          onClick={() => toggleChecked(mod.baseFileName)}
                          leftIcon={
                            isChecked ? (
                              <CheckSquare className="h-3.5 w-3.5" />
                            ) : (
                              <Square className="h-3.5 w-3.5" />
                            )
                          }
                        >
                          {isChecked ? 'Deselect' : 'Select'}
                        </Button>
                        {vStatus?.state === 'update-available' ? (
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            disabled={busyModKey !== null}
                            onClick={() => void handleApplyDetectedUpdate(mod, vStatus.latestFile)}
                            leftIcon={
                              updating ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <ArrowDownCircle className="h-3.5 w-3.5" />
                              )
                            }
                          >
                            Update
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={busyModKey !== null}
                            onClick={() => void handleCheckModVersion(mod)}
                            leftIcon={
                              checkingVer ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <ShieldCheck className="h-3.5 w-3.5" />
                              )
                            }
                          >
                            Check Version
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={busyModKey !== null}
                          onClick={() => void handleInstallDependencies(mod)}
                          leftIcon={
                            checkingDeps ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <GitFork className="h-3.5 w-3.5" />
                            )
                          }
                        >
                          Install Deps
                        </Button>
                      </div>

                      <button
                        type="button"
                        title="Remove mod"
                        onClick={() => {
                          if (mod.queuedOnly && mod.projectId) {
                            setSelectedMods(prev =>
                              prev.filter(item => item.projectId !== mod.projectId),
                            );
                          } else {
                            void handleRemoveInstalledMod(mod);
                          }
                        }}
                        className="p-1.5 rounded-lg text-text-muted hover:text-semantic-error hover:bg-semantic-error/10 transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Open All / Show Less Collapsible Toggle */}
            {unifiedMods.length > 4 && (
              <div className="flex justify-center pt-1">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowAllMods(prev => !prev)}
                  leftIcon={
                    showAllMods ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )
                  }
                >
                  {showAllMods
                    ? 'Show Less (Latest 4)'
                    : `Open All (${unifiedMods.length} mods)`}
                </Button>
              </div>
            )}
          </>
        )}
      </Card>

      {legacyModsCount > 0 && (
        <p className="rounded-xl border border-semantic-warning/30 bg-semantic-warning/5 p-3.5 text-sm text-text-secondary">
          {legacyModsCount} previously saved mod{legacyModsCount === 1 ? '' : 's'} lack download metadata and cannot be reselected automatically.
        </p>
      )}

      {/* Styled Modrinth Catalog Browser */}
      <ModrinthModPicker
        minecraftVersion={pack.minecraftVersion}
        loader={pack.loader}
        selectedMods={selectedMods}
        onAdd={mod => {
          const nextList = selectedMods.some(item => item.projectId === mod.projectId)
            ? selectedMods.map(item => (item.projectId === mod.projectId ? mod : item))
            : [...selectedMods, mod];
          setSelectedMods(nextList);
          void persistModsImmediate(nextList, `Downloaded ${mod.title}`);
        }}
        onAddMany={mods => {
          const byId = new Map(selectedMods.map(item => [item.projectId, item]));
          for (const mod of mods) {
            byId.set(mod.projectId, mod);
          }
          const nextList = Array.from(byId.values());
          setSelectedMods(nextList);
          void persistModsImmediate(
            nextList,
            `Downloaded ${mods.length} mod${mods.length === 1 ? '' : 's'}`,
          );
        }}
        onRemove={projectId => {
          const removed = selectedMods.find(m => m.projectId === projectId);
          const nextList = selectedMods.filter(mod => mod.projectId !== projectId);
          setSelectedMods(nextList);
          void persistModsImmediate(
            nextList,
            removed ? `Removed ${removed.title}` : 'Removed mod',
          );
        }}
        onRemoveMany={projectIds => {
          const idSet = new Set(projectIds);
          const nextList = selectedMods.filter(mod => !idSet.has(mod.projectId));
          const removedCount = selectedMods.length - nextList.length;
          if (removedCount === 0) return;
          setSelectedMods(nextList);
          void persistModsImmediate(
            nextList,
            `Removed ${removedCount} mod${removedCount === 1 ? '' : 's'}`,
          );
        }}
      />

      {error && (
        <p role="alert" className="text-sm text-semantic-error">
          {error}
        </p>
      )}

      <div className="glass rounded-2xl p-4 space-y-3">
        {saving && syncProgress && (
          <div className="space-y-1.5 rounded-xl border border-accent-primary/35 bg-accent-primary/[0.06] px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2 font-mono text-xs">
              <span className="truncate text-text-secondary">{syncProgress.message}</span>
              <span className="shrink-0 font-semibold text-text-primary tabular-nums">
                <RollingNumber value={syncProgress.percent} />%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-bg-tertiary/80">
              <div
                className="h-full rounded-full bg-accent-primary shadow-glow transition-[width] duration-200 ease-out"
                style={{ width: `${Math.min(100, Math.max(5, syncProgress.percent))}%` }}
              />
            </div>
          </div>
        )}
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-text-muted">
            Queued Modrinth mods are downloaded into{' '}
            <code className="font-mono text-xs text-text-secondary">{pack.path}\mods</code>.
          </p>
          <Button
            type="button"
            variant="primary"
            onClick={() => void saveMods()}
            disabled={saving}
            leftIcon={
              saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <PackagePlus className="h-4 w-4" />
              )
            }
          >
            {saving ? 'Downloading & saving mods…' : 'Save & Download Mod List'}
          </Button>
        </div>
      </div>

      <ConfigureModpackModal
        pack={configureOpen ? pack : null}
        onClose={() => setConfigureOpen(false)}
        onSaved={updated => setPack(updated)}
      />

      <ShareModpackModal pack={shareOpen ? pack : null} onClose={() => setShareOpen(false)} />

      <LinkLauncherModal
        pack={pack}
        isOpen={linkLauncherOpen}
        onClose={() => setLinkLauncherOpen(false)}
        onLinked={updated => setPack(updated)}
      />

      <Modal
        isOpen={applyModalOpen}
        onClose={() => setApplyModalOpen(false)}
        title={`Apply "${pack.name}" to Server`}
        size="md"
      >
        <div className="space-y-4">
          <p className="text-sm text-text-muted">
            Copies server-compatible mod JARs from <strong className="text-text-primary">{enabledCount}</strong> enabled mods into the selected server&apos;s <code className="font-mono text-xs">mods/</code> folder.{' '}
            <strong className="text-text-primary">Client-only mods are automatically skipped and removed from the server</strong> (while staying intact in your modpack and linked MultiMC / Prism instance).
          </p>
          {allServers.length === 0 ? (
            <p className="rounded-xl border border-border-primary bg-bg-tertiary/40 p-4 text-xs text-text-muted">
              No servers found yet. Create a server first, then apply this modpack to it.
            </p>
          ) : (
            <>
              <Select
                label="Target Server"
                value={targetServerId}
                onChange={e => setTargetServerId(e.target.value)}
                options={allServers.map(s => ({
                  value: s.id,
                  label: `${s.name} (${s.type.toUpperCase()} · MC ${s.version})`,
                }))}
              />
              <div className="rounded-xl border border-border-primary bg-bg-tertiary/35 p-3">
                <Switch
                  checked={cleanExistingServerMods}
                  onChange={e => setCleanExistingServerMods(e.target.checked)}
                  label="Clean stale mods on server"
                  description="Removes server JARs that are no longer part of this modpack. Client-only mods are always deleted."
                />
              </div>
            </>
          )}
          <Modal.Footer className="-mx-6 -mb-6 mt-2">
            <Button variant="secondary" onClick={() => setApplyModalOpen(false)} disabled={applyingToServer}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!targetServerId || applyingToServer || enabledCount === 0}
              loading={applyingToServer}
              onClick={() => void handleApplyToServer()}
            >
              Copy Server Mods
            </Button>
          </Modal.Footer>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => {
          void deleteModpack(pack.id)
            .then(() => {
              addToast({ type: 'success', title: 'Modpack deleted', message: pack.name });
              navigate('/modpacks');
            })
            .catch(e => addToast({ type: 'error', title: 'Delete failed', message: String(e) }));
        }}
        title="Delete Modpack"
        message={`Delete "${pack.name}" and all its local mod files? This cannot be undone.`}
        variant="danger"
        confirmText="Delete"
      />
    </div>
  );
}
