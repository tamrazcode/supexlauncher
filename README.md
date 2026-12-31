<p align="center">
  <img src="public/supex-logo.png" width="176" alt="Логотип Supex Launcher">
</p>

<h1 align="center">SUPEX LAUNCHER</h1>

<p align="center">
  Универсальный лаунчер Minecraft на Tauri v2, Rust и React 19.<br>
  Модпаки в один клик, изолированные инстансы, Modrinth целиком и без ручной возни с файлами.
</p>

<p align="center">
  <a href="https://github.com/tamrazcode/supexlauncher/releases/latest"><img src="https://img.shields.io/github/v/release/tamrazcode/supexlauncher?style=for-the-badge&label=release&labelColor=0b0c10&color=10b981&logo=github&logoColor=white" alt="Последний релиз"></a>
  <a href="https://github.com/tamrazcode/supexlauncher/releases"><img src="https://img.shields.io/github/downloads/tamrazcode/supexlauncher/total?style=for-the-badge&label=downloads&labelColor=0b0c10&color=10b981&logo=github&logoColor=white" alt="Скачивания"></a>
  <a href="https://github.com/tamrazcode/supexlauncher/stargazers"><img src="https://img.shields.io/github/stars/tamrazcode/supexlauncher?style=for-the-badge&label=stars&labelColor=0b0c10&color=10b981&logo=github&logoColor=white" alt="Звёзды"></a>
  <a href="https://github.com/tamrazcode/supexlauncher/commits/main"><img src="https://img.shields.io/github/last-commit/tamrazcode/supexlauncher?style=for-the-badge&label=last%20commit&labelColor=0b0c10&color=10b981&logo=git&logoColor=white" alt="Последний коммит"></a>
  <a href="https://github.com/tamrazcode/supexlauncher/issues"><img src="https://img.shields.io/github/issues/tamrazcode/supexlauncher?style=for-the-badge&label=issues&labelColor=0b0c10&color=10b981&logo=github&logoColor=white" alt="Issues"></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-Windows-10b981?style=for-the-badge&logo=windows&logoColor=white&labelColor=0b0c10" alt="Windows">
  <img src="https://img.shields.io/badge/Tauri-v2-10b981?style=for-the-badge&logo=tauri&logoColor=white&labelColor=0b0c10" alt="Tauri v2">
  <img src="https://img.shields.io/badge/React-19-10b981?style=for-the-badge&logo=react&logoColor=white&labelColor=0b0c10" alt="React 19">
  <img src="https://img.shields.io/badge/Rust-stable-10b981?style=for-the-badge&logo=rust&logoColor=white&labelColor=0b0c10" alt="Rust">
  <img src="https://img.shields.io/badge/TypeScript-5-10b981?style=for-the-badge&logo=typescript&logoColor=white&labelColor=0b0c10" alt="TypeScript 5">
</p>

<br>

<p align="center">
  <a href="https://github.com/tamrazcode/supexlauncher/releases/latest/download/Supex-Setup.exe"><img src="https://img.shields.io/badge/%D0%A1%D0%BA%D0%B0%D1%87%D0%B0%D1%82%D1%8C-Supex--Setup.exe-10b981?style=for-the-badge&logo=windows&logoColor=white&labelColor=0b0c10" alt="Скачать Supex-Setup.exe"></a>
  <a href="https://github.com/tamrazcode/supexlauncher/releases/latest/download/supex.exe"><img src="https://img.shields.io/badge/%D0%9F%D0%BE%D1%80%D1%82%D0%B0%D1%82%D0%B8%D0%B2%D0%BD%D0%B0%D1%8F-supex.exe-0b0c10?style=for-the-badge&logo=windows&logoColor=white&labelColor=10b981" alt="Скачать портативный supex.exe"></a>
</p>

## Скачать

Актуальная версия лежит в [Releases](https://github.com/tamrazcode/supexlauncher/releases/latest). Для Windows собраны два файла:

- **`Supex-Setup.exe`** — фирменный установщик: выбор папки, проверка Java, ярлыки в «Пуске» и на рабочем столе, запись в список установленных программ Windows.
- **`supex.exe`** — портативная сборка. Положите рядом пустой файл `portable.txt`, и данные будут храниться в папке `supex-data` рядом с лаунчером.

Java можно не ставить заранее — лаунчер сам найдёт подходящую или скачает Adoptium Temurin под нужную версию Minecraft. Новые версии приходят через встроенное автообновление.

## Скриншоты

| Главная | Магазин сборок |
| --- | --- |
| ![Главная](docs/screenshots/home.png) | ![Магазин сборок](docs/screenshots/store.png) |

| Страница сборки (проект) | Страница сборки в инстансе |
| --- | --- |
| ![Страница сборки](docs/screenshots/project.png) | ![Страница сборки в инстансе](docs/screenshots/instance.png) |

## Что умеет

### Маркетплейс

- **Магазин сборок**: поиск по всей базе Modrinth, сортировка по загрузкам, подписчикам, обновлениям и новизне, категории модпаков, выбор загрузчика и версии игры. Выдача грузится страницами по 24 проекта, так что долистать можно до самого конца.
- **Магазины внутри инстанса** для модов, ресурспаков, шейдеров и датапаков: та же пагинация, сортировка и категории Modrinth, разбитые на группы («Категории», «Особенности», «Разрешение», «Производительность»). Версия Minecraft и загрузчик подставляются из инстанса автоматически.
- **Датапаки ставятся в конкретный мир**: вкладка «Датапаки» в инстансе, выбор мира и установка в `saves/<мир>/datapacks`. В список попадают только файлы выбранного мира.
- **Страница проекта** прямо в лаунчере: описание, галерея, все версии с чейнджлогами и статистика. Можно ставить последнюю версию или конкретную, обязательные зависимости подтягиваются сами. В списке версий видно, какая уже установлена, остальные можно переустановить — старые копии при этом удаляются.
- **Модпаки в один клик**: Modrinth `.mrpack` и CurseForge-сборки создают готовый инстанс с нужной версией и загрузчиком. Уже установленные моды, ресурспаки и датапаки определяются в магазине, а включать, выключать и удалять их можно из списка установленных.
- **CurseForge** подключается своим API-ключом в настройках. **Modrinth** работает сразу.

### Аккаунты и скины

- Microsoft OAuth2 (Device Code Flow + автопродление токена), оффлайн-профили, Yggdrasil и Authlib-Injector: Ely.by, LittleSkin и свои серверы.
- Microsoft-сессия поддерживается сама: при запуске и каждые 15 минут лаунчер проверяет токены и обновляет их только когда срок подходит к концу. Частые перезапуски не тратят запросы, ошибки уходят в нарастающую паузу (5 минут → … → 6 часов), а отклонённый refresh-токен не дёргается повторно до нового входа. В разделе «Аккаунты» виден статус сессии и срок действия токена, есть кнопка «Проверить токены»; если Microsoft требует повторный вход, появляется предупреждение, метка «Нужен вход» и кнопка «Войти заново».
- Токены хранятся только в системном хранилище (Windows Credential Manager / Keychain), а не в логах и базе.
- 3D-просмотр скина (`skinview3d`), загрузка PNG-скинов Classic / Slim, выбор плаща.

### Инстансы и запуск

- Изолированная папка у каждого инстанса, свой загрузчик и версия Minecraft: Vanilla, Fabric, Quilt, Forge, NeoForge и LiteLoader.
- Смена версии и загрузчика, клонирование, экспорт в `.mrpack`, быстрый вход в мир или на сервер (Quick Play).
- Логи, консоль, аргументы игры и JVM, команды до запуска и после выхода, Quick Play, настройки окна.
- Аватарки инстансов, группы с перетаскиванием, время в игре.

### Java, память и JVM

- Автопоиск установленных JDK/JRE, установка Adoptium Temurin из интерфейса с проверкой SHA-256.
- Умный выбор памяти: «Автоматически» с учётом свободной ОЗУ или ручные значения.
- Пресеты флагов JVM, включая Aikar, ZGC, Shenandoah и G1GC, плюс глобальные и per-instance настройки.

### Хранилище

- Общий пул ресурсов (CAS по SHA-1) и жёсткие ссылки между инстансами — один и тот же мод не занимает место дважды.
- Сборщик мусора с отчётом, разбивка занятого места по папкам, режим связывания `hardlink` / `symlink` / `copy`.

### Миры, серверы и диагностика

- Список миров с иконками и размером, ZIP-бэкапы, скриншоты с полноэкранным просмотром.
- Редактор `options.txt` и конфигов, живая консоль логов.
- Разбор крашей, безопасная выгрузка логов на `mclo.gs` с вырезанием токенов и путей.
- Проверка серверов по SLP (MOTD, онлайн, пинг) и P2P-обнаружение LAN-миров Minecraft (`224.0.2.60:4445`).

### Интерфейс и обновления

- Тёмная и светлая темы, акцентные цвета, свой фон с размытием и затемнением, плавная волна при смене темы.
- Сворачиваемый сайдбар, кастомные выпадающие списки, модалки и уведомления без нативных `<select>` и `confirm()`.
- Списки установленного в инстансе (моды, ресурспаки, шейдеры, датапаки, миры, скриншоты, конфиги) разбиты на страницы по 24 элемента.
- «Сохранить настройки» подсвечивается только при несохранённых изменениях; в чистом состоянии кнопка неактивна.
- **13 языков интерфейса**. По умолчанию — английский, вторым в списке идёт русский.
- Иконка в системном трее с меню быстрого перехода, автообновление с GitHub Releases.
- Кастомный установщик `Supex-Setup.exe` в том же стиле, без стандартной рамки Windows. При удалении через «Установленные приложения» открывается окно на 13 языках с галочкой «Также удалить данные приложения» (миры, инстансы, моды, настройки и токены входа); без галочки данные остаются на диске.
- Иконка Supex в ярлыках, на панели задач и в трее; при установке кладётся отдельный `supex.ico`, чтобы Windows не держала старую иконку из кэша.
- Повторный запуск не открывает второе окно: уже работающий экземпляр показывается на переднем плане (в том числе из трея), новый процесс сразу выходит.

## Языки

Интерфейс полностью переведён, язык переключается в «Настройках» без перезапуска.

English (default) · Русский · Español · Deutsch · Français · Italiano · Português (Brasil) · Polski · Українська · Türkçe · 简体中文 · 日本語 · 한국어

## Технологии

| Слой | Стек |
| --- | --- |
| Оболочка | Tauri v2, Rust |
| Бэкенд | Tokio, `reqwest`, SQLite (`rusqlite`), `keyring`, `serde`, `zip` / `flate2` / `tar`, `sha1` / `sha2` / `md-5`, `tracing` |
| Фронтенд | React 19, TypeScript 5, Vite 6, Tailwind CSS v4 |
| Состояние и данные | Zustand, TanStack Query, TanStack Virtual |
| Скины и контент | `skinview3d`, `marked`, `DOMPurify`, `lucide-react` |

## Сборка из исходников

Нужны Node.js 22+, `pnpm`, Rust `stable` и системные зависимости Tauri (на Windows — WebView2 и инструменты сборки MSVC).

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

Готовые бинарники лежат в `src-tauri/target/release/` и `installer/src-tauri/target/release/`. Тесты бэкенда:

```bash
cargo test --manifest-path src-tauri/Cargo.toml
```

Проверка типов и сборка фронтенда:

```bash
pnpm exec tsc --noEmit
pnpm build
```

## Структура проекта

- `src/` — интерфейс: React 19, TypeScript, Tailwind CSS v4, Zustand, TanStack Query.
- `src-tauri/src/` — бэкенд на Rust: авторизация, версии и загрузчики, загрузчик файлов, CAS, маркетплейс, миры, запуск игры, обновления.
- `installer/` — исходники фирменного установщика `Supex-Setup.exe`.
- `public/supex-logo.png` — логотип.
- `.github/workflows/release.yml` — резервная сборка релиза по тегу `v*`.

## Обратная связь

Нашли баг или не хватает функции — заводите [Issue](https://github.com/tamrazcode/supexlauncher/issues). Если проблема в игре, приложите версию лаунчера, версию Minecraft, загрузчик и ссылку на лог с `mclo.gs`.

---

<p align="center">
  <sub>Supex не связан с Mojang Studios и Microsoft. Minecraft — торговая марка Mojang Studios.</sub>
</p>
