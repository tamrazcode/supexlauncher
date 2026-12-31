export interface CategoryDef {
  id: string;
  label: string;
  /** Modrinth groups filters by tag header (categories / features / resolutions / performance impact). */
  group?: string;
}

const MOD_CATEGORIES: CategoryDef[] = [
  { id: "adventure", label: "Приключения" },
  { id: "cursed", label: "Проклятое" },
  { id: "decoration", label: "Декорации" },
  { id: "economy", label: "Экономика" },
  { id: "equipment", label: "Снаряжение" },
  { id: "food", label: "Еда" },
  { id: "game-mechanics", label: "Механики" },
  { id: "library", label: "Библиотеки" },
  { id: "magic", label: "Магия" },
  { id: "management", label: "Управление" },
  { id: "minigame", label: "Мини-игры" },
  { id: "mobs", label: "Мобы" },
  { id: "optimization", label: "Оптимизация" },
  { id: "social", label: "Социальное" },
  { id: "storage", label: "Хранение" },
  { id: "technology", label: "Технологии" },
  { id: "transportation", label: "Транспорт" },
  { id: "utility", label: "Утилиты" },
  { id: "worldgen", label: "Генерация мира" },
];

export const MODRINTH_CATEGORIES_BY_TYPE: Record<string, CategoryDef[]> = {
  mod: MOD_CATEGORIES,
  datapack: MOD_CATEGORIES,
  modpack: [
    { id: "adventure", label: "Приключения" },
    { id: "challenging", label: "Высокая сложность" },
    { id: "combat", label: "Бой" },
    { id: "kitchen-sink", label: "Всё сразу" },
    { id: "lightweight", label: "Малый размер" },
    { id: "magic", label: "Магия" },
    { id: "multiplayer", label: "Сетевая игра" },
    { id: "optimization", label: "Оптимизация" },
    { id: "quests", label: "Квесты" },
    { id: "technology", label: "Технологии" },
  ],
  resourcepack: [
    { id: "combat", label: "Бой", group: "Категории" },
    { id: "cursed", label: "Проклятое", group: "Категории" },
    { id: "decoration", label: "Декорации", group: "Категории" },
    { id: "modded", label: "Для модов", group: "Категории" },
    { id: "realistic", label: "Реалистичное", group: "Категории" },
    { id: "simplistic", label: "Минимализм", group: "Категории" },
    { id: "themed", label: "Тематическое", group: "Категории" },
    { id: "tweaks", label: "Твики", group: "Категории" },
    { id: "utility", label: "Утилиты", group: "Категории" },
    { id: "vanilla-like", label: "Как ванилла", group: "Категории" },
    { id: "audio", label: "Звуки", group: "Особенности" },
    { id: "blocks", label: "Блоки", group: "Особенности" },
    { id: "core-shaders", label: "Core-шейдеры", group: "Особенности" },
    { id: "entities", label: "Сущности", group: "Особенности" },
    { id: "environment", label: "Окружение", group: "Особенности" },
    { id: "equipment", label: "Снаряжение", group: "Особенности" },
    { id: "fonts", label: "Шрифты", group: "Особенности" },
    { id: "gui", label: "Интерфейс", group: "Особенности" },
    { id: "items", label: "Предметы", group: "Особенности" },
    { id: "locale", label: "Локализация", group: "Особенности" },
    { id: "models", label: "Модели", group: "Особенности" },
    { id: "8x-", label: "8x и меньше", group: "Разрешение" },
    { id: "16x", label: "16x", group: "Разрешение" },
    { id: "32x", label: "32x", group: "Разрешение" },
    { id: "48x", label: "48x", group: "Разрешение" },
    { id: "64x", label: "64x", group: "Разрешение" },
    { id: "128x", label: "128x", group: "Разрешение" },
    { id: "256x", label: "256x", group: "Разрешение" },
    { id: "512x+", label: "512x и больше", group: "Разрешение" },
  ],
  shader: [
    { id: "cartoon", label: "Мультяшные", group: "Категории" },
    { id: "cursed", label: "Проклятое", group: "Категории" },
    { id: "fantasy", label: "Фэнтези", group: "Категории" },
    { id: "realistic", label: "Реалистичные", group: "Категории" },
    { id: "semi-realistic", label: "Полуреалистичные", group: "Категории" },
    { id: "vanilla-like", label: "Как ванилла", group: "Категории" },
    { id: "atmosphere", label: "Атмосфера", group: "Особенности" },
    { id: "bloom", label: "Свечение", group: "Особенности" },
    { id: "colored-lighting", label: "Цветное освещение", group: "Особенности" },
    { id: "foliage", label: "Листва", group: "Особенности" },
    { id: "path-tracing", label: "Path tracing", group: "Особенности" },
    { id: "pbr", label: "PBR", group: "Особенности" },
    { id: "reflections", label: "Отражения", group: "Особенности" },
    { id: "shadows", label: "Тени", group: "Особенности" },
    { id: "potato", label: "Картошка", group: "Производительность" },
    { id: "low", label: "Низкие требования", group: "Производительность" },
    { id: "medium", label: "Средние требования", group: "Производительность" },
    { id: "high", label: "Высокие требования", group: "Производительность" },
    { id: "screenshot", label: "Только для скриншотов", group: "Производительность" },
  ],
};

export function getCategoriesForType(projectType: string): CategoryDef[] {
  return MODRINTH_CATEGORIES_BY_TYPE[projectType] ?? MOD_CATEGORIES;
}

/** Groups category chips the same way Modrinth does (categories, features, resolution…). */
export function groupCategories(defs: CategoryDef[]): [string, CategoryDef[]][] {
  const groups = new Map<string, CategoryDef[]>();
  for (const def of defs) {
    const key = def.group ?? "Категории";
    const list = groups.get(key);
    if (list) list.push(def);
    else groups.set(key, [def]);
  }
  return Array.from(groups.entries());
}

export const SORT_OPTIONS = [
  { value: "relevance", label: "По релевантности" },
  { value: "downloads", label: "По загрузкам" },
  { value: "follows", label: "По подписчикам" },
  { value: "updated", label: "Недавно обновлённые" },
  { value: "newest", label: "Новые" },
];
