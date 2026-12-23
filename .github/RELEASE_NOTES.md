# ShulkerSync v2.0.2

> [!WARNING]
> **Early Release / Ранний релиз:** ShulkerSync находится в ранней стадии разработки — в программе всё ещё могут встречаться баги. Делайте бэкапы важных миров перед синхронизацией и сообщайте о найденных проблемах в [Issues](https://github.com/mtpssss/ShulkerSync/issues).

---

## 🇷🇺 Что нового в v2.0.2

### Исправления синхронизации GitHub (мультисерверность)
- **Изолированные ветки `server/<id>` для каждого сервера:** серверы в одном приватном хранилище GitHub больше не перезаписывают друг друга на ветке `main` и не затирают общие файлы профиля/друзей.
- **Защита от переименования серверов:** `apply_server_manifest_to_config` теперь строго проверяет `manifest.id == config.id` — один сервер больше никогда не переименуется в другой после `git pull`.
- **Отдельные ACL-файлы на каждый сервер:** права друзей теперь хранятся в `shulkersync/acl/<server_id>.json` с привязкой к ветке сервера — можно безопасно делиться несколькими серверами сразу.
- **Умный union-merge облачной синхронизации:** при синхронизации между несколькими ПК локальные и удалённые серверы/модпаки объединяются по `id` без потери несохранённых серверов, а живые логи исключены из снапшота (исчезли ложные конфликты).

### Производительность серверов и интерфейса
- **Убран фоновый live file-watcher во время игры:** Git больше не коммитит файлы мира каждые 5 секунд поверх активных чанков Minecraft — исчезли просадки TPS, блокировки диска и утечка фоновых задач. Синхронизация работает чисто перед запуском и после остановки (включая `/stop` в игре).
- **G1GC (Aikar) флаги Java по умолчанию:** серверы автоматически запускаются с оптимизированными параметрами сборщика мусора G1GC (с адаптацией для ≤12 ГБ и ≥12 ГБ RAM).
- **Быстрый сбор метрик и очистка туннелей:** мониторинг запрашивает только целевой PID сервера вместо скана всех процессов Windows, а Playit.gg / DuckDNS-туннели автоматически останавливаются при неожиданном выходе сервера.
- **Плавный UI без фризов на логах:** убрана синхронная запись консоли в `localStorage` на каждую строку вывода, добавлена пакетная обработка логов (раз в 80 мс) и подключён поток живых метрик `server-metrics`.

### Локализация и документация
- **Переключатель языка интерфейса (Русский / English)** в **Настройки → Общие**.
- Добавлена русская документация [README.ru.md](https://github.com/mtpssss/ShulkerSync/blob/main/README.ru.md) и обновлён скриншот вкладки сети без ошибок.

---

## 🇬🇧 What's New in v2.0.2

- **Multi-Server GitHub Sync Fixed:** Every server now syncs to its own isolated branch (`server/<id>`), manifest application strictly verifies `manifest.id == config.id` (preventing accidental server renaming), ACLs are stored per-server at `shulkersync/acl/<server_id>.json`, and cloud app-data sync uses union-merge by server ID.
- **Server & UI Performance Overhaul:** Removed live recursive Git commits while Minecraft is actively writing chunks, added Aikar-tuned G1GC JVM flags by default, switched metrics polling to single-PID inspection, added 80ms stdout log batching, and removed synchronous `localStorage` log writes on every console line.
- **Language Switcher:** Live **English / Русский** toggle in **Settings → General**, plus [README.ru.md](https://github.com/mtpssss/ShulkerSync/blob/main/README.ru.md).

---

## 📦 Установка (Windows MSI)
1. Скачайте файл **`ShulkerSync_2.0.2_x64_en-US.msi`** из раздела **Assets** ниже.
2. Запустите установщик. Если Windows SmartScreen покажет предупреждение (приложение пока без платной EV-подписи), нажмите **Подробнее → Выполнить в любом случае**.
3. После установки переключите язык на русский в **Settings → General → Interface Language**.
