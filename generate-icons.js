#!/usr/bin/env node
// Run with: node generate-icons.js
// Generates all Tauri desktop icons, multi-size Windows .ico, and UI logo from ShulkerSyncIcon.png.

import sharp from 'sharp';
import fs from 'fs';
import path from 'path';

const sourceIconPath = path.resolve('ShulkerSyncIcon.png');
const iconsDir = path.join('src-tauri', 'icons');
const uiAssetPath = path.join('src', 'renderer', 'assets', 'shulkersync-icon.png');
const publicFaviconPath = path.join('public', 'favicon.png');

const pngTargets = [
  { path: path.join(iconsDir, '32x32.png'), size: 32 },
  { path: path.join(iconsDir, '128x128.png'), size: 128 },
  { path: path.join(iconsDir, '128x128@2x.png'), size: 256 },
  { path: path.join(iconsDir, '256x256.png'), size: 256 },
  { path: path.join(iconsDir, '512x512.png'), size: 512 },
  { path: uiAssetPath, size: 128 },
  { path: publicFaviconPath, size: 64 },
];

function buildMultiSizeIco(entries) {
  // ICO header (6 bytes) + 16 bytes per directory entry
  const count = entries.length;
  const headerSize = 6 + count * 16;
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // Reserved
  header.writeUInt16LE(1, 2); // Type = 1 (ICO)
  header.writeUInt16LE(count, 4);

  let offset = headerSize;
  const buffers = [header];

  for (let i = 0; i < count; i++) {
    const { size, buffer } = entries[i];
    const entryOffset = 6 + i * 16;
    header.writeUInt8(size >= 256 ? 0 : size, entryOffset); // Width (0 = 256)
    header.writeUInt8(size >= 256 ? 0 : size, entryOffset + 1); // Height (0 = 256)
    header.writeUInt8(0, entryOffset + 2); // Palette colors
    header.writeUInt8(0, entryOffset + 3); // Reserved
    header.writeUInt16LE(1, entryOffset + 4); // Color planes
    header.writeUInt16LE(32, entryOffset + 6); // Bits per pixel
    header.writeUInt32LE(buffer.length, entryOffset + 8); // Image size
    header.writeUInt32LE(offset, entryOffset + 12); // Image offset
    offset += buffer.length;
    buffers.push(buffer);
  }

  return Buffer.concat(buffers);
}

async function generate() {
  if (!fs.existsSync(sourceIconPath)) {
    throw new Error(`Source icon not found: ${sourceIconPath}`);
  }

  for (const dir of [iconsDir, path.dirname(uiAssetPath), path.dirname(publicFaviconPath)]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // Trim empty transparent padding so the artwork fills the full icon canvas
  const trimmedBuffer = await sharp(sourceIconPath).trim().png().toBuffer();

  for (const target of pngTargets) {
    await sharp(trimmedBuffer)
      .resize(target.size, target.size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toFile(target.path);
    console.log(`Generated ${target.path} (${target.size}x${target.size})`);
  }

  // Build crisp multi-resolution Windows .ico (16, 24, 32, 48, 64, 128, 256)
  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  const icoEntries = [];
  for (const size of icoSizes) {
    const buffer = await sharp(trimmedBuffer)
      .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
    icoEntries.push({ size, buffer });
  }
  await fs.promises.writeFile(
    path.join(iconsDir, 'icon.ico'),
    buildMultiSizeIco(icoEntries),
  );
  console.log(`Generated ${path.join(iconsDir, 'icon.ico')} (${icoSizes.join(', ')}px)`);

  // macOS fallback
  fs.copyFileSync(
    path.join(iconsDir, '512x512.png'),
    path.join(iconsDir, 'icon.icns'),
  );
  console.log(`Generated ${path.join(iconsDir, 'icon.icns')}`);
  console.log('\nAll ShulkerSync icons generated successfully!');
}

generate().catch(err => {
  console.error(err);
  process.exit(1);
});
