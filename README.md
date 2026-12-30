# Supex

Кроссплатформенный лаунчер для Minecraft на базе Tauri v2 (Rust) и React 19 (TypeScript).

## Скачать

Актуальные сборки находятся в [Releases](https://github.com/tamrazcode/supexlauncher/releases/latest):

- `Supex-Setup.exe` — установщик (выбор папки, проверка Java, ярлыки в системе).
- `supex.exe` — бинарный файл лаунчера. Если положить рядом пустой файл `portable.txt`, данные будут храниться в папке `supex-data` рядом с `.exe`.

Новые версии лаунчер проверяет через GitHub Releases и предлагает установить прямо из интерфейса.

## Возможности

- **Аккаунты**: Microsoft (OAuth 2.0 → Xbox Live → XSTS → Minecraft Services, токены хранятся в системном Credential Manager / Keychain), оффлайн-профили (UUID v3 или свой UUID), Yggdrasil / Authlib-Injector (Ely.by, LittleSkin и кастомные серверы).
- **Скины и плащи**: 3D-просмотр (`skinview3d`), загрузка PNG-скина (Classic / Slim), выбор плаща Microsoft.
- **Инстансы и загрузчики**: изолированные директории сборок, поддержка Vanilla, Fabric, Quilt, Forge (включая processors), NeoForge и LiteLoader.
- **Хранилище**: общий пул ресурсов (CAS по SHA-1) с жёсткими ссылками (hardlinks) и сборщик мусора (GC) в настройках.
- **Java**: автопоиск установленных JDK/JRE в системе и скачивание Eclipse Adoptium Temurin (8, 17, 21) с проверкой SHA-256.
- **Контент**: поиск и установка модов, ресурспаков и шейдеров с Modrinth и CurseForge с рекурсивной подгрузкой зависимостей, массовое обновление модов по SHA-1, импорт и экспорт `.mrpack`.
- **Миры и диагностика**: бэкапы миров в ZIP, просмотр скриншотов, редактор `config/` и `options.txt`, живая консоль логов, базовый разбор крашей, выгрузка очищенных логов на `mclo.gs`, SLP-пинг серверов и обнаружение/анонс LAN-миров (`224.0.2.60:4445`).

## Сборка из исходников

Нужны Node.js 22+, `pnpm` и Rust (`stable`).

```bash
pnpm install
pnpm tauri dev
```

Релизная сборка лаунчера и установщика:

```bash
pnpm build
cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml
cargo build --release --features custom-protocol --manifest-path installer/src-tauri/Cargo.toml
```

Тесты бэкенда:

```bash
cargo test --manifest-path src-tauri/Cargo.toml
```

## Структура

- `src/` — интерфейс (React 19, TypeScript, Tailwind CSS v4)
- `src-tauri/` — бэкенд на Rust (авторизация, версии, модлоадеры, загрузчик, CAS, маркетплейс, запуск, обновления)
- `installer/` — установщик `Supex-Setup.exe`
- `.github/workflows/release.yml` — сборка релизов по тегу `v*`
