#!/usr/bin/env node
// Run with: node generate-icons.js
// Requires: npm install sharp

import sharp from 'sharp';
import fs from 'fs';
import path from 'path';

const svg = `
<svg width="512" height="512" viewBox="0 0 512 512" fill="none" xmlns="http://www.w3.org/2000/svg">
  <rect width="512" height="512" rx="96" fill="#0A0A0F"/>
  <path d="M160 160L256 100L352 160V352L256 412L160 352V160Z" fill="#22C55E"/>
  <path d="M160 160V352" stroke="#16A34A" stroke-width="8" stroke-linecap="round"/>
  <path d="M256 100V256" stroke="#16A34A" stroke-width="8" stroke-linecap="round"/>
  <path d="M352 160V352" stroke="#16A34A" stroke-width="8" stroke-linecap="round"/>
  <rect x="200" y="220" width="112" height="112" rx="16" fill="#0A0A0F"/>
  <path d="M228 276H284" stroke="#22C55E" stroke-width="6" stroke-linecap="round"/>
  <path d="M256 248V304" stroke="#22C55E" stroke-width="6" stroke-linecap="round"/>
</svg>
`;

const sizes = [
  { name: '32x32.png', size: 32 },
  { name: '128x128.png', size: 128 },
  { name: '128x128@2x.png', size: 256 },
  { name: '256x256.png', size: 256 },
  { name: '512x512.png', size: 512 },
];

const iconsDir = path.join('src-tauri', 'icons');

async function generate() {
  if (!fs.existsSync(iconsDir)) {
    fs.mkdirSync(iconsDir, { recursive: true });
  }

  const svgBuffer = Buffer.from(svg);

  for (const { name, size } of sizes) {
    const outputPath = path.join(iconsDir, name);
    await sharp(svgBuffer)
      .resize(size, size)
      .png()
      .toFile(outputPath);
    console.log(`Generated ${name} (${size}x${size})`);
  }

  // Wrap the PNG image in an ICO directory and entry header.
  const icoImage = await sharp(svgBuffer)
    .resize(256, 256)
    .png()
    .toBuffer();
  const icoHeader = Buffer.alloc(22);
  icoHeader.writeUInt16LE(1, 2);
  icoHeader.writeUInt16LE(1, 4);
  icoHeader.writeUInt16LE(1, 10);
  icoHeader.writeUInt16LE(32, 12);
  icoHeader.writeUInt32LE(icoImage.length, 14);
  icoHeader.writeUInt32LE(icoHeader.length, 18);
  await fs.promises.writeFile(
    path.join(iconsDir, 'icon.ico'),
    Buffer.concat([icoHeader, icoImage])
  );
  console.log('Generated icon.ico');

  // Generate .icns for macOS (placeholder)
  fs.copyFileSync(
    path.join(iconsDir, '512x512.png'),
    path.join(iconsDir, 'icon.icns')
  );
  console.log('Generated icon.icns (placeholder)');

  console.log('\nAll icons generated!');
  console.log('Note: For proper .icns on macOS, run: iconutil -c icns icon.iconset');
}

generate().catch(console.error);