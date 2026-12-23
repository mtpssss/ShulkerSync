# Contributing to ShulkerSync

Thank you for your interest in contributing to **ShulkerSync**!

## Development Setup

### Prerequisites
- **Node.js 20+**
- **Rust (stable)** + MSVC build tools on Windows
- **Tauri 2.0 CLI** (included in devDependencies)

### Running Locally
```bash
npm ci
npx tsc --noEmit
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
```

For frontend-only UI iteration without launching the Tauri shell:
```bash
npx vite --port 1420
```

## Pull Request Guidelines
1. Keep changes focused and verify `npx tsc --noEmit`, `npm run build`, and `cargo test` pass cleanly.
2. Do not commit local build outputs (`dist/`, `src-tauri/target/`, `*.msi`, `*.exe`).
3. Follow the glassmorphic monochrome design system (`system` theme default, tabular numerals, smooth pointer-capture interactions).
4. Update both `README.md` and `README.ru.md` if adding user-facing features.
