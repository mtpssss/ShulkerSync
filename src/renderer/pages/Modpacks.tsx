import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, FolderOpen, Layers, Loader2, PackagePlus } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { CoreVersionSelector, MODDED_LOADERS } from '../components/minecraft/CoreVersionSelector';
import { ModrinthModPicker } from '../components/minecraft/ModrinthModPicker';
import { useToast } from '../components/ui/Toast';
import {
  createModpackFolder,
  listModpackFolders,
  updateModpackFolder,
} from '../lib/minecraftApi';
import type { ModrinthModSelection, ModpackFolderRecord, ModrinthSide } from '../lib/minecraftApi';
import type { ServerType } from '../lib/types';

export function ModpacksPage() {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [minecraftVersion, setMinecraftVersion] = useState('1.21.1');
  const [loader, setLoader] = useState<ServerType>('fabric');
  const [loaderVersion, setLoaderVersion] = useState('');
  const [iconBytes, setIconBytes] = useState<number[]>();
  const [iconPreview, setIconPreview] = useState<string>();
  const [packs, setPacks] = useState<ModpackFolderRecord[]>([]);
  const [loadingPacks, setLoadingPacks] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { addToast } = useToast();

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
        canvas.toBlob(blob => blob
          ? resolve(blob)
          : reject(new Error('Could not encode the icon as PNG.')), 'image/png');
      });
      setIconBytes(Array.from(new Uint8Array(await png.arrayBuffer())));
      setIconPreview(canvas.toDataURL('image/png'));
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
        message: 'Open it to search for and add compatible mods.',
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

  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 space-y-6">
      <header className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="mb-2 flex items-center gap-2 text-accent-primary">
            <Layers className="h-5 w-5" />
            <span className="text-sm font-medium">Modrinth collection builder</span>
          </div>
          <h1 className="text-2xl font-bold text-text-primary sm:text-3xl">Modpacks</h1>
          <p className="mt-1 max-w-2xl text-sm text-text-muted">
            Create an isolated mod collection, then open it to find and manage mods.
          </p>
        </div>
      </header>

      <section className="min-w-0 space-y-5 rounded-2xl border border-border-primary bg-bg-secondary/60 p-4 sm:p-6">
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

        <div className="flex min-w-0 flex-wrap items-center gap-4 rounded-xl border border-border-primary bg-bg-tertiary/40 p-4">
          <div className="flex h-16 w-16 flex-shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border-primary bg-bg-secondary">
            {iconPreview
              ? <img src={iconPreview} alt="Modpack icon preview" className="h-full w-full object-cover" />
              : <Layers className="h-7 w-7 text-text-muted" />}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-text-primary">Modpack icon</p>
            <p className="mt-1 text-xs text-text-muted">Optional image, resized to 64 × 64 PNG.</p>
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
          <p className="text-xs text-text-muted">
            Destination: Documents\ShulkerSync Modpacks\<em>name</em>
          </p>
          <Button
            type="button"
            variant="primary"
            onClick={() => void createModpack()}
            disabled={creating || !loaderVersion}
            leftIcon={creating
              ? <Loader2 className="h-4 w-4 animate-spin" />
              : <PackagePlus className="h-4 w-4" />}
          >
            {creating ? 'Creating…' : 'Create modpack'}
          </Button>
        </div>
      </section>

      <section className="min-w-0 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-text-primary">Saved modpacks</h2>
          {loadingPacks && <Loader2 className="h-4 w-4 animate-spin text-text-muted" />}
        </div>
        {packs.length === 0 && !loadingPacks ? (
          <div className="rounded-2xl border border-dashed border-border-primary p-8 text-center">
            <FolderOpen className="mx-auto h-10 w-10 text-text-muted" />
            <p className="mt-3 font-medium text-text-primary">No modpacks yet</p>
            <p className="mt-1 text-sm text-text-muted">Your collections will appear here after you create one.</p>
          </div>
        ) : (
          <div className="grid gap-3 xl:grid-cols-2">
            {packs.map(pack => (
              <button
                key={pack.id}
                type="button"
                onClick={() => navigate(`/modpacks/${encodeURIComponent(pack.id)}`)}
                className="min-w-0 rounded-xl border border-border-primary bg-bg-secondary/50 p-4 text-left transition-colors hover:border-accent-primary/50"
              >
                <div className="flex min-w-0 items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    {pack.icon
                      ? <img src={pack.icon} alt="" className="h-10 w-10 flex-shrink-0 rounded-lg object-cover" />
                      : <FolderOpen className="h-5 w-5 flex-shrink-0 text-accent-primary" />}
                    <div className="min-w-0">
                      <h3 className="truncate font-semibold text-text-primary">{pack.name}</h3>
                      <p className="mt-1 text-sm text-text-muted">
                        Minecraft {pack.minecraftVersion} · {pack.loader} {pack.loaderVersion}
                      </p>
                      <p className="mt-1 text-sm text-text-muted">{pack.mods.length} mods</p>
                    </div>
                  </div>
                  <PackagePlus className="h-5 w-5 flex-shrink-0 text-accent-primary" />
                </div>
                <p className="mt-3 truncate rounded-lg bg-bg-tertiary/60 p-2 font-mono text-xs text-text-muted" title={pack.path}>
                  {pack.path}
                </p>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export function ModpackDetailPage() {
  const navigate = useNavigate();
  const { modpackId } = useParams<{ modpackId: string }>();
  const [pack, setPack] = useState<ModpackFolderRecord>();
  const [selectedMods, setSelectedMods] = useState<ModrinthModSelection[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [legacyModsCount, setLegacyModsCount] = useState(0);
  const { addToast } = useToast();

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
  }, [modpackId]);

  const saveMods = async () => {
    if (!pack) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await updateModpackFolder(pack.id, selectedMods);
      setPack(updated);
      setSelectedMods(updated.mods.map(mod => ({
        ...mod,
        url: mod.url ?? '',
        clientSide: mod.clientSide ?? 'optional',
        serverSide: mod.serverSide ?? 'optional',
        loader: (mod.loader || updated.loader) as ServerType,
      })));
      setLegacyModsCount(0);
      addToast({
        type: 'success',
        title: 'Modpack saved',
        message: `${updated.mods.length} mod${updated.mods.length === 1 ? '' : 's'} stored in the mods folder.`,
      });
    } catch (cause) {
      const message = String(cause);
      setError(`Could not save modpack mods: ${message}`);
      addToast({ type: 'error', title: 'Modpack save failed', message });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-accent-primary" /></div>;
  }
  if (!pack) {
    return (
      <div className="mx-auto w-full max-w-6xl space-y-4">
        <Button type="button" variant="ghost" leftIcon={<ArrowLeft className="h-4 w-4" />} onClick={() => navigate('/modpacks')}>
          Back to Modpacks
        </Button>
        <p role="alert" className="text-sm text-semantic-error">{error || 'Modpack not found.'}</p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 space-y-6">
      <header className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          {pack.icon && <img src={pack.icon} alt="" className="h-12 w-12 flex-shrink-0 rounded-xl object-cover" />}
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-bold text-text-primary sm:text-3xl">{pack.name}</h1>
            <p className="mt-1 text-sm text-text-muted">
              Minecraft {pack.minecraftVersion} · {pack.loader} {pack.loaderVersion}
            </p>
          </div>
        </div>
        <Button type="button" variant="secondary" leftIcon={<ArrowLeft className="h-4 w-4" />} onClick={() => navigate('/modpacks')}>
          All modpacks
        </Button>
      </header>

      <p className="truncate rounded-lg border border-border-primary bg-bg-tertiary/50 p-3 font-mono text-xs text-text-muted" title={pack.path}>
        {pack.path}
      </p>
      {legacyModsCount > 0 && (
        <p className="rounded-lg border border-semantic-warning/30 bg-semantic-warning/5 p-3 text-sm text-text-secondary">
          {legacyModsCount} previously saved mod{legacyModsCount === 1 ? '' : 's'} lack download metadata and cannot be reselected automatically.
          Add them again from Modrinth before saving if you want to keep them in the pack.
        </p>
      )}
      <ModrinthModPicker
        minecraftVersion={pack.minecraftVersion}
        loader={pack.loader}
        selectedMods={selectedMods}
        onAdd={mod => setSelectedMods(previous => previous.some(item => item.projectId === mod.projectId)
          ? previous
          : [...previous, mod])}
        onRemove={projectId => setSelectedMods(previous => previous.filter(mod => mod.projectId !== projectId))}
      />
      {error && <p role="alert" className="text-sm text-semantic-error">{error}</p>}
      <div className="flex flex-col-reverse gap-3 border-t border-border-primary pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-text-muted">Changes are downloaded into this modpack's isolated <code>mods</code> folder.</p>
        <Button
          type="button"
          variant="primary"
          onClick={() => void saveMods()}
          disabled={saving}
          leftIcon={saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackagePlus className="h-4 w-4" />}
        >
          {saving ? 'Saving mods…' : 'Save mod list'}
        </Button>
      </div>
    </div>
  );
}
