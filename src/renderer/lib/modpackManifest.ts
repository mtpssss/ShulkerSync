import { z } from 'zod';
import { isTauri } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import {
  fetchCurseForgeModFiles,
  fetchModrinthProjectVersions,
  inferModSource,
  saveModpackManifestFile,
  type ModpackFolderRecord,
  type ModrinthModSelection,
  type ModrinthSide,
  type ModSource,
} from './minecraftApi';
import type { ServerType } from './types';

export interface ModpackManifestModEntry {
  projectId: string;
  title: string;
  versionId: string;
  versionNumber: string;
  fileName: string;
  url: string;
  size: number;
  clientSide: ModrinthSide;
  serverSide: ModrinthSide;
  loader: ServerType;
  source?: ModSource;
}

export interface ShulkerModpackManifest {
  format: 'shulkersync-modpack';
  schemaVersion: 1;
  exportedAt: string;
  name: string;
  description?: string;
  minecraftVersion: string;
  loader: ServerType;
  loaderVersion: string;
  iconDataUrl?: string;
  mods: ModpackManifestModEntry[];
}

const ManifestModSchema = z
  .object({
    projectId: z.string().default(''),
    title: z.string().default('Unknown Mod'),
    versionId: z.string().default(''),
    versionNumber: z.string().default(''),
    fileName: z.string().default(''),
    url: z.string().optional().nullable(),
    downloadUrl: z.string().optional().nullable(),
    size: z.number().default(0),
    clientSide: z.enum(['required', 'optional', 'unsupported']).catch('optional'),
    serverSide: z.enum(['required', 'optional', 'unsupported']).catch('optional'),
    loader: z.string().optional().nullable(),
    source: z.string().optional().nullable(),
  })
  .passthrough();

const ManifestSchema = z
  .object({
    format: z.string().optional(),
    schemaVersion: z.number().optional().default(1),
    exportedAt: z.string().optional(),
    name: z.string().min(1, 'Manifest is missing a modpack name'),
    description: z.string().optional().nullable(),
    minecraftVersion: z.string().min(1, 'Manifest is missing a Minecraft version'),
    loader: z.string().min(1, 'Manifest is missing a mod loader'),
    loaderVersion: z.string().optional().default(''),
    iconDataUrl: z.string().optional().nullable(),
    icon: z.string().optional().nullable(),
    mods: z.array(ManifestModSchema).default([]),
  })
  .passthrough();

function sanitizeFileSlug(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'modpack';
}

export function buildModpackManifest(pack: ModpackFolderRecord): ShulkerModpackManifest {
  return {
    format: 'shulkersync-modpack',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    name: pack.name,
    description: pack.description ?? undefined,
    minecraftVersion: pack.minecraftVersion,
    loader: pack.loader as ServerType,
    loaderVersion: pack.loaderVersion,
    iconDataUrl: pack.icon && pack.icon.startsWith('data:image/') ? pack.icon : undefined,
    mods: pack.mods.map(mod => ({
      projectId: mod.projectId,
      title: mod.title,
      versionId: mod.versionId,
      versionNumber: mod.versionNumber,
      fileName: mod.fileName,
      url: mod.url ?? '',
      size: mod.size ?? 0,
      clientSide: (mod.clientSide ?? 'optional') as ModrinthSide,
      serverSide: (mod.serverSide ?? 'optional') as ModrinthSide,
      loader: (mod.loader || pack.loader) as ServerType,
      source: inferModSource(mod),
    })),
  };
}

export async function exportModpackManifestToPc(
  pack: ModpackFolderRecord,
): Promise<{ savedPath: string; modCount: number } | null> {
  const manifest = buildModpackManifest(pack);
  const json = JSON.stringify(manifest, null, 2);
  const suggestedName = `${sanitizeFileSlug(pack.name)}.shulkermodpack.json`;

  if (isTauri()) {
    const selectedPath = await save({
      title: 'Export Modpack Manifest (Download Links)',
      defaultPath: suggestedName,
      filters: [
        {
          name: 'ShulkerSync Modpack Manifest',
          extensions: ['shulkermodpack.json', 'json'],
        },
      ],
    });
    if (!selectedPath) return null;
    const savedPath = await saveModpackManifestFile(selectedPath, json);
    return { savedPath, modCount: manifest.mods.length };
  }

  // Browser fallback
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = suggestedName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
  return { savedPath: suggestedName, modCount: manifest.mods.length };
}

export function parseModpackManifestText(rawText: string): ShulkerModpackManifest {
  let json: unknown;
  try {
    json = JSON.parse(rawText);
  } catch {
    throw new Error('Selected file is not valid JSON.');
  }

  const parsed = ManifestSchema.parse(json);
  const loader = parsed.loader.toLowerCase() as ServerType;
  return {
    format: 'shulkersync-modpack',
    schemaVersion: 1,
    exportedAt: parsed.exportedAt || new Date().toISOString(),
    name: parsed.name.trim(),
    description: parsed.description?.trim() || undefined,
    minecraftVersion: parsed.minecraftVersion.trim(),
    loader,
    loaderVersion: parsed.loaderVersion.trim(),
    iconDataUrl: parsed.iconDataUrl ?? parsed.icon ?? undefined,
    mods: parsed.mods.map(mod => ({
      projectId: mod.projectId,
      title: mod.title || mod.fileName || 'Unknown Mod',
      versionId: mod.versionId,
      versionNumber: mod.versionNumber,
      fileName: mod.fileName,
      url: mod.url || mod.downloadUrl || '',
      size: mod.size || 0,
      clientSide: mod.clientSide,
      serverSide: mod.serverSide,
      loader: ((mod.loader || loader) as ServerType),
      source: inferModSource({ source: mod.source, projectId: mod.projectId, url: mod.url || mod.downloadUrl }),
    })),
  };
}

export function decodeDataUrlToBytes(dataUrl?: string | null): number[] | undefined {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return undefined;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return undefined;
  try {
    const binary = atob(dataUrl.slice(commaIdx + 1));
    const bytes = new Array<number>(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return undefined;
  }
}

/**
 * Ensures every mod entry in an imported manifest has a valid download URL.
 * If a mod already has a URL, keeps it; otherwise resolves the latest compatible
 * Modrinth file by projectId for the modpack's Minecraft version & loader.
 */
export async function resolveManifestModsForDownload(
  manifest: ShulkerModpackManifest,
): Promise<{ resolved: ModrinthModSelection[]; skipped: string[] }> {
  const resolved: ModrinthModSelection[] = [];
  const skipped: string[] = [];

  for (const mod of manifest.mods) {
    if (mod.url && mod.fileName) {
      resolved.push({
        projectId: mod.projectId || mod.fileName,
        title: mod.title,
        versionId: mod.versionId || 'manifest',
        versionNumber: mod.versionNumber || 'imported',
        fileName: mod.fileName,
        url: mod.url,
        size: mod.size || 0,
        clientSide: mod.clientSide,
        serverSide: mod.serverSide,
        loader: mod.loader || manifest.loader,
        source: inferModSource(mod),
      });
      continue;
    }

    if (mod.projectId) {
      try {
        const isCf = mod.source === 'curseforge' || mod.projectId.startsWith('cf:');
        const versions = isCf
          ? await fetchCurseForgeModFiles(mod.projectId, manifest.minecraftVersion, manifest.loader)
          : await fetchModrinthProjectVersions(
              mod.projectId,
              manifest.minecraftVersion,
              manifest.loader,
            );
        const match =
          (mod.versionId ? versions.find(v => v.id === mod.versionId) : undefined) ??
          versions.find(v => v.versionType === 'release') ??
          versions[0];
        const file =
          match?.files.find(f => f.primary) ??
          match?.files.find(f => f.fileName.toLowerCase().endsWith('.jar'));
        if (match && file) {
          resolved.push({
            projectId: mod.projectId,
            title: mod.title,
            versionId: match.id,
            versionNumber: match.versionNumber,
            fileName: file.fileName,
            url: file.url,
            size: file.size,
            clientSide: mod.clientSide,
            serverSide: mod.serverSide,
            loader: manifest.loader,
            source: isCf ? 'curseforge' : 'modrinth',
          });
          continue;
        }
      } catch {
        // Fall through to skipped
      }
    }

    skipped.push(mod.title || mod.fileName || mod.projectId || 'Unknown mod');
  }

  return { resolved, skipped };
}
