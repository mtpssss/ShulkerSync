<<<<<<< HEAD
# ShulkerSync

> **Private Repository** — Internal Minecraft Server Manager with Git Synchronization

---

## 🎯 Overview

**ShulkerSync** — desktop application for managing Minecraft Java Edition servers with automatic Git synchronization. Allows multiple people to host the same server at different times without paid hosting.

**Tech Stack:** React 18 + TypeScript + Tauri 2.0 (Rust) + Tailwind CSS

---

## 🏗️ Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                      Frontend (React)                        │
│  ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐           │
│  │Dashboard│ │ Servers │ │ Console │ │  Logs   │   ...     │
│  └────┬────┘ └────┬────┘ └────┬────┘ └────┬────┘           │
└───────┼───────────┼───────────┼───────────┼────────────────┘
        │           │           │           │
        ▼           ▼           ▼           ▼
┌─────────────────────────────────────────────────────────────┐
│                    Tauri IPC Layer                           │
│  invoke()  ◄────►  listen()  ◄────►  emit()                 │
└────────────────────────────┬────────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────────┐
│                      Backend (Rust)                          │
│  ┌──────────┐ ┌─────────┐ ┌──────────┐ ┌────────────────┐   │
│  │ Server   │ │ GitSync │ │ Backup   │ │ JavaManager    │   │
│  │ Manager  │ │ (git2)  │ │ Manager  │ │ (detect/dl)    │   │
│  └──────────┘ └─────────┘ └──────────┘ └────────────────┘   │
│         │           │            │              │            │
│         ▼           ▼            ▼              ▼            │
│  ┌──────────────────────────────────────────────────────┐   │
│  │              Tokio Async Runtime                      │   │
│  │  • Process management (tokio::process)               │   │
│  │  • File watching (notify)                            │   │
│  │  • Metrics collection (sysinfo)                      │   │
│  └──────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
```

---

## 📁 Project Structure

```
shulkersync/
├── src/
│   ├── renderer/                    # React Frontend
│   │   ├── main.tsx                 # Entry point
│   │   ├── App.tsx                  # Routing + providers
│   │   ├── index.css                # Tailwind + design tokens
│   │   ├── components/
│   │   │   ├── ui/                  # 15+ reusable components
│   │   │   │   ├── Button.tsx
│   │   │   │   ├── Input.tsx
│   │   │   │   ├── Card.tsx
│   │   │   │   ├── Badge.tsx
│   │   │   │   ├── Portal.tsx       # Modal, Drawer, Toast
│   │   │   │   ├── DropdownMenu.tsx
│   │   │   │   └── Toast.tsx
│   │   │   └── layout/
│   │   │       └── Sidebar.tsx      # Navigation + header
│   │   ├── pages/
│   │   │   ├── Dashboard.tsx
│   │   │   ├── Servers.tsx          # CRUD + grid/list view
│   │   │   ├── Console.tsx          # Real-time terminal
│   │   │   ├── Logs.tsx             # Filterable logs
│   │   │   ├── Sync.tsx             # Git status + actions
│   │   │   ├── Backups.tsx          # Scheduled backups
│   │   │   └── Settings.tsx         # Theme, Java, import/export
│   │   └── lib/
│   │       ├── store.ts             # Zustand stores (persisted)
│   │       ├── types.ts             # Types + Zod schemas
│   │       └── utils.ts             # Helpers
│   └── main.ts                      # (empty - Tauri uses Rust)
│
├── src-tauri/                       # Rust Backend
│   ├── src/
│   │   └── main.rs                  # All backend logic
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   └── icons/
│
├── generate-icons.js                # Sharp-based icon generator
├── build.ps1 / build.sh             # Build scripts
├── package.json
├── vite.config.ts
├── tailwind.config.js
└── tsconfig.json
```

---

## 🔧 Local Development

### Prerequisites

| Tool | Version | Install |
|------|---------|---------|
| Node.js | 18+ | https://nodejs.org |
| Rust | stable | `rustup.rs` |
| Git | 2.30+ | https://git-scm.com |

### Setup

```bash
# 1. Clone (private repo)
git clone https://github.com/<org>/shulkersync.git
cd shulkersync

# 2. Install dependencies
npm install

# 3. Generate icons (one-time)
npm run icons
# or: node generate-icons.js

# 4. Start dev server (hot reload)
npm run tauri dev
```

### Useful Commands

```bash
npm run dev          # Vite dev server only (no Tauri)
npm run build        # Build the frontend
npm run tauri build  # Build the desktop application
npm run preview      # Preview production build
npm run lint         # ESLint
npm run format       # Prettier
npm run tauri        # Tauri CLI
```

## Server setup and Modpacks

The server creation form loads Minecraft releases and filters available core builds
against the selected game version. It supports Vanilla, Fabric, Forge, NeoForge,
Quilt, Paper, Spigot BuildTools targets, Purpur, and a custom JAR option.

For Fabric, Forge, NeoForge, and Quilt, the Modrinth picker searches only mods
matching the selected Minecraft version and loader. Projects marked as unsupported
on the server are excluded. Selected JARs are placed in the server folder's `mods`
directory.

The **Modpacks** tab creates independent folders at
`Documents/ShulkerSync Modpacks/<name>/mods` and writes a `modrinth-pack.json`
manifest beside the mods. It does not launch or install a Minecraft launcher.

---

## 🏗️ Build & Release

### Development Build

```bash
# Windows
.\build.ps1 -Dev

# Linux/macOS
./build.sh --dev
```

### Production Build

```bash
# Windows
.\build.ps1

# Linux/macOS
./build.sh
```

### Output Artifacts

| Platform | Location | Format |
|----------|----------|--------|
| Windows | `src-tauri/target/release/bundle/nsis/` | `.msi`, `.exe` |
| Linux | `src-tauri/target/release/bundle/deb/` | `.deb`, `AppImage` |
| macOS | `src-tauri/target/release/bundle/dmg/` | `.dmg` |

### Build Script Options

```powershell
# Windows
.\build.ps1              # Full build
.\build.ps1 -Dev         # Dev mode
.\build.ps1 -SkipDeps    # Skip npm install
.\build.ps1 -SkipIcons   # Skip icon generation
```

```bash
# Linux/macOS
./build.sh               # Full build
./build.sh --dev         # Dev mode
./build.sh --skip-deps   # Skip npm install
./build.sh --skip-icons  # Skip icon generation
```

---

## ⚙️ Configuration

### Server Config Schema (`src/renderer/lib/types.ts`)

```typescript
interface ServerConfig {
  id: string;
  name: string;
  type: 'vanilla' | 'forge' | 'fabric' | 'neoforge' | 'quilt' | 'paper' | 'spigot' | 'purpur' | 'custom';
  version: string;           // e.g., "1.20.4"
  loaderVersion?: string;    // Forge/Fabric version
  
  java: {
    path?: string;           // Custom Java path
    version: string;         // Required: "17", "21", etc.
    autoDetect: boolean;
    allowDownload: boolean;
  };
  
  memory: { min: string; max: string };  // e.g., "1G", "4G"
  jvmArgs: string[];         // Custom JVM args
  
  network: {
    port: number;            // Default: 25565
    maxPlayers: number;      // Default: 20
    motd: string;
    onlineMode: boolean;     // Auth required
    enableRcon: boolean;
    rconPort: number;
    rconPassword: string;
  };
  
  git: {
    enabled: boolean;
    repoUrl?: string;        // HTTPS: https://github.com/user/repo.git
    branch: string;          // Default: "main"
    credentials?: { username: string; token: string };
    autoSync: boolean;
    syncIntervalSecs: number; // Default: 300 (5 min), min 60
    syncOnStart: boolean;
    syncOnStop: boolean;
    syncOnChange: boolean;
    ignoredPaths: string[];
  };
  
  backups: {
    enabled: boolean;
    directory: string;
    maxBackups: number;
    maxAgeDays: number;
    compression: boolean;
    schedule?: string;       // Cron: "0 3 * * *"
    s3?: { /* S3/R2 config */ };
  };
}
```

### Persistence

Configs stored in OS config directory:

| OS | Path |
|----|------|
| Windows | `%APPDATA%\shulkersync\servers.json` |
| Linux | `~/.config/shulkersync/servers.json` |
| macOS | `~/Library/Application Support/shulkersync/servers.json` |

---

## 🔄 Git Synchronization Flow

```
┌─────────────┐     Push (stop)      ┌──────────┐     Pull (start)     ┌─────────────┐
│  Host A     │ ──────────────────▶  │  GitHub  │ ──────────────────▶  │  Host B     │
│  (playing)  │   world, configs,    │  Repo    │   world, configs,    │  (plays)    │
│             │   plugins, mods      │ (private)│   plugins, mods      │             │
└─────────────┘                      └──────────┘                      └─────────────┘
```

### Sync Triggers

| Trigger | Action | Interval |
|---------|--------|----------|
| Server Start | `git pull` | Immediate |
| Server Stop | `git add . && commit && push` | Immediate |
| File Changes (running) | Debounced push | Configurable (default 5min) |
| Periodic (running) | Check & push if changes | Configurable (default 5min) |

### `.gitignore` (Auto-generated)

```
logs/
crash-reports/
*.log
*.pid
*.lock
.DS_Store
Thumbs.db
```

---

## 💾 Backup System

| Feature | Details |
|---------|---------|
| **Types** | Full, Incremental, World-only, Config-only |
| **Scheduling** | Cron expressions (e.g., `"0 3 * * *"` = daily 3AM) |
| **Retention** | Max count + max age (days) |
| **Compression** | gzip (optional) |
| **Remote** | S3 / Cloudflare R2 compatible |
| **Restore** | One-click restore from list |

---

## ☕ Java Management

- **Auto-detect** — Scans `JAVA_HOME`, common install paths
- **Download** — Eclipse Temurin / Amazon Corretto / Azul Zulu
- **Version mapping** — MC 1.18+ → Java 17, MC 1.21+ → Java 21
- **Per-server override** — Custom path per server

---

## 🔐 Security Notes

- **Tokens stored locally** — Not encrypted yet (see: `SECURITY.md`)
- **Private repos only** — Never use public repos for server data
- **Dedicated PAT** — Create separate GitHub token with `repo` scope only
- **No telemetry** — Fully offline, no external connections except GitHub API

---

## 🐛 Troubleshooting

### Server Won't Start

```bash
# 1. Check Java version matches MC version
java -version  # Must be 17+ for 1.18+

# 2. Check server.jar exists
ls -la <server-dir>/server.jar

# 3. Check port 25565 not in use
netstat -an | grep 25565

# 4. Check logs in Console tab
```

### Git Sync Fails

| Error | Fix |
|-------|-----|
| `Authentication failed` | Check PAT has `repo` scope, not expired |
| `Repository not found` | Verify URL: `https://github.com/user/repo.git` |
| `Non-fast-forward` | Force push from Sync tab, or resolve conflicts manually |
| `Lock file exists` | Delete `.git/index.lock` in server dir |

### Build Fails

```bash
# Update Rust
rustup update

# Clean rebuild
cargo clean
npm install
npm run tauri build
```

### Tauri Dev Issues

```bash
# Port 1420 busy?
lsof -i :1420
kill -9 <PID>

# Clear cache
rm -rf src-tauri/target
npm run tauri dev
```

---

## 📝 Development Notes

### Adding New Tauri Commands

1. **Rust** (`src-tauri/src/main.rs`):
```rust
#[tauri::command]
async fn my_command(state: State<'_, AppState>, arg: String) -> Result<String, String> {
    // implementation
    Ok("result".to_string())
}

// Register in invoke_handler
invoke_handler![..., my_command]
```

2. **Frontend** (`src/renderer/lib/api.ts`):
```typescript
export const myCommand = (arg: string) => 
  invoke('my_command', { arg });
```

### Adding New Pages

1. Create `src/renderer/pages/NewPage.tsx`
2. Add route in `App.tsx`
3. Add nav item in `Sidebar.tsx`

### State Management

| Store | Purpose |
|-------|---------|
| `useServersStore` | Servers, statuses, logs |
| `useUIStore` | Theme, sidebar, modals, toasts |
| `useBackupsStore` | Backups, scheduled tasks |
| `usePlayersStore` | Player list, metrics |
| `useModpacksStore` | Modpack search cache |
| `useJavaStore` | Java installations |

---

## 🗺️ Roadmap / TODOs

- [ ] Encrypted token storage (OS keychain)
- [ ] Modpack support (Modrinth/CurseForge API)
- [ ] Web dashboard (remote access via Tauri sidecar)
- [ ] Discord/Slack notifications
- [ ] Plugin/mod management UI
- [ ] Docker deployment support
- [ ] Server templates/presets
- [ ] Bedrock support (Geyser)
- [ ] Multi-language (i18n)

---

## 📄 License

**Proprietary — Internal Use Only**

---

## 👥 Team

| Role | Contact |
|------|---------|
| Backend (Rust) | — |
| Frontend (React) | — |
| DevOps | — |

---

*Last updated: 2024*
=======
# Частный сервер NPS через Radmin VPN

В этом проекте находится серверный backend NPS и небольшой Python-интерфейс для его запуска и проверки. Исходники NPS: [Next-Private-Server](https://github.com/Next-Private-Server/Next-Private-Server).

## Запуск backend на компьютере-хосте

Требуется Python 3.10 или новее. В PowerShell:

```powershell
cd .
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r .\npsmain\py\requirements.txt
.\.venv\Scripts\python.exe .\npsmain\py\nps_launcher.py
```

В окне лаунчера:

1. Нажмите **«Использовать Radmin IP этого ПК»**.
2. Запустите backend.
3. Разрешите входящие TCP-подключения к портам `5050` и `8282` в Windows Firewall для интерфейса Radmin VPN.
4. В блоке **«Игровой клиент Steam»** выберите `MySingingMonsters.exe` из библиотеки Steam и нажмите **«Запустить игру через Steam»**.
5. Не публикуйте порты сервера в открытый Интернет.

Backend по умолчанию слушает все сетевые интерфейсы (`0.0.0.0`) и обнаруживает адрес Radmin вида `26.x.x.x`. Если Radmin-интерфейс не найден, лаунчер покажет предупреждение.
Если `nps_server.properties` не задан, backend формирует `/nps_server_config` из текущих `server_ip` и HTTP-порта. Проверка сервера также сверяет этот адрес.

## Проверка с компьютера друга

Оба компьютера должны быть подключены к одной сети Radmin VPN. Друг запускает лаунчер, вводит **Radmin IPv4 компьютера-хоста** (`26.x.x.x`) и нажимает **«Проверить сервер»**. Проверка обращается к `/pregame_setup.php` и проверяет WebSocket-порт.

Лаунчер может скопировать HTTP- и WebSocket-адреса для передачи игрокам. Успешная проверка backend не означает, что игровой клиент уже подключён к нему.

## Ограничения игрового клиента

Python launcher может передать Steam запрос на запуск лицензированной игры после выбора её EXE и проверки Steam manifest. Он не запускает и не изменяет оригинальный NPS Launcher или его конфигурацию и сам по себе не настраивает игровой клиент для подключения к частному backend. Исходники NPS в `npsmain` содержат серверный backend, но не desktop launcher UI или игровой клиент.

NPS использует HTTP-порт `5050` и HTTP/WebSocket-порт `8282` по умолчанию. Поле `game_port` в конфигурации само по себе не означает, что backend открывает отдельный TCP listener на этом порту.

## Discord и Node companion

`npm start` запускает отдельный Node.js companion-сервис (по умолчанию порт `28080`) и Discord-панель. Команды бота: `!msm_menu`, `!msm_stats` и `!msm_help`; интерактивная панель отправляется в канал из `discord.menuChannelId`.

Чтобы команды с префиксом `!` читались, включите **Message Content Intent** для бота в Discord Developer Portal. Боту нужны права просмотра канала, отправки сообщений и встраивания ссылок/embeds.

Важно: Node Socket.IO-мультиплеер и его `data/players.json` пока не подключены к Python backend NPS и игровым сохранениям. Панель не должна считаться инструментом управления профилями NPS. Сам NPS backend сейчас маршрутизирует игровые команды через общий `active_username`, установленный при запуске; полноценная работа нескольких игровых аккаунтов требует сначала привязать проверенную идентичность к каждому WebSocket-соединению. Поэтому не используйте порт `28080` в конфигурации игрового NPS-клиента и не считайте Node Socket.IO функцией внутриигрового мультиплеера.

## Лицензия

Сохраните [лицензию NPS](./npsmain/LICENSE.md) и видимую атрибуцию NPS. Соблюдайте условия лицензии оригинального проекта.
>>>>>>> 0fdad44 (лод)
