import { useEffect, useState } from 'react';
import { Check, Download, Loader2, Search } from 'lucide-react';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Badge } from '../ui/Badge';
import { getLatestCompatibleMod, searchModrinthMods } from '../../lib/minecraftApi';
import type { ModrinthModSelection, ModrinthProjectHit } from '../../lib/minecraftApi';

interface ModrinthModPickerProps {
  minecraftVersion: string;
  loader: string;
  selectedMods: ModrinthModSelection[];
  onAdd: (mod: ModrinthModSelection) => void;
  onRemove: (projectId: string) => void;
}

const formatSize = (bytes: number) => {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export function ModrinthModPicker({
  minecraftVersion,
  loader,
  selectedMods,
  onAdd,
  onRemove,
}: ModrinthModPickerProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ModrinthProjectHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [addingProject, setAddingProject] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setResults([]);
    setError(null);
  }, [minecraftVersion, loader]);

  const runSearch = async () => {
    if (!query.trim()) {
      setError('Enter a mod name to search Modrinth.');
      setResults([]);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      setResults(await searchModrinthMods(query.trim(), minecraftVersion, loader));
    } catch (cause) {
      setError(`Modrinth search failed: ${String(cause)}`);
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  const addProject = async (project: ModrinthProjectHit) => {
    setAddingProject(project.projectId);
    setError(null);
    try {
      onAdd(await getLatestCompatibleMod(project, minecraftVersion, loader));
    } catch (cause) {
      setError(`Could not add ${project.title}: ${String(cause)}`);
    } finally {
      setAddingProject(null);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(16rem,0.8fr)]">
      <section className="min-w-0 space-y-4">
        <div>
          <h3 className="font-semibold text-text-primary">Find server-compatible mods</h3>
          <p className="mt-1 text-sm text-text-muted">
            Modrinth results are limited to {minecraftVersion} / {loader}; client-only mods are excluded.
          </p>
        </div>
        <div className="flex min-w-0 gap-2">
          <Input
            aria-label="Search Modrinth mods"
            placeholder="Search Modrinth…"
            value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void runSearch();
              }
            }}
            className="min-w-0"
          />
          <Button
            type="button"
            variant="secondary"
            onClick={() => void runSearch()}
            disabled={loading}
            leftIcon={loading
              ? <Loader2 className="h-4 w-4 animate-spin" />
              : <Search className="h-4 w-4" />}
          >
            Search
          </Button>
        </div>
        {error && <p role="alert" className="text-sm text-semantic-error">{error}</p>}
        <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
          {results.map(project => {
            const alreadyAdded = selectedMods.some(mod => mod.projectId === project.projectId);
            return (
              <article
                key={project.projectId}
                className="flex min-w-0 items-start gap-3 rounded-xl border border-border-primary bg-bg-secondary/60 p-3"
              >
                {project.iconUrl ? (
                  <img src={project.iconUrl} alt="" className="h-10 w-10 flex-shrink-0 rounded-lg object-cover" />
                ) : (
                  <div className="h-10 w-10 flex-shrink-0 rounded-lg bg-bg-tertiary" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="truncate font-medium text-text-primary">{project.title}</h4>
                    <Badge variant="success">Server-compatible</Badge>
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm text-text-muted">{project.description}</p>
                  <p className="mt-1 text-xs text-text-muted">
                    by {project.author} · {project.downloads.toLocaleString()} downloads
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={alreadyAdded ? 'secondary' : 'primary'}
                  disabled={alreadyAdded || addingProject !== null}
                  onClick={() => void addProject(project)}
                  aria-label={alreadyAdded ? `${project.title} added` : `Add ${project.title}`}
                >
                  {alreadyAdded ? <Check className="h-4 w-4" /> : addingProject === project.projectId
                    ? <Loader2 className="h-4 w-4 animate-spin" />
                    : <Download className="h-4 w-4" />}
                </Button>
              </article>
            );
          })}
          {!loading && query && results.length === 0 && !error && (
            <p className="rounded-xl border border-dashed border-border-primary p-4 text-sm text-text-muted">
              No compatible server mods found for this version and loader.
            </p>
          )}
        </div>
      </section>

      <aside className="min-w-0 rounded-xl border border-border-primary bg-bg-secondary/60 p-4">
        <h3 className="font-semibold text-text-primary">Selected mods ({selectedMods.length})</h3>
        <div className="mt-3 max-h-80 space-y-2 overflow-y-auto">
          {selectedMods.map(mod => (
            <div key={mod.projectId} className="flex min-w-0 items-center gap-2 rounded-lg bg-bg-tertiary/70 p-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-text-primary">{mod.title}</p>
                <p className="truncate text-xs text-text-muted">
                  {mod.versionNumber} · {formatSize(mod.size)}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={`Remove ${mod.title}`}
                onClick={() => onRemove(mod.projectId)}
              >
                Remove
              </Button>
            </div>
          ))}
          {selectedMods.length === 0 && (
            <p className="text-sm text-text-muted">Choose compatible server mods to install in the mods folder.</p>
          )}
        </div>
      </aside>
    </div>
  );
}
