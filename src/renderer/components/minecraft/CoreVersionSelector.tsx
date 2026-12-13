import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import { Select } from '../ui/Input';
import { SERVER_TYPE_LABELS, type ServerType } from '../../lib/types';
import {
  FALLBACK_MINECRAFT_VERSIONS,
  fetchCoreVersions,
  fetchMinecraftVersions,
} from '../../lib/minecraftApi';

const SERVER_LOADERS: ServerType[] = [
  'vanilla',
  'fabric',
  'forge',
  'neoforge',
  'quilt',
  'paper',
  'spigot',
  'purpur',
  'custom',
];

interface CoreVersionSelectorProps {
  minecraftVersion: string;
  loader: ServerType;
  coreVersion: string;
  onMinecraftVersionChange: (version: string) => void;
  onLoaderChange: (loader: ServerType) => void;
  onCoreVersionChange: (version: string) => void;
  availableLoaders?: ServerType[];
}

export function CoreVersionSelector({
  minecraftVersion,
  loader,
  coreVersion,
  onMinecraftVersionChange,
  onLoaderChange,
  onCoreVersionChange,
  availableLoaders = SERVER_LOADERS,
}: CoreVersionSelectorProps) {
  const [minecraftVersions, setMinecraftVersions] = useState<string[]>(FALLBACK_MINECRAFT_VERSIONS);
  const [coreVersions, setCoreVersions] = useState<string[]>([]);
  const [loadingMinecraft, setLoadingMinecraft] = useState(true);
  const [loadingCore, setLoadingCore] = useState(false);
  const [minecraftError, setMinecraftError] = useState<string | null>(null);
  const [minecraftNotice, setMinecraftNotice] = useState<string | null>(null);
  const [coreError, setCoreError] = useState<string | null>(null);
  const latestProps = useRef({ coreVersion, onCoreVersionChange });
  latestProps.current = { coreVersion, onCoreVersionChange };

  useEffect(() => {
    let active = true;
    setLoadingMinecraft(true);
    fetchMinecraftVersions()
      .then(result => {
        if (active) {
          setMinecraftVersions(result.versions);
          setMinecraftError(null);
          setMinecraftNotice(result.warning ?? null);
        }
      })
      .catch(cause => {
        if (active) setMinecraftError(`Could not load Minecraft versions: ${String(cause)}`);
      })
      .finally(() => {
        if (active) setLoadingMinecraft(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingCore(true);
    setCoreVersions([]);
    fetchCoreVersions(minecraftVersion, loader)
      .then(versions => {
        if (!active) return;
        setCoreVersions(versions);
        setCoreError(versions.length === 0
          ? `No ${SERVER_TYPE_LABELS[loader]} versions are available for Minecraft ${minecraftVersion}.`
          : null);
        if (versions.length > 0 && !versions.includes(latestProps.current.coreVersion)) {
          latestProps.current.onCoreVersionChange(versions[0]);
        }
      })
      .catch(cause => {
        if (active) setCoreError(`Could not load compatible core versions: ${String(cause)}`);
      })
      .finally(() => {
        if (active) setLoadingCore(false);
      });

    return () => {
      active = false;
    };
  }, [minecraftVersion, loader]);

  const coreLabel = loader === 'vanilla'
    ? 'Vanilla server version'
    : loader === 'spigot'
      ? 'BuildTools Minecraft target'
      : 'Compatible core version';

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-3">
        <Select
          label="Minecraft version *"
          value={minecraftVersion}
          onChange={event => onMinecraftVersionChange(event.target.value)}
          disabled={minecraftVersions.length === 0}
          options={minecraftVersions.map(version => ({ value: version, label: version }))}
          helperText={loadingMinecraft ? 'Popular releases are ready; checking for updates…' : 'Only released Minecraft versions'}
        />
        <Select
          label="Server core *"
          value={loader}
          onChange={event => onLoaderChange(event.target.value as ServerType)}
          options={availableLoaders.map(type => ({
            value: type,
            label: SERVER_TYPE_LABELS[type],
          }))}
        />
        <Select
          label={coreLabel}
          value={coreVersion}
          onChange={event => onCoreVersionChange(event.target.value)}
          disabled={loadingCore || coreVersions.length === 0}
          options={coreVersions.map(version => ({
            value: version,
            label: loader === 'vanilla' ? `Official ${version}` : version,
          }))}
          helperText={loadingCore ? 'Loading compatible builds…' : undefined}
        />
      </div>
      {loadingCore && (
        <p className="flex items-center gap-2 text-sm text-text-muted">
          <Loader2 className="h-4 w-4 animate-spin" />
          Finding builds for Minecraft {minecraftVersion}
        </p>
      )}
      {minecraftError && (
        <p role="alert" className="flex items-center gap-2 text-sm text-semantic-error">
          <AlertCircle className="h-4 w-4 flex-shrink-0" />
          {minecraftError}
        </p>
      )}
      {minecraftNotice && (
        <p role="status" className="flex items-center gap-2 text-sm text-semantic-warning">
          <AlertCircle className="h-4 w-4 flex-shrink-0" />
          {minecraftNotice}
        </p>
      )}
      {coreError && (
        <p role="alert" className="flex items-center gap-2 text-sm text-semantic-error">
          <AlertCircle className="h-4 w-4 flex-shrink-0" />
          {coreError}
        </p>
      )}
    </div>
  );
}

export const MODDED_LOADERS: ServerType[] = ['fabric', 'forge', 'neoforge', 'quilt'];
