import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckSquare,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  Loader2,
  PackagePlus,
  Search,
  Square,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { cn } from '../../lib/utils';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { Badge } from '../ui/Badge';
import { Modal } from '../ui/Portal';
import { InteractiveGlassCard } from '../ui/InteractiveGlassCard';
import { RollingNumber } from '../ui/RollingNumber';
import { SafeImage } from '../ui/SafeImage';
import {
  getLatestCompatibleMod,
  getModrinthProjectDetails,
  inferModSource,
  openExternalUrl,
  searchCurseForgeMods,
  searchModrinthMods,
} from '../../lib/minecraftApi';
import type {
  ModrinthModSelection,
  ModrinthProjectDetails,
  ModrinthProjectHit,
  ModSource,
} from '../../lib/minecraftApi';

type CatalogSourceFilter = 'both' | 'modrinth' | 'curseforge';

function ModSourceBadge({ source }: { source: ModSource }) {
  if (source === 'curseforge') {
    return (
      <span className="inline-flex shrink-0 items-center rounded-md border border-amber-500/35 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wide text-amber-400">
        CurseForge
      </span>
    );
  }
  if (source === 'vault') {
    return (
      <span className="inline-flex shrink-0 items-center rounded-md border border-sky-500/35 bg-sky-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wide text-sky-400">
        Vault
      </span>
    );
  }
  if (source === 'custom') {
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
}
import type { ServerType } from '../../lib/types';

interface ModrinthModPickerProps {
  minecraftVersion: string;
  loader: string;
  selectedMods: ModrinthModSelection[];
  onAdd: (mod: ModrinthModSelection) => void;
  onAddMany?: (mods: ModrinthModSelection[]) => void;
  onRemove: (projectId: string) => void;
  onRemoveMany?: (projectIds: string[]) => void;
}

const MODRINTH_CATEGORIES = [
  { value: 'all', label: 'All Categories' },
  { value: 'optimization', label: 'Optimization' },
  { value: 'technology', label: 'Technology' },
  { value: 'magic', label: 'Magic' },
  { value: 'worldgen', label: 'Worldgen' },
  { value: 'library', label: 'Library / API' },
  { value: 'utility', label: 'Utility' },
  { value: 'storage', label: 'Storage' },
  { value: 'adventure', label: 'Adventure' },
  { value: 'decoration', label: 'Decoration' },
];

const formatSize = (bytes: number) => {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export function ModrinthModPicker({
  minecraftVersion,
  loader,
  selectedMods,
  onAdd,
  onAddMany,
  onRemove,
  onRemoveMany,
}: ModrinthModPickerProps) {
  const [sourceFilter, setSourceFilter] = useState<CatalogSourceFilter>('both');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [side, setSide] = useState('all');
  const [sort, setSort] = useState('downloads');
  const [results, setResults] = useState<ModrinthProjectHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [addingProject, setAddingProject] = useState<string | null>(null);
  const [selectingAllCatalog, setSelectingAllCatalog] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sourceNotice, setSourceNotice] = useState<string | null>(null);
  const PAGE_SIZE = 30;

  // Mod Details Modal state
  const [detailTarget, setDetailTarget] = useState<ModrinthProjectHit | null>(null);
  const [details, setDetails] = useState<ModrinthProjectDetails | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [chosenVersionId, setChosenVersionId] = useState<string>('');
  const [activeScreenshotIdx, setActiveScreenshotIdx] = useState(0);

  const runSearch = useCallback(
    async (overrideQuery?: string, nextOffset = 0, append = false) => {
      if (!minecraftVersion || !loader) return;
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setOffset(0);
      }
      setError(null);
      setSourceNotice(null);
      try {
        const q = (overrideQuery ?? query).trim();
        const effectiveSort = q ? (sort === 'downloads' ? 'relevance' : sort) : sort;
        const hits: ModrinthProjectHit[] = [];
        const notes: string[] = [];

        if (sourceFilter === 'modrinth') {
          const mr = await searchModrinthMods(q, minecraftVersion, loader, {
            category,
            side,
            sort: effectiveSort,
            offset: nextOffset,
            limit: PAGE_SIZE,
          });
          hits.push(...mr.map(h => ({ ...h, source: 'modrinth' as ModSource })));
        } else if (sourceFilter === 'curseforge') {
          const cf = await searchCurseForgeMods(q, minecraftVersion, loader, {
            category,
            sort: effectiveSort,
            offset: nextOffset,
            limit: PAGE_SIZE,
          });
          hits.push(...cf.map(h => ({ ...h, source: 'curseforge' as ModSource })));
        } else {
          const [mrRes, cfRes] = await Promise.allSettled([
            searchModrinthMods(q, minecraftVersion, loader, {
              category,
              side,
              sort: effectiveSort,
              offset: nextOffset,
              limit: PAGE_SIZE,
            }),
            searchCurseForgeMods(q, minecraftVersion, loader, {
              category,
              sort: effectiveSort,
              offset: nextOffset,
              limit: PAGE_SIZE,
            }),
          ]);
          const mrHits =
            mrRes.status === 'fulfilled'
              ? mrRes.value.map(h => ({ ...h, source: 'modrinth' as ModSource }))
              : [];
          const cfHits =
            cfRes.status === 'fulfilled'
              ? cfRes.value.map(h => ({ ...h, source: 'curseforge' as ModSource }))
              : [];
          if (mrRes.status === 'rejected') {
            notes.push(`Modrinth unavailable: ${String(mrRes.reason)}`);
          }
          if (cfRes.status === 'rejected') {
            notes.push(`CurseForge unavailable: ${String(cfRes.reason)}`);
          }
          if (mrRes.status === 'rejected' && cfRes.status === 'rejected') {
            throw new Error(notes.join(' | '));
          }
          // Interleave / sort combined hits cleanly
          const combined = [...mrHits, ...cfHits];
          if (effectiveSort === 'downloads') {
            combined.sort((a, b) => b.downloads - a.downloads);
          } else {
            // Interleave so users see both Modrinth & CurseForge right away
            const maxLen = Math.max(mrHits.length, cfHits.length);
            combined.length = 0;
            for (let i = 0; i < maxLen; i++) {
              if (mrHits[i]) combined.push(mrHits[i]);
              if (cfHits[i]) combined.push(cfHits[i]);
            }
          }
          hits.push(...combined);
          if (notes.length > 0) setSourceNotice(notes.join(' · '));
        }

        if (append) {
          setResults(prev => {
            const seen = new Set(prev.map(p => p.projectId));
            return [...prev, ...hits.filter(h => !seen.has(h.projectId))];
          });
        } else {
          setResults(hits);
        }
        setOffset(nextOffset + PAGE_SIZE);
        setHasMore(hits.length >= 10);
      } catch (cause) {
        setError(`Catalog error: ${String(cause)}`);
        if (!append) setResults([]);
      } finally {
        if (append) {
          setLoadingMore(false);
        } else {
          setLoading(false);
        }
      }
    },
    [category, loader, minecraftVersion, query, side, sort, sourceFilter],
  );

  // Auto-browse catalog when source, version, loader, category, side, or sort changes
  useEffect(() => {
    void runSearch(undefined, 0, false);
  }, [sourceFilter, minecraftVersion, loader, category, side, sort]);

  const allCatalogSelected =
    results.length > 0 &&
    results.every(r => selectedMods.some(m => m.projectId === r.projectId));

  const handleToggleSelectAllCatalog = async () => {
    if (allCatalogSelected) {
      const ids = results.map(r => r.projectId);
      if (onRemoveMany) {
        onRemoveMany(ids);
      } else {
        for (const id of ids) onRemove(id);
      }
      return;
    }

    const unselected = results.filter(
      project => !selectedMods.some(m => m.projectId === project.projectId),
    );
    if (unselected.length === 0) return;
    setSelectingAllCatalog(true);
    setError(null);
    try {
      const resolved: ModrinthModSelection[] = [];
      for (const project of unselected) {
        try {
          const mod = await getLatestCompatibleMod(project, minecraftVersion, loader);
          resolved.push(mod);
        } catch {
          // Skip incompatible individual mod
        }
      }
      if (resolved.length > 0) {
        if (onAddMany) {
          onAddMany(resolved);
        } else {
          for (const mod of resolved) onAdd(mod);
        }
      }
    } finally {
      setSelectingAllCatalog(false);
    }
  };

  const toggleProjectSelection = async (project: ModrinthProjectHit) => {
    const exists = selectedMods.some(mod => mod.projectId === project.projectId);
    if (exists) {
      onRemove(project.projectId);
      return;
    }
    setAddingProject(project.projectId);
    setError(null);
    try {
      onAdd(await getLatestCompatibleMod(project, minecraftVersion, loader));
    } catch (cause) {
      setError(`Could not select ${project.title}: ${String(cause)}`);
    } finally {
      setAddingProject(null);
    }
  };

  const openModDetails = async (project: ModrinthProjectHit) => {
    setDetailTarget(project);
    setDetails(null);
    setDetailError(null);
    setActiveScreenshotIdx(0);
    setLoadingDetails(true);
    try {
      const loaded = await getModrinthProjectDetails(
        project.projectId,
        minecraftVersion,
        loader,
      );
      setDetails(loaded);
      const preferred =
        loaded.versions.find(v => v.versionType === 'release') ?? loaded.versions[0];
      setChosenVersionId(preferred?.id ?? '');
    } catch (cause) {
      setDetailError(String(cause));
    } finally {
      setLoadingDetails(false);
    }
  };

  const installFromDetails = () => {
    if (!details) return;
    const version =
      details.versions.find(v => v.id === chosenVersionId) ?? details.versions[0];
    if (!version) return;
    const file =
      version.files.find(f => f.primary) ??
      version.files.find(f => f.fileName.toLowerCase().endsWith('.jar'));
    if (!file) return;

    onAdd({
      projectId: details.projectId,
      title: details.title,
      versionId: version.id,
      versionNumber: version.versionNumber,
      fileName: file.fileName,
      url: file.url,
      size: file.size,
      clientSide: (details.clientSide as ModrinthModSelection['clientSide']) || 'optional',
      serverSide: (details.serverSide as ModrinthModSelection['serverSide']) || 'optional',
      loader: loader as ServerType,
      source: inferModSource({ source: details.source, projectId: details.projectId, url: file.url }),
    });
  };

  const installAllDependencies = () => {
    if (!details) return;
    for (const dep of details.dependencies) {
      if (dep.file && !selectedMods.some(m => m.projectId === dep.file!.projectId)) {
        onAdd(dep.file);
      }
    }
  };

  return (
    <div className="space-y-4">
      {/* Dual-Source Catalog Browser Header & Source Switcher */}
      <div className="glass rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-text-primary flex items-center gap-2">
              <Layers className="h-4 w-4" />
              Mod Catalog Browser (Modrinth &amp; CurseForge)
            </h3>
            <p className="mt-0.5 text-xs text-text-muted">
              Showing compatible {loader} mods for Minecraft {minecraftVersion}. Choose a source below, click a card for screenshots &amp; dependencies, or use Select to queue.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {/* Segmented Source Selector */}
            <div
              role="tablist"
              aria-label="Mod catalog source"
              className="inline-flex items-center rounded-xl border border-border-primary bg-bg-tertiary/60 p-0.5"
            >
              {(
                [
                  { id: 'both', label: 'Both' },
                  { id: 'modrinth', label: 'Modrinth' },
                  { id: 'curseforge', label: 'CurseForge' },
                ] as const
              ).map(opt => {
                const active = sourceFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSourceFilter(opt.id)}
                    className={cn(
                      'relative rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap',
                      active ? 'text-text-inverse font-semibold' : 'text-text-muted hover:text-text-primary',
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="mod-source-pill"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-lg bg-accent-primary shadow-[var(--shadow-accent-glow)]"
                      />
                    )}
                    <span className="relative z-10">{opt.label}</span>
                  </button>
                );
              })}
            </div>

            {results.length > 0 && (
              <Button
                type="button"
                variant={allCatalogSelected ? 'primary' : 'secondary'}
                size="sm"
                disabled={selectingAllCatalog}
                leftIcon={
                  selectingAllCatalog ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : allCatalogSelected ? (
                    <CheckSquare className="h-3.5 w-3.5" />
                  ) : (
                    <Square className="h-3.5 w-3.5" />
                  )
                }
                onClick={() => void handleToggleSelectAllCatalog()}
              >
                {selectingAllCatalog
                  ? 'Adding all…'
                  : allCatalogSelected
                    ? 'Deselect All'
                    : `Select All (${results.length})`}
              </Button>
            )}
            <Badge variant="primary" size="sm" className="font-mono">
              <RollingNumber value={selectedMods.length} suffix=" queued" />
            </Badge>
          </div>
        </div>

        {/* Search & Filter Row */}
        <div className="flex flex-wrap items-center gap-2.5">
          <Input
            aria-label="Search mods"
            placeholder={
              sourceFilter === 'curseforge'
                ? 'Search CurseForge catalog (leave empty for top mods)…'
                : sourceFilter === 'modrinth'
                  ? 'Search Modrinth catalog (leave empty for top mods)…'
                  : 'Search Modrinth & CurseForge (leave empty for top mods)…'
            }
            value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void runSearch();
              }
            }}
            leftIcon={<Search className="h-4 w-4" />}
            clearable
            className="min-w-[220px] flex-1"
          />
          <Select
            value={category}
            onChange={e => setCategory(e.target.value)}
            fullWidth={false}
            className="w-40"
            options={MODRINTH_CATEGORIES}
          />
          <Select
            value={side}
            onChange={e => setSide(e.target.value)}
            fullWidth={false}
            className="w-40"
            options={[
              { value: 'all', label: 'All Environments' },
              { value: 'required', label: 'Server Required' },
              { value: 'optional', label: 'Server Optional' },
              { value: 'both', label: 'Client + Server' },
            ]}
          />
          <Select
            value={sort}
            onChange={e => setSort(e.target.value)}
            fullWidth={false}
            className="w-40"
            options={[
              { value: 'downloads', label: 'Most Downloads' },
              { value: 'relevance', label: 'Relevance' },
              { value: 'updated', label: 'Recently Updated' },
              { value: 'newest', label: 'Newest' },
            ]}
          />
          <Button
            type="button"
            variant="primary"
            onClick={() => void runSearch()}
            disabled={loading}
            leftIcon={
              loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Search className="h-4 w-4" />
              )
            }
          >
            Search
          </Button>
        </div>

        {error && (
          <p role="alert" className="text-xs text-semantic-error">
            {error}
          </p>
        )}
        {sourceNotice && !error && (
          <p className="rounded-lg border border-semantic-warning/30 bg-semantic-warning/10 px-3 py-1.5 font-mono text-[11px] text-semantic-warning">
            {sourceNotice}
          </p>
        )}

        {/* Catalog Grid (2 per row on desktop) */}
        <div className="max-h-[430px] overflow-y-auto pr-1 scrollbar-thin">
          {loading && results.length === 0 ? (
            <div className="flex items-center justify-center py-12 text-xs font-mono text-text-muted gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading {sourceFilter === 'both' ? 'Modrinth & CurseForge' : sourceFilter === 'curseforge' ? 'CurseForge' : 'Modrinth'} catalog…
            </div>
          ) : results.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border-primary py-10 text-center text-sm text-text-muted">
              No compatible mods matched your filters for {minecraftVersion} ({loader}).
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {results.map((project, idx) => {
                const isSelected = selectedMods.some(
                  mod => mod.projectId === project.projectId,
                );
                const isBusy = addingProject === project.projectId;
                return (
                  <motion.div
                    key={project.projectId}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: 0.16,
                      delay: Math.min(idx * 0.015, 0.15),
                      ease: [0.22, 1, 0.36, 1],
                    }}
                  >
                    <InteractiveGlassCard
                      padding="sm"
                      selected={isSelected}
                      className="cursor-pointer h-full"
                      onClick={() => void openModDetails(project)}
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <SafeImage
                          src={project.iconUrl}
                          alt={project.title}
                          className="h-11 w-11 flex-shrink-0 rounded-xl border border-border-primary object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h4 className="truncate text-sm font-semibold text-text-primary">
                              {project.title}
                            </h4>
                            <ModSourceBadge
                              source={inferModSource({
                                source: project.source,
                                projectId: project.projectId,
                              })}
                            />
                            {isSelected && (
                              <Badge variant="primary" size="sm" className="text-[9px] px-1.5">
                                ADDED
                              </Badge>
                            )}
                          </div>
                          <p className="mt-1 line-clamp-2 text-xs text-text-muted leading-relaxed">
                            {project.description}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[10px] text-text-muted tabular-nums">
                            <span>by {project.author}</span>
                            <span>·</span>
                            <span>{project.downloads.toLocaleString()} DLs</span>
                            {project.categories.slice(0, 2).map(cat => (
                              <span
                                key={cat}
                                className="rounded bg-bg-tertiary/80 px-1.5 py-0.5 uppercase"
                              >
                                {cat}
                              </span>
                            ))}
                          </div>
                        </div>

                        {/* Dedicated Select Button — toggles selection ONLY */}
                        <Button
                          type="button"
                          size="sm"
                          variant={isSelected ? 'primary' : 'secondary'}
                          disabled={addingProject !== null && !isSelected}
                          onClick={e => {
                            e.stopPropagation();
                            void toggleProjectSelection(project);
                          }}
                          leftIcon={
                            isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : isSelected ? (
                              <CheckSquare className="h-3.5 w-3.5" />
                            ) : (
                              <Square className="h-3.5 w-3.5" />
                            )
                          }
                          aria-label={isSelected ? `Deselect ${project.title}` : `Select ${project.title}`}
                        >
                          {isSelected ? 'Selected' : 'Select'}
                        </Button>
                      </div>
                    </InteractiveGlassCard>
                  </motion.div>
                );
              })}
            </div>
          )}

          {results.length > 0 && hasMore && (
            <div className="flex justify-center pt-3">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={loadingMore || loading}
                onClick={() => void runSearch(undefined, offset, true)}
                leftIcon={
                  loadingMore ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <PackagePlus className="h-3.5 w-3.5" />
                  )
                }
              >
                {loadingMore
                  ? 'Loading more mods…'
                  : `Load More Mods (${results.length} loaded)`}
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Mod Details Modal (Screenshots, Description, Version Selector, Dependencies, Install) */}
      <Modal
        isOpen={Boolean(detailTarget)}
        onClose={() => setDetailTarget(null)}
        title={detailTarget?.title || 'Mod Details'}
        size="xl"
      >
        {loadingDetails ? (
          <div className="flex items-center justify-center py-16 gap-2 font-mono text-xs text-text-muted">
            <Loader2 className="h-5 w-5 animate-spin" />
            Fetching screenshots, versions &amp; dependencies from{' '}
            {detailTarget?.projectId.startsWith('cf:') ? 'CurseForge' : 'Modrinth'}…
          </div>
        ) : detailError ? (
          <p className="rounded-xl border border-semantic-error/30 bg-semantic-error/10 p-4 text-sm text-semantic-error">
            {detailError}
          </p>
        ) : details ? (
          <div className="max-h-[70vh] overflow-y-auto pr-1 space-y-5 scrollbar-thin">
            {/* Header Summary */}
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <SafeImage
                  src={details.iconUrl}
                  alt={details.title}
                  className="h-14 w-14 rounded-xl border border-border-secondary"
                />
                <div className="min-w-0">
                  <p className="text-sm text-text-secondary leading-relaxed">
                    {details.description}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[11px] text-text-muted">
                    <ModSourceBadge
                      source={inferModSource({
                        source: details.source,
                        projectId: details.projectId,
                      })}
                    />
                    <Badge variant="neutral" size="sm">
                      {details.downloads.toLocaleString()} downloads
                    </Badge>
                    <Badge variant="neutral" size="sm" className="uppercase">
                      {loader} · {minecraftVersion}
                    </Badge>
                    {details.categories.slice(0, 4).map(c => (
                      <Badge key={c} variant="neutral" size="sm" className="capitalize">
                        {c}
                      </Badge>
                    ))}
                  </div>
                </div>
              </div>

              <Button
                variant="ghost"
                size="sm"
                rightIcon={<ExternalLink className="h-3.5 w-3.5" />}
                onClick={() => {
                  const isCf = details.source === 'curseforge' || details.projectId.startsWith('cf:');
                  const url =
                    details.websiteUrl ||
                    (isCf
                      ? `https://www.curseforge.com/minecraft/mc-mods/${details.slug}`
                      : `https://modrinth.com/mod/${details.slug || details.projectId}`);
                  void openExternalUrl(url);
                }}
              >
                {details.source === 'curseforge' || details.projectId.startsWith('cf:')
                  ? 'CurseForge'
                  : 'Modrinth'}
              </Button>
            </div>

            {/* Screenshots Gallery */}
            {details.gallery.length > 0 && (
              <div className="space-y-2.5">
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-text-muted">
                  <ImageIcon className="h-3.5 w-3.5" /> Screenshots ({details.gallery.length})
                </span>
                <div className="overflow-hidden rounded-xl border border-border-primary bg-bg-primary/60">
                  <SafeImage
                    src={details.gallery[activeScreenshotIdx]?.url}
                    alt={details.gallery[activeScreenshotIdx]?.title || details.title}
                    className="h-56 w-full object-contain bg-black/30"
                  />
                  {details.gallery[activeScreenshotIdx]?.title && (
                    <p className="border-t border-border-primary px-3 py-1.5 font-mono text-[11px] text-text-secondary">
                      {details.gallery[activeScreenshotIdx].title}
                    </p>
                  )}
                </div>
                {details.gallery.length > 1 && (
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {details.gallery.map((img, i) => (
                      <button
                        key={img.url}
                        type="button"
                        onClick={() => setActiveScreenshotIdx(i)}
                        className={cn(
                          'h-12 w-20 shrink-0 overflow-hidden rounded-lg border transition-all',
                          i === activeScreenshotIdx
                            ? 'border-accent-primary ring-2 ring-accent-primary/30'
                            : 'border-border-primary opacity-65 hover:opacity-100',
                        )}
                      >
                        <SafeImage
                          src={img.url}
                          alt={img.title || `Screenshot ${i + 1}`}
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Version Selector & Install */}
            <div className="rounded-xl border border-border-primary bg-bg-tertiary/40 p-4 space-y-3">
              <div className="flex flex-wrap items-end gap-3">
                <Select
                  label="Select Compatible Version"
                  value={chosenVersionId}
                  onChange={e => setChosenVersionId(e.target.value)}
                  className="flex-1 min-w-[220px]"
                  options={details.versions.map(v => {
                    const primary = v.files.find(f => f.primary) ?? v.files[0];
                    return {
                      value: v.id,
                      label: `${v.versionNumber} (${v.versionType})${primary ? ` · ${formatSize(primary.size)}` : ''}`,
                    };
                  })}
                />
                <Button
                  variant="primary"
                  disabled={!chosenVersionId}
                  leftIcon={
                    selectedMods.some(m => m.projectId === details.projectId) ? (
                      <Check className="h-4 w-4" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )
                  }
                  onClick={() => {
                    installFromDetails();
                    setDetailTarget(null);
                  }}
                >
                  {selectedMods.some(m => m.projectId === details.projectId)
                    ? 'Update Selected Version'
                    : 'Add to Modpack'}
                </Button>
              </div>
            </div>

            {/* Dependencies Section */}
            {details.dependencies.length > 0 && (
              <div className="rounded-xl border border-border-primary bg-bg-tertiary/35 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs uppercase tracking-wider text-text-secondary">
                    Dependencies ({details.dependencies.length})
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<PackagePlus className="h-3.5 w-3.5" />}
                    onClick={installAllDependencies}
                  >
                    Install All Dependencies
                  </Button>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {details.dependencies.map(dep => {
                    const already = selectedMods.some(m => m.projectId === dep.projectId);
                    return (
                      <div
                        key={dep.projectId}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border-primary bg-bg-secondary/60 px-3 py-2"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <SafeImage
                            src={dep.iconUrl}
                            alt={dep.title}
                            className="h-7 w-7 rounded-md border border-border-primary"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-text-primary">
                              {dep.title}
                            </p>
                            <span className="font-mono text-[10px] uppercase text-text-muted">
                              {dep.dependencyType}
                            </span>
                          </div>
                        </div>
                        <Button
                          variant={already ? 'ghost' : 'secondary'}
                          size="sm"
                          disabled={already || !dep.file}
                          onClick={() => {
                            if (dep.file) onAdd(dep.file);
                          }}
                        >
                          {already ? 'Added' : dep.file ? 'Add' : 'N/A'}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Description Body Preview */}
            {details.body && (
              <div className="rounded-xl border border-border-primary bg-bg-primary/50 p-4">
                <span className="mb-2 block font-mono text-[10px] uppercase tracking-widest text-text-muted">
                  Overview
                </span>
                <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-text-secondary max-h-48 overflow-y-auto">
                  {details.body.slice(0, 1800)}
                  {details.body.length > 1800 ? '…' : ''}
                </pre>
              </div>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
