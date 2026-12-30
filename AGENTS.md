# AGENTS.md — Память и правила проекта Supex

Этот файл служит постоянной памятью и техническим руководством по проекту **Supex** (репозиторий: `https://github.com/tamrazcode/supexlauncher`). Обновляй его при завершении каждой фазы, изменении архитектуры, схемы БД, IPC-контрактов или важных проектных решений.

---

## 1. Цель проекта

**Supex** — универсальный кроссплатформенный (Windows, macOS, Linux) лаунчер для Minecraft с полным функционалом уровня **XMCL** + **Prism Launcher**, разработанный полностью с нуля (clean-room, без заимствования чужого кода) строго по спецификации [PROMPT.md](./PROMPT.md).

### Ключевые инженерные принципы
1. **Clean-room**: собственный чистый модульный код.
2. **Производительность**: быстрый старт, отсутствие блокировок UI (всё I/O и хеширование асинхронно в Rust).
3. **Экономия диска**: глобальное хранилище ресурсов (CAS) + hardlinks (с fallback на symlink/copy).
4. **Безопасность**: токены не попадают в логи, хранение секретов в системном Keychain/Credential Manager, защита от Zip Slip при распаковке архивов, проверка SHA-1/SHA-256 хешей.
5. **Отказоустойчивость**: атомарная запись файлов (write-to-temp + rename), возобновление загрузок, понятные ошибки пользователю.
6. **Без заглушек в критическом пути**: никаких `TODO` / `unimplemented!()` в завершённых фазах; каждая фаза собирается, проходит тесты и удовлетворяет DoD.

---

## 2. Стек, репозиторий и окружение разработки

- **GitHub репозиторий**: `https://github.com/tamrazcode/supexlauncher`
- **Установщик Windows**: Tauri v2 **NSIS** (`installMode: "both"`, выбор языка Russian/English, выбор папки установки) + CI-воркфлоу `.github/workflows/release.yml` для автосборки релизов при пуше тега `v*`.
- **Автообновление**: `src-tauri/src/updater/mod.rs` проверяет `https://api.github.com/repos/tamrazcode/supexlauncher/releases/latest`, сравнивает semver, показывает плашку `UpdateBanner` в UI и скачивает/запускает установщик в 1 клик.
- **Мастер первичной настройки**: `SetupWizardModal` (папка данных, автопроверка Java 8/17/21 с установкой Adoptium Temurin, создание первого профиля).
- **Desktop & Backend**: **Tauri v2 + Rust** (`tokio`, `reqwest`, `rusqlite` bundled, `serde`, `serde_json`, `sha1`, `sha2`, `md-5`, `zip`, `flate2`, `tar`, `uuid`, `thiserror`, `tracing`, `directories`, `sysinfo`, `futures-util`, `chrono`, `regex`).
- **Frontend**: **React 19 + TypeScript + Vite 6 + Tailwind CSS v4** (`zustand`, `@tanstack/react-query`, `@tanstack/react-virtual`, `lucide-react`, `pnpm`).
- **Локальная БД**: **SQLite** (встроенный `rusqlite` с WAL-режимом и версионированными миграциями).

### Локальное окружение (проверено 2026-12-30)
- **OS**: Windows
- **Rust / Cargo**: `1.99.1` (`C:\Users\borch\.cargo\bin\`)
- **Node.js**: `v24.22.1`, **pnpm**: `12.18.0`, **Git**: `2.54.0`
- **Java в PATH**: Eclipse Adoptium JDK 8 (`C:\Program Files\Eclipse Adoptium\jdk-8.0.482.8-hotspot\bin\java.exe`)

---

## 3. Структура проекта

```text
Supex/
├── PROMPT.md                         # Полная спецификация проекта
├── AGENTS.md                         # Память и решения проекта
├── .github/workflows/release.yml     # GitHub Actions сборка NSIS-установщика и публикация релиза
├── package.json / pnpm-workspace.yaml / vite.config.ts / tsconfig.json
├── src/                              # Frontend (React 19 + TS + Tailwind v4)
│   ├── lib/
│   │   ├── types.ts                  # TypeScript DTO (зеркало Rust)
│   │   └── tauri.ts                  # Типизированные обёртки invoke() и listen()
│   ├── stores/appStore.ts            # Zustand стор (навигация, задачи, статусы, логи, тосты)
│   ├── i18n/index.ts                 # Локализация RU / EN
│   ├── layouts/AppShell.tsx          # Сайдбар, переключатель аккаунтов, UpdateBanner, TaskDrawer
│   ├── components/
│   │   ├── LogConsole.tsx            # Виртуализированная консоль логов (фильтр уровней, поиск, Kill)
│   │   ├── CreateInstanceModal.tsx   # Создание инстанса с выбором версии Mojang (Release/Snapshot/Beta/Alpha)
│   │   ├── TaskDrawer.tsx            # Плавающая панель прогресса загрузок со скоростью и отменой
│   │   ├── UpdateBanner.tsx          # Плашка новой версии с GitHub Releases и 1-клик обновлением
│   │   └── SetupWizardModal.tsx      # Мастер первичной настройки (Data Root, проверка Java, профиль)
│   └── pages/
│       ├── InstancesPage.tsx
│       ├── InstanceDetailPage.tsx
│       ├── AccountsPage.tsx
│       └── SettingsPage.tsx
└── src-tauri/                        # Backend (Tauri v2 + Rust)
    ├── Cargo.toml
    ├── tauri.conf.json               # Конфиг приложения и Windows NSIS-установщика
    ├── icons/                        # PNG + ICO иконки Supex
    └── src/
        ├── main.rs / lib.rs
        ├── error.rs                  # Единый сериализуемый AppError
        ├── config.rs                 # LauncherPaths, Portable mode, атомарная запись, SystemInfo
        ├── db/mod.rs                 # SQLite WAL + миграции + настройки
        ├── auth/mod.rs               # Offline-аккаунты + UUID v3 (`OfflinePlayer:<name>`)
        ├── java/mod.rs               # Автопоиск JDK/JRE + Adoptium Temurin + Zip Slip защита
        ├── downloader/mod.rs         # Многопоточный загрузчик, ретраи, SHA-1/SHA-256, TaskManager
        ├── versions/mod.rs           # Mojang Piston Meta v2, правила (rules), Maven/classpath дедупликация
        ├── instances/mod.rs          # CRUD инстансов, изоляция директорий, instance.json, playtime
        ├── launcher/mod.rs           # Natives, legacy assets, Log4Shell-защита, запуск, стрим логов
        ├── updater/mod.rs            # Проверка GitHub Releases + скачивание/запуск установщика
        └── commands/mod.rs           # Tauri #[tauri::command] IPC-слой
```

---

## 4. Схема SQLite (v1)

Хранится в `<DataRoot>/supex.db` (WAL mode, `foreign_keys = ON`, таблица `schema_migrations`).
- `settings` (`key`, `value`, `updated_at`) — `app_settings` JSON, `onboarding_completed`.
- `accounts` (`id`, `account_type`, `username`, `uuid`, `yggdrasil_url`, `skin_url`, `skin_model`, `cape_url`, `is_active`, `created_at`, `last_used_at`).
- `instances` (`id`, `name`, `group_name`, `description`, `icon_path`, `mc_version`, `loader_type`, `loader_version`, `java_path`, `min_memory_mb`, `max_memory_mb`, `jvm_args`, `window_width`, `window_height`, `fullscreen`, `account_id`, `playtime_seconds`, `created_at`, `last_played_at`).
- `java_runtimes` (`id`, `path`, `major_version`, `full_version`, `vendor`, `arch`, `is_managed`, `last_verified_at`).
- `launch_history` (`id`, `instance_id`, `account_id`, `started_at`, `ended_at`, `exit_code`).

---

## 5. IPC-команды и события

- **Система и настройки**: `get_app_settings`, `update_app_settings`, `get_system_info`, `open_path_in_explorer`.
- **Аккаунты**: `list_accounts`, `create_offline_account`, `set_active_account`, `delete_account`.
- **Версии Mojang**: `fetch_mc_versions`.
- **Java**: `list_java_runtimes`, `detect_java_runtimes`, `install_adoptium_java`, `get_recommended_java`.
- **Инстансы**: `list_instances`, `get_instance`, `create_instance`, `update_instance`, `delete_instance`.
- **Запуск и задачи**: `launch_instance`, `kill_instance`, `get_running_instances`, `cancel_task`.
- **Обновления и мастер настройки**: `check_for_updates`, `install_update`, `get_onboarding_completed`, `set_onboarding_completed`.
- **События**: `task://progress`, `instance://log`, `instance://status`.

---

## 6. Статус дорожной карты (Roadmap)

- [x] **Фаза 1 — Фундамент и запуск Vanilla + NSIS-установщик + автообновление GitHub Releases + мастер настройки**
- [ ] **Фаза 2 — Полная аутентификация (Microsoft OAuth + Yggdrasil/Authlib-Injector) и 3D-скины (`skinview3d`)**
- [ ] **Фаза 3 — Все модлоадеры (Fabric, Quilt, Forge, NeoForge, LiteLoader, OptiFine) и CAS + Hardlinks**
- [ ] **Фаза 4 — Маркетплейс (Modrinth, CurseForge, FTB, Technic) и модпаки**
- [ ] **Фаза 5 — Миры, датапаки, серверы, скриншоты, Quick Play и диагностика крашей (`mclo.gs`)**
- [ ] **Фаза 6 — P2P LAN, Discord RPC, темы/кастомизация, зеркала/прокси, портативный режим**

---

## 7. Журнал важных решений

- **2026-12-30**: Инициализирован проект **Supex** (Tauri v2 + Rust + React 19 + TypeScript + Tailwind v4 + SQLite).
- **2026-12-31**: Привязан GitHub-репозиторий `tamrazcode/supexlauncher`. Добавлены модуль автообновления из GitHub Releases (`updater/mod.rs` + `UpdateBanner`), мастер первичной настройки (`SetupWizardModal`), конфигурация Windows NSIS-установщика (`tauri.conf.json`) и CI-воркфлоу `.github/workflows/release.yml`.
