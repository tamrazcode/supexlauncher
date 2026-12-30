export interface InstanceGroup {
  id: string;
  name: string;
  color: string; // "emerald" | "blue" | "violet" | "amber" | "rose" | "cyan" | "zinc"
  icon: string; // preset id or "data:image/..."
  collapsed: boolean;
  instanceIds: string[];
}

export const GROUP_COLORS: { id: string; label: string; hex: string; rgb: string }[] = [
  { id: "emerald", label: "Изумруд", hex: "#10b981", rgb: "16, 185, 129" },
  { id: "blue", label: "Синий", hex: "#3b82f6", rgb: "59, 130, 246" },
  { id: "violet", label: "Фиолетовый", hex: "#8b5cf6", rgb: "139, 92, 246" },
  { id: "amber", label: "Янтарь", hex: "#f59e0b", rgb: "245, 158, 11" },
  { id: "rose", label: "Розовый", hex: "#f43f5e", rgb: "244, 63, 94" },
  { id: "cyan", label: "Бирюзовый", hex: "#06b6d4", rgb: "6, 182, 212" },
  { id: "zinc", label: "Графит", hex: "#a1a1aa", rgb: "161, 161, 170" },
];

export function getGroupColor(colorId: string) {
  return GROUP_COLORS.find((c) => c.id === colorId) ?? GROUP_COLORS[0];
}

const GROUPS_KEY = "supex_instance_groups_v1";
const RAIL_ORDER_KEY = "supex_rail_order_v1";

export function loadGroups(): InstanceGroup[] {
  try {
    const raw = localStorage.getItem(GROUPS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveGroups(groups: InstanceGroup[]) {
  localStorage.setItem(GROUPS_KEY, JSON.stringify(groups));
}

export function loadRailOrder(): string[] {
  try {
    const raw = localStorage.getItem(RAIL_ORDER_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveRailOrder(order: string[]) {
  localStorage.setItem(RAIL_ORDER_KEY, JSON.stringify(order));
}
