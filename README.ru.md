<div align="center">

<img src="docs/assets/logo.png" alt="Логотип ShulkerSync" width="128" height="128" />

# ShulkerSync

[🇬🇧 English](README.md) | **🇷🇺 Русский**

**Менеджер серверов Minecraft и конструктор сборок (Modrinth + CurseForge) без сторонних серверов**  
*Синхронизация через GitHub · Playit.gg и DuckDNS · Друзья и ACL · Настоящие ZIP-бэкапы · Crash Doctor и Autopilot · Discord RPC*

[![Сборка и релиз MSI](https://github.com/mtpssss/ShulkerSync/actions/workflows/build.yml/badge.svg)](https://github.com/mtpssss/ShulkerSync/actions/workflows/build.yml)
[![Последний релиз](https://img.shields.io/github/v/release/mtpssss/ShulkerSync?label=release&style=flat&color=111114)](https://github.com/mtpssss/ShulkerSync/releases/latest)
[![Скачивания](https://img.shields.io/github/downloads/mtpssss/ShulkerSync/total?label=downloads&style=flat&color=18181b)](https://github.com/mtpssss/ShulkerSync/releases)
[![Лицензия: MIT](https://img.shields.io/badge/license-MIT-18181b?style=flat)](LICENSE)
[![Платформа](https://img.shields.io/badge/platform-Windows%20x64%20(MSI)-18181b?style=flat)](https://github.com/mtpssss/ShulkerSync/releases/latest)
[![Tauri 2.0](https://img.shields.io/badge/Tauri-2.0-24C8DB?style=flat&logo=tauri&logoColor=white)](https://tauri.app/)
[![React 18](https://img.shields.io/badge/React-18-61DAFB?style=flat&logo=react&logoColor=black)](https://react.dev/)
[![Rust](https://img.shields.io/badge/Rust-2021-orange?style=flat&logo=rust&logoColor=white)](https://www.rust-lang.org/)

[Скачать последний MSI](https://github.com/mtpssss/ShulkerSync/releases/latest) · [Сообщить о баге](https://github.com/mtpssss/ShulkerSync/issues/new) · [Возможности](#-ключевые-возможности) · [Скриншоты](#-скриншоты)

</div>

> [!WARNING]
> **Первый ранний релиз:** Это самый первый публичный релиз ShulkerSync — в программе пока **много багов и недоработок**. Обязательно делайте резервные копии важных миров и [создавайте Issue](https://github.com/mtpssss/ShulkerSync/issues/new), если найдёте ошибку — мы постараемся исправить всё максимально быстро.

---

## ✨ О программе

**ShulkerSync** — десктопное приложение с современным стеклянным интерфейсом для запуска, синхронизации и совместного хостинга серверов Minecraft с друзьями **без стороннего бэкенда**. Миры, настройки, история игроков и общие сборки синхронизируются напрямую через ваш приватный репозиторий GitHub, а встроенный туннель **Playit.gg** и **DuckDNS + Auto-UPnP** позволяют друзьям подключаться без Radmin, Hamachi и ручной настройки роутера. Интерфейс поддерживает **русский** и **английский** языки (переключатель в **Настройки → Общие**).

---

## 📸 Скриншоты

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/dashboard.png" alt="Главная панель ShulkerSync" />
      <p align="center"><sub><b>Главная панель</b> — Матовые стеклянные карточки, системная монохромная тема и 3D ASCII-фон</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/network-tunnel.png" alt="Публичный домен и туннель" />
      <p align="center"><sub><b>Публичный домен и туннель</b> — Playit.gg (работает при закрытых портах) и DuckDNS + Auto-UPnP</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/settings.png" alt="Настройки ShulkerSync" />
      <p align="center"><sub><b>Настройки</b> — Переключатель языка (RU/EN), Discord Rich Presence (IPC) и автообновления с GitHub</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/onboarding.png" alt="Экран входа ShulkerSync" />
      <p align="center"><sub><b>Вход без бэкенда</b> — Подключение через GitHub Vault или полностью локальный гостевой режим</sub></p>
    </td>
  </tr>
</table>

---

## 🚀 Ключевые возможности

| Раздел | Что умеет |
| :--- | :--- |
| **🌐 Домены без Radmin и Hamachi** | Встроенный **Playit.gg Tunnel** (`*.joinmc.link` / `*.tun.ply.gg` — работает даже при закрытых портах и CGNAT) и **DuckDNS** (`*.duckdns.org`) с автооткрытием порта по **UPnP** и проверкой конфликтов портов для нескольких серверов. |
| **☁️ Синхронизация через GitHub Vault** | Автоматическая передача мира, `server.properties`, обложки, истории игроков и списка модов через ваш приватный репозиторий GitHub. Проверка обновлений перед запуском и фоновый push после остановки. |
| **👥 Друзья по приглашениям и права (ACL)** | Взаимная система друзей через GitHub с гибкими правами на каждый сервер (`Запуск/Стоп`, `Синхронизация мира`, `Редактирование конфигов/модов`, `Логи`) и автоматической загрузкой общего сервера с полосой прогресса. |
| **📦 Конструктор сборок и привязка к MultiMC** | Двойной каталог **Modrinth + CurseForge**, автоустановка зависимостей, проверка версий, двухсторонняя привязка к **MultiMC / Prism Launcher / PolyMC / форкам** (автосинхронизация при изменениях), автоматическое **удаление клиентских модов на сервере** при загрузке и запуске, **Поделиться с другом** и импорт/экспорт `.shulkermodpack.json`. |
| **☕ Умная Java и ядра серверов** | Поддержка **Vanilla, Fabric, Forge, NeoForge, Quilt, Paper, Purpur, Spigot и Custom**, автоопределение и скачивание **Java 8 / 11 / 17 / 21 / 25 LTS** (включая MC 26.x → Java 25). |
| **🎮 Discord Rich Presence (IPC)** | Постоянное локальное IPC-соединение с Discord: показывает активный сервер, версию Minecraft, онлайн, игровое время и текущий раздел ShulkerSync. |
| **🔄 Автообновления MSI и русский язык** | Автоматическая проверка новых `.msi`-релизов с GitHub при запуске и в **Настройки → О программе**, а также мгновенное переключение языка **Русский / English** в **Настройки → Общие**. |

---

## 📥 Установка

1. Откройте страницу [**Последнего релиза**](https://github.com/mtpssss/ShulkerSync/releases/latest).
2. Скачайте установщик для Windows (`ShulkerSync_*_x64_en-US.msi`).
3. Запустите `.msi` и откройте **ShulkerSync**.

Дальнейшие обновления программа будет находить и устанавливать автоматически.

---

## 🛠️ Сборка из исходников

### Требования
- **Node.js 20+**
- **Rust (stable)** и `cargo`
- **WiX Toolset** (установлен по умолчанию в GitHub Actions `windows-latest`)

### Команды
```powershell
# Установка зависимостей
npm ci

# Проверка TypeScript
npx tsc --noEmit

# Юнит-тесты Rust
cargo test --manifest-path src-tauri/Cargo.toml

# Сборка только Windows MSI установщика
npm run tauri build -- --bundles msi
```

---

<div align="center">
  <sub>Сделано для Minecraft-сообществ, которым нужен полный контроль над своими серверами и мирами.</sub>
</div>
