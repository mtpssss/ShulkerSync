import { useAppPreferencesStore } from './store';

export type AppLanguage = 'en' | 'ru';

const DICTIONARY = {
  en: {
    // Navigation
    'nav.dashboard': 'Dashboard',
    'nav.servers': 'Servers',
    'nav.modpacks': 'Modpacks',
    'nav.friends': 'Friends & ACL',
    'nav.console': 'Console',
    'nav.logs': 'Logs',
    'nav.sync': 'Git Sync',
    'nav.backups': 'Backups',
    'nav.settings': 'Settings',
    'nav.search': 'Quick filter…',
    'nav.newServer': 'New Server',

    // Update Banner
    'update.available': 'New ShulkerSync release available on GitHub',
    'update.releaseNotes': 'Release Notes',
    'update.updateNow': 'Update Now',
    'update.downloading': 'Downloading',
    'update.title': 'Auto-Updates (GitHub Releases · MSI)',
    'update.check': 'Check for Updates',
    'update.checking': 'Checking…',
    'update.installMsi': 'Download & Install MSI',
    'update.hint': 'ShulkerSync automatically checks for new MSI releases on startup, or click Check for Updates above.',

    // Dashboard
    'dashboard.tag': 'Workspace Overview',
    'dashboard.title': 'Dashboard',
    'dashboard.subtitle': 'Monitor running Minecraft servers, Git sync status, and quick actions.',
    'dashboard.newServer': 'New Server',
    'dashboard.createFirst': 'Create Server',
    'dashboard.runningServers': 'Running Servers',
    'dashboard.totalServers': 'Total Servers',
    'dashboard.activePlayers': 'Active Players',
    'dashboard.gitSync': 'Git Vault Sync',

    // Servers
    'servers.title': 'Servers',
    'servers.subtitle': 'Manage local and shared Minecraft servers, domains, and worlds.',
    'servers.newServer': 'New Server',
    'servers.searchPlaceholder': 'Search servers by name, type, or version…',
    'servers.allTypes': 'All Types',
    'servers.allStates': 'All States',
    'servers.start': 'Start',
    'servers.stop': 'Stop',
    'servers.restart': 'Restart',
    'servers.domainTitle': 'Public Domain & Tunnel Access',
    'servers.noRadmin': 'No Radmin / Hamachi needed',

    // Modpacks
    'modpacks.tag': 'Modrinth Collection Builder',
    'modpacks.title': 'Modpacks',
    'modpacks.subtitle': 'Create isolated mod collections, browse Modrinth with filters & screenshots, resolve dependencies, and share with friends.',
    'modpacks.import': 'Import Modpack',
    'modpacks.importing': 'Importing…',
    'modpacks.create': 'Create modpack',
    'modpacks.creating': 'Creating…',
    'modpacks.saved': 'Saved Modpacks',
    'modpacks.sharedWithYou': 'Shared with You',
    'modpacks.checkInbox': 'Check Inbox',
    'modpacks.accept': 'Accept',
    'modpacks.decline': 'Decline',
    'modpacks.applyToServer': 'Apply to Server',
    'modpacks.checkVersions': 'Check Versions',
    'modpacks.installDeps': 'Install Deps',
    'modpacks.selectAll': 'Select All',
    'modpacks.deselectAll': 'Deselect All',

    // Settings
    'settings.tag': 'SYSTEM // PREFERENCES',
    'settings.title': 'Settings',
    'settings.subtitle': 'Configure appearance, language, GitHub Vault sync, Java runtimes, and auto-updates.',
    'settings.tab.general': 'General',
    'settings.tab.appearance': 'Appearance',
    'settings.tab.account': 'Account & Sync',
    'settings.tab.java': 'Java',
    'settings.tab.git': 'Git',
    'settings.tab.backups': 'Backups',
    'settings.tab.advanced': 'Advanced',
    'settings.tab.about': 'About',
    'settings.language.title': 'Interface Language',
    'settings.language.subtitle': 'Switch between English and Russian across the ShulkerSync interface.',
    'settings.startup.title': 'Startup & Behavior',
    'settings.notifications.title': 'Notifications',
  },
  ru: {
    // Navigation
    'nav.dashboard': 'Обзор',
    'nav.servers': 'Серверы',
    'nav.modpacks': 'Сборки',
    'nav.friends': 'Друзья и доступ',
    'nav.console': 'Консоль',
    'nav.logs': 'Логи',
    'nav.sync': 'Git Синхр.',
    'nav.backups': 'Бэкапы',
    'nav.settings': 'Настройки',
    'nav.search': 'Быстрый фильтр…',
    'nav.newServer': 'Новый сервер',

    // Update Banner
    'update.available': 'Доступно обновление ShulkerSync на GitHub',
    'update.releaseNotes': 'Что нового',
    'update.updateNow': 'Обновить',
    'update.downloading': 'Загрузка',
    'update.title': 'Автообновления (GitHub Releases · MSI)',
    'update.check': 'Проверить обновления',
    'update.checking': 'Проверка…',
    'update.installMsi': 'Скачать и установить MSI',
    'update.hint': 'ShulkerSync автоматически проверяет новые MSI-релизы при запуске, либо нажмите «Проверить обновления» выше.',

    // Dashboard
    'dashboard.tag': 'Обзор пространства',
    'dashboard.title': 'Главная',
    'dashboard.subtitle': 'Следите за запущенными серверами Minecraft, синхронизацией Git и быстрыми действиями.',
    'dashboard.newServer': 'Новый сервер',
    'dashboard.createFirst': 'Создать сервер',
    'dashboard.runningServers': 'Запущено серверов',
    'dashboard.totalServers': 'Всего серверов',
    'dashboard.activePlayers': 'Игроков онлайн',
    'dashboard.gitSync': 'Git Синхронизация',

    // Servers
    'servers.title': 'Серверы',
    'servers.subtitle': 'Управляйте локальными и общими серверами Minecraft, доменами и мирами.',
    'servers.newServer': 'Новый сервер',
    'servers.searchPlaceholder': 'Поиск серверов по имени, ядру или версии…',
    'servers.allTypes': 'Все ядра',
    'servers.allStates': 'Все статусы',
    'servers.start': 'Запуск',
    'servers.stop': 'Стоп',
    'servers.restart': 'Перезапуск',
    'servers.domainTitle': 'Публичный домен и туннель',
    'servers.noRadmin': 'Без Radmin / Hamachi',

    // Modpacks
    'modpacks.tag': 'Конструктор сборок Modrinth',
    'modpacks.title': 'Сборки (Modpacks)',
    'modpacks.subtitle': 'Создавайте изолированные сборки модов, ищите на Modrinth, подтягивайте зависимости и делитесь с друзьями.',
    'modpacks.import': 'Импорт сборки',
    'modpacks.importing': 'Импорт…',
    'modpacks.create': 'Создать сборку',
    'modpacks.creating': 'Создание…',
    'modpacks.saved': 'Сохранённые сборки',
    'modpacks.sharedWithYou': 'Поделились с вами',
    'modpacks.checkInbox': 'Проверить',
    'modpacks.accept': 'Принять',
    'modpacks.decline': 'Отклонить',
    'modpacks.applyToServer': 'Применить на сервер',
    'modpacks.checkVersions': 'Проверить версии',
    'modpacks.installDeps': 'Установить зависимости',
    'modpacks.selectAll': 'Выделить всё',
    'modpacks.deselectAll': 'Снять выделение',

    // Settings
    'settings.tag': 'СИСТЕМА // ПАРАМЕТРЫ',
    'settings.title': 'Настройки',
    'settings.subtitle': 'Настройте тему, язык интерфейса, синхронизацию GitHub Vault, Java и автообновления.',
    'settings.tab.general': 'Общие',
    'settings.tab.appearance': 'Внешний вид',
    'settings.tab.account': 'Аккаунт и Sync',
    'settings.tab.java': 'Java',
    'settings.tab.git': 'Git',
    'settings.tab.backups': 'Бэкапы',
    'settings.tab.advanced': 'Расширенные',
    'settings.tab.about': 'О программе',
    'settings.language.title': 'Язык интерфейса',
    'settings.language.subtitle': 'Переключение языка ShulkerSync между английским и русским без перезапуска.',
    'settings.startup.title': 'Запуск и поведение',
    'settings.notifications.title': 'Уведомления',
  },
} as const;

export type TranslationKey = keyof typeof DICTIONARY.en;

export function useT() {
  const lang = useAppPreferencesStore(s => s.preferences.language ?? 'en');
  const setPreference = useAppPreferencesStore(s => s.setPreference);

  const t = (key: TranslationKey): string => {
    return DICTIONARY[lang]?.[key] ?? DICTIONARY.en[key] ?? key;
  };

  const setLang = (next: AppLanguage) => {
    setPreference('language', next);
  };

  return { t, lang, setLang };
}
