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
- **CI/CD и публикация релизов**: Всегда собирать релизные бинарники локально (`pnpm build`, `cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml` и `installer/src-tauri/Cargo.toml`) и заливать `Supex-Setup.exe` + `supex.exe` в GitHub Releases через `gh release`. `.github/workflows/release.yml` остаётся как резервный workflow.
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
│   ├── i18n/index.ts                 # RU / EN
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

---

## 5. Журнал важных решений

- **2026-12-30**: Инициализирован проект **Supex** (Tauri v2 + Rust + React 19 + TS + Tailwind v4 + SQLite), реализована Фаза 1.
- **2026-12-31**: Подключён GitHub-репозиторий `tamrazcode/supexlauncher`. Реализован кастомный безрамочный тёмный установщик `installer/` (`Supex-Setup.exe`), полная Фаза 2 (Microsoft App ID `052bbcf4-5c9a-4fed-9045-3585a5fa9a14`, Keyring с чанкированием для Windows 2560-byte limit, Yggdrasil/Authlib-Injector, 3D `skinview3d`), Фаза 3 (Fabric/Quilt/Forge/NeoForge/LiteLoader + CAS/Hardlinks + GC), Фаза 4 (Modrinth/CurseForge + автозависимости + массовое обновление + `.mrpack`), Фаза 5 (Миры/Бэкапы/Скриншоты/Конфиги/SLP-пинг/Диагностика/`mclo.gs`) и Фаза 6 (LAN discovery/broadcast + CI/CD релизов).
- **2026-12-31 (v0.3.0)**: Реализован этап `PROMPT_NEXT_PHASE.md`: единая дизайн-система без нативных `<select>` и `confirm()` (`ToastContainer` с авто-исчезновением и pause-on-hover, `CustomSelect`, `ConfirmModal`, `Tooltip`, `Switch`); сворачиваемый сайдбар с аккаунтом наверху и `PlayerHeadAvatar` (canvas-рендер головы скина с 2-м слоем); Маркетплейс 2.0 с внутренней страницей каждого проекта (`MarketplaceProjectPage`, описание, галерея с лайтбоксом, версии) и установкой модпаков в 1 клик (`marketplace_install_modpack`); аватарки инстансов (`InstanceIconPicker`, пресеты + загрузка PNG); подробные глобальные настройки XMCL-уровня (темы, акцентные цвета, фон с blur/dim, JVM-пресеты, зеркала/прокси, разбивка хранилища) и расширенные настройки инстанса (миграция SQLite v2, смена версии/лоадера, клонирование, Quick Play, хуки); бесшовное автообновление (фоновая проверка каждые 20 мин + авто-замена `supex.exe` и перезапуск в 1 клик); исправлено открытие внешних ссылок в браузере Windows (`open_external_url`) и чанкирование токенов Microsoft в Windows Credential Manager (`secrets.rs`).
