# AGENTS.md — Память и правила проекта Supex

Этот файл служит постоянной памятью и техническим руководством по проекту **Supex** (репозиторий: `https://github.com/tamrazcode/supexlauncher`). Обновляй его при завершении каждой фазы, изменении архитектуры, схемы БД, IPC-контрактов или важных проектных решений.

---

## 1. Цель проекта

**Supex** — универсальный кроссплатформенный (Windows, macOS, Linux) лаунчер для Minecraft с полным функционалом уровня **XMCL** + **Prism Launcher**, разработанный полностью с нуля (clean-room, без заимствования чужого кода) строго по спецификации [PROMPT.md](./PROMPT.md).

### Ключевые инженерные принципы
1. **Clean-room**: собственный чистый модульный код.
2. **Производительность**: быстрый старт, отсутствие блокировок UI (всё I/O и хеширование асинхронно в Rust).
3. **Экономия диска**: глобальное хранилище ресурсов (CAS `<DataRoot>/resources/<hh>/<sha1>`) + hardlinks (с fallback на copy) + сборщик мусора (GC).
4. **Безопасность**: токены никогда не попадают в логи и SQLite — хранятся в системном Keychain / Windows Credential Manager (`keyring`), защита от Zip Slip при распаковке архивов/модпаков, проверка SHA-1/SHA-256 хешей, редактирование токенов и путей при выгрузке на `mclo.gs`.
5. **Отказоустойчивость**: атомарная запись файлов (write-to-temp + rename), ретраи загрузок с экспоненциальным backoff, понятные ошибки пользователю.

---

## 2. Стек, репозиторий и установщик

- **GitHub репозиторий**: `https://github.com/tamrazcode/supexlauncher`
- **Microsoft OAuth2 App ID**: `052bbcf4-5c9a-4fed-9045-3585a5fa9a14` (Personal MSA `/consumers`, Device Code Flow + автоматический refresh).
- **Фирменный кастомный установщик**: `installer/` (`supex-setup`, Tauri v2 без стандартных рамок Windows, тёмно-изумрудный дизайн Supex, выбор папки установки, проверка Java 8/17/21, создание ярлыков и регистрация в Windows Uninstall, скачивание/установка `supex.exe`).
- **CI/CD и публикация релизов**: Новая версия — сразу релиз на GitHub, не оставлять только в `main`. Всегда собирать релизные бинарники локально (`pnpm build`, `cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml` и `installer/src-tauri/Cargo.toml`) и сразу заливать `Supex-Setup.exe` + `supex.exe` в GitHub Releases через `gh release` с тегом `vX.Y.Z`. `.github/workflows/release.yml` остаётся как резервный workflow. При бампе версии менять: `package.json`, `src-tauri/Cargo.toml`, `installer/src-tauri/Cargo.toml`, оба `tauri.conf.json` и запись в журнале `AGENTS.md`. Версию в шапку README не добавлять — Юра убрал её оттуда.
- **Локализация**: стандарт — английский язык по умолчанию и первым в списке, русский вторым. Все новые фичи и строки интерфейса сразу переводятся на все поддерживаемые языки (словари в `src/i18n/locales`), русские хардкоды без перевода оставлять нельзя. При добавлении языка/строк обновлять каталог строк (`scripts/i18n/extract.mjs`) и словари (`scripts/i18n/translate.mjs`).
- **Проверка**: агент сам не проверяет приложение и игру (не запускает их ради теста) — результат проверяет Юра. Исключение — только съёмка скриншотов/демо по прямой просьбе, и для этого делать отдельную чистую копию с изолированными данными, а после удалять её целиком, не трогая установку и данные Юры.
- **Автообновление**: `src-tauri/src/updater/mod.rs` проверяет `tamrazcode/supexlauncher/releases/latest`, показывает `UpdateBanner` в UI и скачивает/запускает новую версию в 1 клик.
- **Backend**: **Tauri v2 + Rust** (`tokio`, `reqwest`, `rusqlite` bundled, `keyring`, `serde`, `sha1`, `sha2`, `md-5`, `zip`, `flate2`, `tar`, `uuid`, `thiserror`, `tracing`, `directories`, `sysinfo`, `futures-util`, `chrono`, `regex`, `base64`).
- **Frontend**: **React 19 + TypeScript + Vite 6 + Tailwind CSS v4** (`zustand`, `@tanstack/react-query`, `@tanstack/react-virtual`, `skinview3d`, `lucide-react`, `pnpm`).

---

## 3. Структура проекта

```text
Supex/
├── PROMPT.md / AGENTS.md
├── .github/workflows/release.yml     # Автосборка Supex-Setup.exe + supex.exe и GitHub Releases
├── installer/                        # Фирменный кастомный тёмный установщик Supex-Setup.exe
│   ├── ui/index.html
│   └── src-tauri/src/main.rs
├── src/                              # Frontend (React 19 + TS + Tailwind v4)
│   ├── lib/ (types.ts, tauri.ts)
│   ├── stores/appStore.ts
│   ├── i18n/                         # 13 языков (EN default, RU второй), DOM-переводчик, словари
│   ├── layouts/AppShell.tsx          # Сайдбар, переключатель аккаунтов, UpdateBanner, TaskDrawer
│   ├── components/                   # LogConsole, CreateInstanceModal, SkinViewer3D, TaskDrawer, UpdateBanner, SetupWizardModal
│   └── pages/                        # InstancesPage, InstanceDetailPage, MarketplacePage, LanMultiplayerPage, AccountsPage, SettingsPage
└── src-tauri/src/                    # Backend (Tauri v2 + Rust)
    ├── auth/                         # mod.rs, secrets.rs (Keyring), microsoft.rs (OAuth2/XBL/XSTS/MC/Skins/Capes), yggdrasil.rs (Ely.by/LittleSkin/Authlib-Injector)
    ├── versions/                     # mod.rs (Piston Meta v2, rules, classpath dedup), modloaders.rs (Fabric, Quilt, Forge, NeoForge, LiteLoader)
    ├── storage/mod.rs                # Global CAS + Hardlinks + Mod/Pack metadata indexer + GC
    ├── marketplace/mod.rs            # Modrinth API v2, CurseForge API v1, рекурсивные зависимости, массовое обновление модов, .mrpack install/export
    ├── worlds/mod.rs                 # Миры, ZIP-бэкапы, скриншоты, options.txt, редактор config/, live Minecraft Server List Ping (SLP)
    ├── diagnostics/mod.rs            # Анализатор крашей + безопасная выгрузка логов на mclo.gs
    ├── p2p/mod.rs                    # Обнаружение и трансляция Minecraft LAN-миров (UDP 224.0.2.60:4445)
    ├── java/mod.rs                   # Автопоиск JDK/JRE + Adoptium Temurin + Zip Slip защита
    ├── downloader/mod.rs             # Многопоточный загрузчик, ретраи, SHA-1/SHA-256, TaskManager
    ├── instances/mod.rs              # CRUD инстансов, изоляция директорий, instance.json, playtime
    ├── launcher/mod.rs               # Единый движок запуска Vanilla + Modloaders + Microsoft/Yggdrasil/Offline + стрим логов
    ├── updater/mod.rs                # Автообновление с GitHub Releases
    └── commands/mod.rs               # Полный IPC-слой Tauri
```

---

## 4. Статус дорожной карты (Roadmap)

- [x] **Фаза 1 — Фундамент и запуск Vanilla + автообновление GitHub Releases + мастер настройки**
- [x] **Фаза 2 — Полная аутентификация (Microsoft OAuth2 + Keychain + Yggdrasil/Ely.by/Authlib-Injector) и 3D-скины (`skinview3d`) + фирменный кастомный установщик `Supex-Setup.exe`**
- [x] **Фаза 3 — Все модлоадеры (Fabric, Quilt, Forge, NeoForge, LiteLoader) и глобальное хранилище CAS + Hardlinks + метаданные + GC**
- [x] **Фаза 4 — Маркетплейс (Modrinth + CurseForge), автозависимости, массовое обновление модов и `.mrpack` импорт/экспорт**
- [x] **Фаза 5 — Миры + ZIP-бэкапы, Серверы (live SLP ping), Скриншоты, Редактор конфигов, Анализатор крашей и `mclo.gs`**
- [x] **Фаза 6 — P2P LAN обнаружение/трансляция, RU/EN локализация, портативный режим, автообновление и CI-релиз**
- [x] **Ветка v0.6.x (см. [PROMPT_V06_ROADMAP.md](./PROMPT_V06_ROADMAP.md))** — Фазы A–E реализованы в `v0.6.2`: зависимости модов с иконками и навигацией, `Ctrl+K`, автоязык Windows + 13-язычный установщик, переработанный Личный кабинет + Глобальная библиотека скинов, Скриншот-хаб, Импорт из 6 лаунчеров / CurseForge `.zip` / код `SUPEX1`, Умное клонирование, Снапшоты и откат модов, Умный Mod Bisect по предложению, Quick Play (включая <1.20), Обновление модпака поверх инстанса, P2P-туннель с друзьями (`bore.pub` / `SUPEX-XXXX`) вместо «Серверы и LAN», Discord Rich Presence, Живой монитор RAM/CPU, защита ZGC для Java < 21, Серверные инстансы (Paper/Purpur/Vanilla) + Плагины Modrinth + интерактивная консоль.
- [ ] **Отложено на потом (4.4)** — Кроссплатформенные релизы (macOS `.dmg`, Linux `.AppImage` / `.deb`) в GitHub Actions.

---

## 5. Журнал важных решений

- **2026-12-30**: Инициализирован проект **Supex** (Tauri v2 + Rust + React 19 + TS + Tailwind v4 + SQLite), реализована Фаза 1.
- **2026-12-31**: Подключён GitHub-репозиторий `tamrazcode/supexlauncher`. Реализован кастомный безрамочный тёмный установщик `installer/` (`Supex-Setup.exe`), полная Фаза 2 (Microsoft App ID `052bbcf4-5c9a-4fed-9045-3585a5fa9a14`, Keyring с чанкированием для Windows 2560-byte limit, Yggdrasil/Authlib-Injector, 3D `skinview3d`), Фаза 3 (Fabric/Quilt/Forge/NeoForge/LiteLoader + CAS/Hardlinks + GC), Фаза 4 (Modrinth/CurseForge + автозависимости + массовое обновление + `.mrpack`), Фаза 5 (Миры/Бэкапы/Скриншоты/Конфиги/SLP-пинг/Диагностика/`mclo.gs`) и Фаза 6 (LAN discovery/broadcast + CI/CD релизов).
- **2026-12-31 (v0.3.4)**: Новый фирменный логотип Supex «S» (`public/supex-logo.png` + `src-tauri/icons` + `installer/src-tauri/icons`); системный трей Windows (`tray-icon`) со сворачиванием в скрытые значки и XMCL-меню на ПКМ (Показать/Скрыть, подменю Инстансы, Маркетплейс, LAN, Настройки, Обновления, Папка данных, Перезапуск, Выход); Modrinth-страница проекта (`marked` + `DOMPurify`, картинки/ссылки, правая колонка совместимости/ссылок/авторов/лицензии); XMCL-дашборд на вкладке «Обзор» инстанса (описание модпака, моды, миры, ресурспаки, шейдеры, галерея скриншотов, время игры инстанса); плавная круговая волна смены темы и акцентного цвета (`View Transitions API`); умный блок выбора памяти Java (Не назначено / Автоматически / Вручную + полоса свободной ОЗУ + пресеты); полная переработка светлой темы (`:root.theme-light`); сворачиваемые завершённые задачи в `TaskDrawer` (активна только 1 плашка + пилюля завершённых); полноценный раздел «О программе».
- **2026-12-31 (v0.4.2)**: Маркетплейс: пагинация по 24 (`offset`/`limit`) в магазине сборок и внутриинстансовых магазинах модов/ресурспаков/шейдеров/датапаков, сортировки Modrinth (`relevance`, `downloads`, `follows`, `newest`, `updated`), категории по типам с группами (`src/lib/modrinthCategories.ts`), выбор версии MC (`GameVersionPicker.tsx`), `Pagination.tsx` + хук `usePagination`. Датапаки: вкладка в инстансе с выбором мира, установка в `saves/<мир>/datapacks` (команда `list_world_resources`, параметр `world_folder` у `marketplace_install_project`). На странице проекта у установленной версии — «Установлено», у остальных — «Переустановить»/«Установить»; при переустановке и удалении сносятся все старые копии проекта (`findAllInstalledResources`). Постраничны списки установленного, миров, скриншотов и конфигов в инстансе, кнопка сохранения настроек активна только при несохранённых изменениях. README переписан: логотип, крупные название и версия, рабочие Shields-бейджи; версия в шапке README синхронизирована с релизом. Плагины не добавлялись — для них нужны серверные инстансы.
- **2026-12-31 (v0.5.0)**: Мультиязычность: 13 языков (`en` по умолчанию, `ru` вторым, затем `es`, `de`, `fr`, `it`, `pt-BR`, `pl`, `uk`, `tr`, `zh-CN`, `ja`, `ko`), 662 строки в `src/i18n/locales/*.json`, каталог `src/i18n/source-catalog.json`, скрипты `scripts/i18n/` (extract, translate через clients5.google.com, gen-tray). `src/i18n/domTranslator.ts` переводит весь DOM (текст, шаблоны, placeholder/title/aria-label), `getDict` — совместимость старых ключей; трей-меню локализовано (`src-tauri/src/i18n.rs`, язык на старте). EN — дефолт в Rust и сторе. Исправлены размытые карточки магазина: fallback на `gallery[0]` из поиска Modrinth (`featured_gallery`), без blur-заглушки. Запуск NeoForge/Forge: `-DignoreList=...` дополняется basename ванильного client jar (`with_vanilla_client_in_ignore_list` в `launcher/mod.rs`), 2 новых unit-теста — лечит `ResolutionException` (split package) на всех версиях с ignoreList; `--version` не трогается. README: 4 скриншота из отдельной чистой portable-копии (удалена), раздел языков.
- **2026-12-31 (v0.5.1)**: Иконка: установщик пишет `supex.ico` из `installer/src-tauri/icons/icon.ico` в папку установки, ярлыки и `DisplayIcon`/`UninstallString`-запись ссылаются на `supex.ico` (обход кэша Explorer по `supex.exe`); приложение задаёт `window.set_icon` и иконку трея из `icons/icon.png` при старте. Uninstaller: `installer/uninstaller.ps1` (WinForms, 13 языков по `CurrentUICulture`, `installer/uninstaller-strings.json`) — окно с чекбоксом «Также удалить данные приложения»; удаляет `%LOCALAPPDATA%\supex`, `com.supex.launcher`, `com.supex.installer` и токены `*.com.supex.launcher.tokens` через `cmdkey`; без галочки данные/токены остаются. `UninstallString` — окно, `QuietUninstallString` — `-Quiet` (данные по умолчанию сохраняются), установка удаляет папку отложенным скриптом.
- **2026-12-31 (v0.5.2)**: Single-instance: `tauri-plugin-single-instance = "2"` первым плагином в `lib.rs`; повторный запуск вызывает `unminimize/show/set_focus` для окна `main` уже работающего экземпляра (в т.ч. из трея), новый процесс выходит — второй Supex не открывается.
- **2026-12-31 (v0.6.0)**: Автопродление Microsoft-сессий: `auth::AuthStatus` + реестр статусов в памяти, `refresh_all_microsoft_accounts` (сериализован через tokio Mutex) — при старте и далее каждые 15 минут, сеть только если access-токен истекает в ближайшие 20 минут (старт не форсит refresh; частые перезапуски не тратят запросы). `refresh_microsoft_session` различает `invalid_grant`/consent (→ `reauth_required`) и временные/сетевые ошибки (→ `error`), ротирует refresh-token и обновляет запись через `upsert_microsoft_account`. Умные лимиты: таблица `auth_refresh_state` (migration v3) хранит `last_attempt_at`, `last_success_at`, `failures`, `next_retry_at`, `reauth_required`, `last_error`; ошибки — экспоненциальный backoff 5 мин ×2 до 6 ч, переживает перезапуски; `reauth_required` не повторяется автоматически до нового входа или ручной проверки; ручной `force` имеет кулдаун 60 с, `get_valid_microsoft_token`/`resolve_launch_credentials` тоже уважают reauth/backoff. Событие `auth://token-status` + команды `get_auth_statuses`, `refresh_microsoft_tokens`. UI в `AccountsPage`: панель статусов Microsoft-аккаунтов, «Проверить токены», срок действия, «Войти заново», бейдж «Нужен вход»; в `App.tsx` — подписка на событие, кэш `["auth-statuses"]` и одноразовый warning-тост при `reauth_required`. Есть unit-тесты на backoff и persist состояния. Новые строки переведены на 13 языков.
- **2026-12-31 (v0.6.1)**: Аудит безопасности и стабильности: исправлено отложенное удаление папки в `installer/uninstaller.ps1` (экранирование `` `$i ``), двойное экранирование `QuietUninstallString` и экранирование `version` в `installer/src-tauri/src/main.rs`; устранена инъекция/поломка URL с `&` в `open_external_url` (переход с `cmd /C start` на `rundll32 url.dll,FileProtocolHandler` + парсинг URL), ограничены расширения и размер в `load_local_image_data_url`; добавлена сериализация `refresh_guard` (double-checked locking) в `resolve_launch_credentials` и `get_valid_microsoft_token` против гонки ротации refresh-токена; GC в `storage/mod.rs` теперь учитывает `saves/*/datapacks`; санитизация имени файла и retry `Move-Item` в автообновлении (`updater/mod.rs`); мягкий пропуск битых PNG в `list_screenshots` и полная сборка JSON MOTD (`extra` + очистка `§`) в `ping_minecraft_server`; исправлена утечка async event listeners в `App.tsx`, сброс категорий Modrinth при переключении на CurseForge, инвалидация `auth-statuses` при удалении аккаунта и локализация дат/чисел вместо хардкода `ru-RU`.
- **2026-12-31 (v0.6.10)**: Глубокий независимый аудит и исправления безопасности, стабильности и UI/UX: валидация `instance_id` и containment-проверки путей в `storage`/`worlds`/`instances`/`commands` (запрет arbitrary delete/rename/upload и `explorer /select,` для файлов); Zip Slip защита в Forge/NeoForge (`modloaders.rs`, `versions/mod.rs`), атомарная запись CAS и 2 МБ лимит deflate для `SUPEX1:`; исправлено переключение активного аккаунта при фоновом refresh Microsoft-токенов, очистка осиротевших чанков Keyring, гонка `OnceCell`/таймаут/percent-decode в `offline_skin_server`, фильтрация XSTS-кодов; per-launch папка `natives` для мультиаккаунта, реализация `wrapper_command` и `post_exit_command`, фикс дублирования `instance://status`, `has_custom_resolution`, `ProcessRegistry::kill` и CPU% в `get_stats`; короткое замыкание ошибок в `downloader`, `PRAGMA busy_timeout`, session-ID и `kill_on_drop` в `p2p`, graceful `stop` и защита ZGC/дублей/версии ядра в `servers`, FIFO-воркер в `discord`, безопасный `uninstaller.ps1` (удаление только файлов Supex); во фронтенде исправлены перепутанные аргументы `uploadMicrosoftSkin`, Rules of Hooks и установка серверных плагинов в `MarketplaceProjectPage`, `st === "crashed"` и снэпшот модов в `ModBisectModal`, сброс состояния в `CloneInstanceModal` и при переключении инстансов/проектов, relative links в `RichMarkdown`, `MutationObserver`-шторм в `domTranslator`, светлая тема всех модалок/пилюль/лайтбокса/консоли, иерархия `z-index` (тосты `z-[150]` поверх модалок), клэмпинг `Tooltip`, автопауза `LogConsole`, `SkinViewer3D` visibility pause, переводы на все 13 языков.
- **2026-12-31 (v0.6.11)**: Бесшовная волна смены темы/акцента (`applyThemeWithWave` в `AppShell.tsx`): убран конфликт top-layer `::view-transition` и стыка двух градиентов — единый `requestAnimationFrame`-цикл плавно заливает экран цветом от точки клика и сразу без моргания растворяет заливку из того же центра наружу через `mask-image`; живой поиск с debounce 280 мс (без нажатия Enter) в магазине сборок (`MarketplacePage.tsx`) и магазине модов/плагинов/ресурспаков/шейдеров/датапаков (`InstanceContentStore.tsx`).
- **2027-01-01 (v0.6.12)**: Защита от паники при poisoned mutex в `src-tauri/src/downloader/mod.rs` (`TaskManager` и троттлинг `last_emit` переведены на `unwrap_or_else(|e| e.into_inner())`).
- **2027-01-01 (v0.6.13)**: Дизайн-фикс на главной (`HomePage.tsx` + `index.css`): убраны 2 одинаковые фиолетовые карточки («Скриншот-хаб» переведён на уникальный оттенок `glow-card-rose` для тёмной и светлой темы, «Аккаунты и 3D-скин» остался `glow-card-violet`), выровнена вертикальная база иконок/заголовков карточек (`flex flex-col items-start gap-3`).
- **2027-01-01 (v0.6.15)**: Полировка дизайна (`HomePage.tsx` + `index.css`): единые короткие однострочные подписи с `line-clamp-1` на карточках быстрого доступа, повышенный контраст вторичного текста (`text-zinc-200/90`), спокойный единый hover-эффект иконок (`group-hover:scale-110`), добавлены базовые семантические CSS-токены (`--surface-card`, `--surface-input`, `--text-primary`) для тёмной и светлой тем.
