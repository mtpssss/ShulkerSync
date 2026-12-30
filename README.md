<div align="center">

<img src="docs/assets/logo.png" alt="ShulkerSync Logo" width="128" height="128" />

# ShulkerSync

**🇬🇧 English** | [🇷🇺 Русский](README.ru.md)

**Zero-Backend Minecraft Server Manager & Dual-Source Mod Builder (Modrinth + CurseForge)**  
*GitHub Vault World Sync · Playit.gg & DuckDNS · Friend ACLs · Real ZIP Backups · Crash Doctor & Autopilot · Discord RPC*

[![Build & Release MSI](https://github.com/mtpssss/ShulkerSync/actions/workflows/build.yml/badge.svg)](https://github.com/mtpssss/ShulkerSync/actions/workflows/build.yml)
[![Latest Release](https://img.shields.io/github/v/release/mtpssss/ShulkerSync?label=release&style=flat&color=111114)](https://github.com/mtpssss/ShulkerSync/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/mtpssss/ShulkerSync/total?style=flat&color=18181b)](https://github.com/mtpssss/ShulkerSync/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-18181b?style=flat)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64%20(MSI)-18181b?style=flat)](https://github.com/mtpssss/ShulkerSync/releases/latest)
[![Tauri 2.0](https://img.shields.io/badge/Tauri-2.0-24C8DB?style=flat&logo=tauri&logoColor=white)](https://tauri.app/)
[![React 18](https://img.shields.io/badge/React-18-61DAFB?style=flat&logo=react&logoColor=black)](https://react.dev/)
[![Rust](https://img.shields.io/badge/Rust-2021-orange?style=flat&logo=rust&logoColor=white)](https://www.rust-lang.org/)

[Download Latest MSI](https://github.com/mtpssss/ShulkerSync/releases/latest) · [Report Bug](https://github.com/mtpssss/ShulkerSync/issues/new) · [Features](#-key-features) · [Screenshots](#-screenshots)

</div>

> [!WARNING]
> **First Early Release:** This is the very first public release of ShulkerSync — expect bugs and rough edges! Please back up important worlds and [open an issue](https://github.com/mtpssss/ShulkerSync/issues/new) if you run into any problems so we can fix them quickly.

---

## ✨ Overview

**ShulkerSync** is a tactile, glassmorphic desktop application for hosting, synchronizing, and sharing Minecraft servers with friends — with **zero external backend**. Worlds, server configs, player histories, and shared modpacks sync directly through your own private GitHub repositories, while built-in **Playit.gg** tunneling and **DuckDNS + Auto-UPnP** let friends join without Radmin, Hamachi, or manual router configuration. Supports both **English** and **Russian** UI languages (switchable in **Settings → General**).

---

## 📸 Screenshots

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/dashboard.png" alt="ShulkerSync Dashboard" />
      <p align="center"><sub><b>Workspace Dashboard</b> — Frosted glass cards, monochrome system theme &amp; live 3D ASCII backdrop</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/network-tunnel.png" alt="Public Domain & Tunnel Access" />
      <p align="center"><sub><b>Public Domain &amp; Tunnel Access</b> — Playit.gg (no open ports) &amp; DuckDNS + Auto-UPnP</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/settings.png" alt="ShulkerSync Settings" />
      <p align="center"><sub><b>System &amp; Preferences</b> — Language switcher (EN/RU), Discord Rich Presence (IPC) &amp; GitHub Auto-Updates</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/onboarding.png" alt="ShulkerSync Gateway" />
      <p align="center"><sub><b>Zero-Backend Gateway</b> — Sign in with GitHub Vault or run completely offline in Guest Mode</sub></p>
    </td>
  </tr>
</table>

---

## 🚀 Key Features

| Category | Highlights |
| :--- | :--- |
| **🌐 Public Domains Without Radmin** | Built-in **Playit.gg Tunnel** (`*.joinmc.link` / `*.tun.ply.gg` — works behind closed router ports & CGNAT) and **DuckDNS** (`*.duckdns.org`) with **Auto-UPnP** router port mapping and multi-server port conflict detection. |
| **☁️ Zero-Backend GitHub Vault Sync** | Sync worlds, `server.properties`, cover icons, player history, and installed mod lists via your own private GitHub repo. Automatic pre-start change detection and non-blocking post-stop push. |
| **👥 Mutual Friends & Granular ACLs** | Invitation-based friend system over GitHub with per-server permissions (`Start/Stop`, `Sync World`, `Edit Config/Mods`, `View Logs`) and one-click shared server materialization with live progress bars. |
| **📦 Modpack Studio & MultiMC Binding** | Dual-source **Modrinth + CurseForge** catalog, dependency resolution, version checks, **MultiMC / Prism Launcher / PolyMC / fork** two-way binding (auto-sync on changes), automatic **server-side removal of client-only mods** when applying or starting a server, **Share with Friends**, and `.shulkermodpack.json` Import & Export. |
| **☕ Smart Java & Server Cores** | Supports **Vanilla, Fabric, Forge, NeoForge, Quilt, Paper, Purpur, Spigot & Custom** with automatic **Java 8 / 11 / 17 / 21 / 25 LTS** detection and Adoptium download (including MC 26.x → Java 25). |
| **🎮 Live Discord Rich Presence (IPC)** | Persistent local Discord IPC worker displaying live server name, Minecraft version, online players, world time, and current ShulkerSync view. |
| **🔄 Automatic MSI Updates & EN/RU UI** | Built-in GitHub Releases updater checks for new `.msi` releases on startup and in **Settings → About**, plus instant **English / Русский** interface switching in **Settings → General**. |

---

## 📥 Installation

1. Open the [**Latest Release**](https://github.com/mtpssss/ShulkerSync/releases/latest) page.
2. Download the Windows installer (`ShulkerSync_*_x64_en-US.msi`).
3. Run the `.msi` installer and launch **ShulkerSync**.

Future updates are detected automatically inside the app with one-click MSI installation.

---

## 🛠️ Building from Source

### Prerequisites
- **Node.js 20+**
- **Rust (stable)** with `cargo`
- **WiX Toolset** (included automatically on GitHub Actions `windows-latest` runners)

### Local Commands
```powershell
# Install frontend dependencies
npm ci

# TypeScript check
npx tsc --noEmit

# Run Rust unit tests
cargo test --manifest-path src-tauri/Cargo.toml

# Build Windows MSI installer only
npm run tauri build -- --bundles msi
```

---

## ⚙️ Tech Stack

- **Desktop Runtime:** [Tauri 2.0](https://tauri.app/) (Rust, `tokio`, `git2`, `reqwest`, `sysinfo`)
- **Frontend:** [React 18](https://react.dev/), TypeScript, [Tailwind CSS](https://tailwindcss.com/), [Framer Motion](https://www.framer.com/motion/), [Zustand](https://zustand-demo.pmnd.rs/)
- **CI/CD:** GitHub Actions ([`.github/workflows/build.yml`](.github/workflows/build.yml)) — builds & publishes Windows `.msi` installers on every `v*` tag push.

---

<div align="center">
  <sub>Built for Minecraft communities that want full ownership of their servers and worlds.</sub>
</div>
