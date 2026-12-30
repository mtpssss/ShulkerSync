# ShulkerSync v2.1.0

> [!WARNING]
> **Early Release / Ранний релиз:** ShulkerSync активно развивается — перед крупными обновлениями делайте бэкапы миров (теперь встроены настоящие ZIP-бэкапы прямо в приложении!). О найденных багах сообщайте в [Issues](https://github.com/mtpssss/ShulkerSync/issues).

---

## 🇷🇺 Что нового в v2.1.0

### Поддержка CurseForge + Modrinth с выбором источника и метками
- **Переключатель источника в каталоге модов (`Both` | `Modrinth` | `CurseForge`):** ищите и скачивайте моды одновременно с Modrinth и CurseForge или выберите конкретную площадку.
- **Подписи источников около каждого мода:** зелёный бейдж `Modrinth`, янтарный `CurseForge`, синий `Vault` (приватный GitHub Vault) и `Local JAR` отображаются в каталоге, окне деталей, выбранных модах и на странице модпака.
- **Устойчивый 3-уровневый клиент CurseForge:** работает **без API-ключа** из коробки через встроенный прокси (`api.curse.tools` с автоматическим fallback на `mod.mcimirror.top`), а при желании можно указать свой официальный ключ в **Настройки → Расширенные → CurseForge API Key**.
- **Полная совместимость с зависимостями и манифестами:** для CurseForge поддерживаются выбор версий, скриншоты, установка обязательных зависимостей в 1 клик, иконки и экспорт/импорт `.shulkermodpack.json`.

### Тестирование и исправления Java
- **Кнопка «Test Java» (`verify_java_runtime_cmd`):** в **Java & RAM** и **Настройки → Java** можно проверить любой бинарник Java вживую — проверка покажет точную версию, вендор, архитектуру и совместимость с выбранной версией Minecraft.
- **Исправлен выбор и сохранение Java:**
  - Автовыбор `Target Java Major Version` при смене версии Minecraft в создании сервера.
  - Синхронизация полей формы при переключении между серверами.
  - Полноценный индикатор прогресса загрузки Temurin внутри вкладки сервера.
  - Исправлен баг с несколькими метками `DEFAULT` в списке Java-рантаймов; добавлены пути Semeru/AdoptOpenJDK и сортировка от Java 25 до Java 8.
  - Добавлены автоматические unit-тесты на точный выбор Java для 1.16.5 / 1.20.1 / 1.21.4 / 26.1 и ручное переопределение.

### Новая функция: One-Click Crash Doctor и Server Autopilot
- **One-Click Crash Doctor:** при падении сервера прямо в баннере диагностики появляются кнопки автоисправления в 1 клик:
  - Принять EULA и перезапустить
  - Установить и привязать нужную версию Java
  - Переключиться на свободный порт
  - Увеличить `-Xmx` на +1 ГБ при `OutOfMemoryError`
  - Найти и отключить (`.disabled`) виновный или client-only мод прямо в папке `mods/`
- **Вкладка `Autopilot` на странице сервера:**
  - **Crash Watchdog:** автоперезапуск через 5 секунд после неожиданного краша (с лимитом попыток за 10 минут).
  - **Scheduled Graceful Restart:** перезапуск по расписанию (4 / 6 / 12 / 24 ч) с предупреждениями игрокам (`5m / 60s / 10s`), `save-all` и автобэкапом мира перед рестартом.
  - **Live World & Gamerule Quick Controls:** быстрые кнопки времени, погоды, сложности, `keepInventory`, `mobGriefing`, заморозки дня и `/say`-объявлений.

### Глубокий аудит и исправление багов
- **Настоящие ZIP-бэкапы и восстановление:** заглушки `BackupManager` заменены на реальную архивацию/восстановление (с защитой от zip-slip) в `<server_dir>/.shulkersync-backups/` с типами `Full`, `World Only`, `Config Only`, реальным размером файлов и удалением с диска.
- **Хронологический порядок консоли:** новые логи теперь всегда внизу, а автопрокрутка корректно следует за последним выводом.
- **Живой аптайм и RAM/CPU на Dashboard:** добавлен секундный тикер аптайма и исправлен пересчёт мегабайт в `formatBytes`.
- **Чистая сборка Rust без предупреждений:** удалён мёртвый код (`start_file_watcher`, `modpack_files`), добавлены unit-тесты для CurseForge, Java, JAR-инспектора и Crash Doctor.

---

## 🇬🇧 What's New in v2.1.0

- **CurseForge + Modrinth Dual-Source Mods:** Switch between `Both`, `Modrinth`, and `CurseForge` in the mod browser, with clear source badges (`Modrinth`, `CurseForge`, `Vault`, `Local JAR`) on every mod card, detail modal, and modpack row. Works zero-config out of the box (optional official API key supported in **Settings → Advanced**).
- **Java Verifier & Selection Fixes:** Added live **Test Java** verification, auto-matched Java major version on MC version change, synced server tab state, live download progress inside Server Detail, single-DEFAULT runtime store fix, and automated tests covering MC 1.16.5 through 26.1.
- **One-Click Crash Doctor & Server Autopilot:** Crash banners now offer 1-click auto-fixes (EULA, Java, free port, RAM bump, disable offending/client-only mods). New **Autopilot** tab adds Crash Watchdog auto-restart, scheduled graceful restarts with in-game countdowns & pre-restart backups, and quick world/gamerule controls.
- **Real ZIP Backups, Console Order & Live Telemetry:** Replaced stub backups with full ZIP archive/restore/list/delete, fixed reverse console log ordering, wired live RAM/CPU metrics & ticking uptime on Dashboard, and eliminated Rust dead-code warnings.

---

## 📦 Установка (Windows MSI)
1. Скачайте **`ShulkerSync_2.1.0_x64_en-US.msi`** из раздела **Assets** ниже.
2. Запустите установщик (если Windows SmartScreen покажет предупреждение — нажмите **Подробнее → Выполнить в любом случае**).
3. Переключить язык интерфейса на русский можно в **Settings → General → Interface Language**.
