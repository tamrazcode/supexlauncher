import { create } from "zustand";
import type { Locale } from "../i18n";
import type {
  InstanceLogEvent,
  InstanceStatusEvent,
  TaskProgressEvent,
} from "../lib/types";

export type PageId =
  | "home"
  | "instances"
  | "instance-detail"
  | "marketplace"
  | "marketplace-project"
  | "lan"
  | "screenshots"
  | "accounts"
  | "settings";

export type DetailTabId =
  | "overview"
  | "mods"
  | "resourcepacks"
  | "shaderpacks"
  | "datapacks"
  | "worlds"
  | "screenshots"
  | "configs"
  | "console"
  | "settings";

export type ToastType = "error" | "success" | "info" | "warning" | "progress";

export interface ToastItem {
  id: string;
  type: ToastType;
  title: string;
  description?: string;
  durationMs: number;
  createdAt: number;
  action?: {
    label: string;
    onClick: () => void;
  };
}

export interface MarketplaceSelection {
  source: "modrinth" | "curseforge";
  projectId: string;
  projectType: string;
  returnToInstanceId?: string | null;
  returnToTab?: DetailTabId;
}

export interface MarketplacePreset {
  instanceId: string;
  projectType: string;
}

const MAX_LOGS_PER_INSTANCE = 8000;

interface AppStore {
  page: PageId;
  selectedInstanceId: string | null;
  selectedProject: MarketplaceSelection | null;
  projectHistory: MarketplaceSelection[];
  marketplacePreset: MarketplacePreset | null;
  marketplaceTargetInstanceId: string;
  marketplaceTargetWorld: string;
  detailTab: DetailTabId;
  createModalOpen: boolean;
  locale: Locale;
  sidebarCollapsed: boolean;
  tasks: Record<string, TaskProgressEvent>;
  statuses: Record<string, InstanceStatusEvent>;
  statusesByAccount: Record<string, Record<string, InstanceStatusEvent>>;
  logs: Record<string, InstanceLogEvent[]>;
  toasts: ToastItem[];
  notificationHistory: ToastItem[];

  setPage: (page: PageId) => void;
  openInstance: (id: string, tab?: DetailTabId) => void;
  openMarketplaceProject: (sel: MarketplaceSelection) => void;
  goBackMarketplaceProject: () => void;
  openMarketplaceForInstance: (instanceId: string, projectType: string) => void;
  setMarketplaceTargetInstanceId: (instanceId: string) => void;
  setMarketplaceTargetWorld: (world: string) => void;
  clearMarketplacePreset: () => void;
  setDetailTab: (tab: DetailTabId) => void;
  setCreateModalOpen: (open: boolean) => void;
  setLocale: (locale: Locale) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  upsertTask: (evt: TaskProgressEvent) => void;
  dismissTask: (taskId: string) => void;
  setInstanceStatus: (evt: InstanceStatusEvent) => void;
  appendLog: (evt: InstanceLogEvent) => void;
  clearLogs: (instanceId: string) => void;
  pushToast: (toast: Omit<ToastItem, "id" | "createdAt" | "durationMs"> & { durationMs?: number }) => string;
  removeToast: (id: string) => void;
  clearNotificationHistory: () => void;
  /** Backwards-compatible shorthand for quick toast notifications */
  showToast: (type: ToastType, text: string, description?: string) => string;
}

export const useAppStore = create<AppStore>((set) => ({
  page: "home",
  selectedInstanceId: null,
  selectedProject: null,
  projectHistory: [],
  marketplacePreset: null,
  marketplaceTargetInstanceId: "",
  marketplaceTargetWorld: "",
  detailTab: "overview",
  createModalOpen: false,
  locale: "en",
  sidebarCollapsed: localStorage.getItem("supex_sidebar_collapsed") === "true",
  tasks: {},
  statuses: {},
  statusesByAccount: {},
  logs: {},
  toasts: [],
  notificationHistory: [],

  setPage: (page) => set({ page }),
  openInstance: (id, tab = "overview") =>
    set({ page: "instance-detail", selectedInstanceId: id, detailTab: tab, projectHistory: [] }),
  openMarketplaceProject: (selectedProject) =>
    set((state) => {
      const pushPrev =
        state.page === "marketplace-project" &&
        state.selectedProject &&
        state.selectedProject.projectId !== selectedProject.projectId;
      return {
        page: "marketplace-project",
        selectedProject,
        projectHistory: pushPrev
          ? [...state.projectHistory.slice(-15), state.selectedProject!]
          : [],
      };
    }),
  goBackMarketplaceProject: () =>
    set((state) => {
      if (state.projectHistory.length > 0) {
        const prev = state.projectHistory[state.projectHistory.length - 1];
        return {
          page: "marketplace-project",
          selectedProject: prev,
          projectHistory: state.projectHistory.slice(0, -1),
        };
      }
      if (state.selectedProject?.returnToInstanceId) {
        return {
          page: "instance-detail",
          selectedInstanceId: state.selectedProject.returnToInstanceId,
          detailTab: state.selectedProject.returnToTab ?? "mods",
          projectHistory: [],
        };
      }
      return { page: "marketplace", projectHistory: [] };
    }),
  openMarketplaceForInstance: (instanceId, projectType) =>
    set({
      page: "marketplace",
      marketplaceTargetInstanceId: instanceId,
      marketplacePreset: { instanceId, projectType },
    }),
  setMarketplaceTargetInstanceId: (marketplaceTargetInstanceId) =>
    set({ marketplaceTargetInstanceId }),
  setMarketplaceTargetWorld: (marketplaceTargetWorld) =>
    set({ marketplaceTargetWorld }),
  clearMarketplacePreset: () => set({ marketplacePreset: null }),
  setDetailTab: (detailTab) => set({ detailTab }),
  setCreateModalOpen: (createModalOpen) => set({ createModalOpen }),
  setLocale: (locale) => set({ locale }),
  setSidebarCollapsed: (sidebarCollapsed) => {
    localStorage.setItem("supex_sidebar_collapsed", String(sidebarCollapsed));
    set({ sidebarCollapsed });
  },

  upsertTask: (evt) =>
    set((state) => ({
      tasks: { ...state.tasks, [evt.taskId]: evt },
    })),

  dismissTask: (taskId) =>
    set((state) => {
      const next = { ...state.tasks };
      delete next[taskId];
      return { tasks: next };
    }),

  setInstanceStatus: (evt) =>
    set((state) => {
      const accKey = evt.accountId || "__global__";
      const prevInst = state.statusesByAccount[evt.instanceId] ?? {};
      return {
        statuses: { ...state.statuses, [evt.instanceId]: evt },
        statusesByAccount: {
          ...state.statusesByAccount,
          [evt.instanceId]: {
            ...prevInst,
            [accKey]: evt,
          },
        },
      };
    }),

  appendLog: (evt) =>
    set((state) => {
      const prev = state.logs[evt.instanceId] ?? [];
      const next =
        prev.length >= MAX_LOGS_PER_INSTANCE
          ? [...prev.slice(prev.length - MAX_LOGS_PER_INSTANCE + 1), evt]
          : [...prev, evt];
      return {
        logs: { ...state.logs, [evt.instanceId]: next },
      };
    }),

  clearLogs: (instanceId) =>
    set((state) => ({
      logs: { ...state.logs, [instanceId]: [] },
    })),

  pushToast: (t) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const durationMs =
      t.durationMs !== undefined
        ? t.durationMs
        : t.type === "error"
          ? 7000
          : t.type === "progress"
            ? 0
            : 4500;
    const item: ToastItem = {
      ...t,
      id,
      durationMs,
      createdAt: Date.now(),
    };
    set((state) => ({
      toasts: [...state.toasts.slice(-6), item],
      notificationHistory: [item, ...state.notificationHistory].slice(0, 50),
    }));
    return id;
  },

  removeToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    })),

  clearNotificationHistory: () => set({ notificationHistory: [] }),

  showToast: (type, text, description) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const durationMs = type === "error" ? 7000 : type === "progress" ? 0 : 4500;
    const item: ToastItem = {
      id,
      type,
      title: text,
      description,
      durationMs,
      createdAt: Date.now(),
    };
    set((state) => ({
      toasts: [...state.toasts.slice(-6), item],
      notificationHistory: [item, ...state.notificationHistory].slice(0, 50),
    }));
    return id;
  },
}));
