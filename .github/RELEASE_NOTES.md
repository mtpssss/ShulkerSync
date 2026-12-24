# ShulkerSync v2.0.3

> [!WARNING]
> **Early Release / Ранний релиз:** ShulkerSync находится в ранней стадии разработки — в программе всё ещё могут встречаться баги. Делайте бэкапы важных миров перед синхронизацией и сообщайте о найденных проблемах в [Issues](https://github.com/mtpssss/ShulkerSync/issues).

---

## 🇷🇺 Что нового в v2.0.3

### Java: установка и точный подбор версии
- **Починена установка Java (Eclipse Temurin 8 / 11 / 17 / 21 / 25):** автоматическая очистка битых/недокачанных папок `temurin-X`, резервные источники Adoptium (GA → EA → Assets API) и ретраи при блокировке файлов антивирусом Windows Defender.
- **Исправлен выбор версии Java:** при включённом `Auto-Detect` серверы теперь строго выбирают **точную** требуемую major-версию Java под версию Minecraft (Java 8 для ≤1.16.5, Java 17 для 1.17–1.20.4, Java 21 для 1.20.5–1.21.x, Java 25 для 26.x+), а не случайную более новую.
- **Автоустановка недостающей Java:** если нужная версия Java не найдена на ПК, ShulkerSync автоматически скачает и установит её перед запуском сервера.

### Модпаки: свои `.jar`-моды, распознавание и фильтр для сервера
- **Загрузка своих `.jar`-модов (`Upload .jar`):** можно добавлять локальные моды прямо в модпак. Если мод есть на Modrinth — он автоматически опознаётся по SHA-1; если это приватный/кастомный мод — он загружается в ваш приватный GitHub Vault (`gh-vault://...`) для синхронизации между ПК и отправки друзьям.
- **Автоопределение закинутых в папку модов (`Identify Mods`):** ShulkerSync сканирует `.jar`-файлы, вручную скопированные в папку `mods/`, и определяет их реальное название, версию, сторону (Client/Server) и ссылку через **Modrinth SHA-1 API** + чтение `fabric.mod.json` / `quilt.mod.json` / `mods.toml` / `neoforge.mods.toml` / `mcmod.info`.
- **Автофильтрация client-only модов при установке на сервер:** при применении модпака к серверу автоматически отсеиваются клиентские моды (Sodium, Iris, ModMenu, Xaero и любые моды с `environment: "client"` / `clientSideOnly = true` / `server_side: "unsupported"`) — на сервер копируются только серверные и универсальные моды.

### Версия в интерфейсе
- Исправлена захардкоженная версия в **Настройки → О программе** и на экране входа — теперь версия подтягивается динамически из текущей сборки (`v2.0.3`).

---

## 🇬🇧 What's New in v2.0.3

- **Java Install & Selection Fixed:** Auto-cleans broken Temurin folders, adds Adoptium GA/EA/Assets fallbacks and Windows Defender rename retries, strictly matches the exact required Java major version per Minecraft release, and auto-installs missing required Java on server start.
- **Custom `.jar` Mods, Auto-Identification & Vault Sync/Share:** Upload custom `.jar` mods directly into modpacks, auto-identify manually dropped `.jar` files via Modrinth SHA-1 hash lookup + local JAR metadata (`fabric.mod.json` / `mods.toml`), and sync/share non-Modrinth custom mods through your private GitHub Vault.
- **Server-Side Mod Filtering:** Applying a modpack to a server automatically filters out client-only mods (both from Modrinth metadata and JAR internals) and reports how many were skipped.
- **Dynamic App Version:** Fixed stale hardcoded `v2.0.1` badges across Settings and Onboarding.

---

## 📦 Установка (Windows MSI)
1. Скачайте **`ShulkerSync_2.0.3_x64_en-US.msi`** из раздела **Assets** ниже.
2. Запустите установщик (если Windows SmartScreen покажет предупреждение — нажмите **Подробнее → Выполнить в любом случае**).
3. Переключить язык интерфейса на русский можно в **Settings → General → Interface Language**.
