import { create } from "zustand";
import type {
  InstanceLogEvent,
  InstanceStatusEvent,
  TaskProgressEvent,
} from "../lib/types";

export type PageId =
  | "instances"
  | "instance-detail"
  | "marketplace"
  | "lan"
  | "accounts"
  | "settings";

export type DetailTabId =
  | "overview"
  | "mods"
  | "resourcepacks"
  | "shaderpacks"
  | "worlds"
  | "screenshots"
  | "configs"
  | "console"
  | "settings";

const MAX_LOGS_PER_INSTANCE = 8000;

interface AppStore {
  page: PageId;
  selectedInstanceId: string | null;
  detailTab: DetailTabId;
  createModalOpen: boolean;
  locale: "ru" | "en";
  tasks: Record<string, TaskProgressEvent>;
  statuses: Record<string, InstanceStatusEvent>;
  logs: Record<string, InstanceLogEvent[]>;
  toast: { type: "error" | "success" | "info"; text: string } | null;

  setPage: (page: PageId) => void;
  openInstance: (id: string, tab?: DetailTabId) => void;
  setDetailTab: (tab: DetailTabId) => void;
  setCreateModalOpen: (open: boolean) => void;
  setLocale: (locale: "ru" | "en") => void;
  upsertTask: (evt: TaskProgressEvent) => void;
  dismissTask: (taskId: string) => void;
  setInstanceStatus: (evt: InstanceStatusEvent) => void;
  appendLog: (evt: InstanceLogEvent) => void;
  clearLogs: (instanceId: string) => void;
  showToast: (type: "error" | "success" | "info", text: string) => void;
  clearToast: () => void;
}

export const useAppStore = create<AppStore>((set) => ({
  page: "instances",
  selectedInstanceId: null,
  detailTab: "overview",
  createModalOpen: false,
  locale: "ru",
  tasks: {},
  statuses: {},
  logs: {},
  toast: null,

  setPage: (page) => set({ page }),
  openInstance: (id, tab = "overview") =>
    set({ page: "instance-detail", selectedInstanceId: id, detailTab: tab }),
  setDetailTab: (detailTab) => set({ detailTab }),
  setCreateModalOpen: (createModalOpen) => set({ createModalOpen }),
  setLocale: (locale) => set({ locale }),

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
    set((state) => ({
      statuses: { ...state.statuses, [evt.instanceId]: evt },
    })),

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

  showToast: (type, text) => set({ toast: { type, text } }),
  clearToast: () => set({ toast: null }),
}));
