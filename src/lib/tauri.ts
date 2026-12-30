import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  Account,
  AppSettings,
  BackendError,
  CreateInstanceRequest,
  CreateOfflineAccountRequest,
  Instance,
  InstanceLogEvent,
  InstanceStatusEvent,
  JavaRuntime,
  SystemInfo,
  TaskProgressEvent,
  UpdateInfo,
  UpdateInstanceRequest,
  VersionManifestV2,
} from "./types";

export function formatError(err: unknown): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object" && "message" in err) {
    return String((err as BackendError).message);
  }
  return "Неизвестная ошибка";
}

export const api = {
  // System & Settings
  getAppSettings: () => invoke<AppSettings>("get_app_settings"),
  updateAppSettings: (settings: AppSettings) =>
    invoke<AppSettings>("update_app_settings", { settings }),
  getSystemInfo: () => invoke<SystemInfo>("get_system_info"),
  openPathInExplorer: (path: string) => invoke<void>("open_path_in_explorer", { path }),

  // Accounts
  listAccounts: () => invoke<Account[]>("list_accounts"),
  createOfflineAccount: (request: CreateOfflineAccountRequest) =>
    invoke<Account>("create_offline_account", { request }),
  setActiveAccount: (id: string) => invoke<Account>("set_active_account", { id }),
  deleteAccount: (id: string) => invoke<void>("delete_account", { id }),

  // Versions
  fetchMcVersions: (forceRefresh = false) =>
    invoke<VersionManifestV2>("fetch_mc_versions", { forceRefresh }),

  // Java
  listJavaRuntimes: () => invoke<JavaRuntime[]>("list_java_runtimes"),
  detectJavaRuntimes: () => invoke<JavaRuntime[]>("detect_java_runtimes"),
  installAdoptiumJava: (majorVersion: number) =>
    invoke<JavaRuntime>("install_adoptium_java", { majorVersion }),
  getRecommendedJava: (mcVersion: string) =>
    invoke<number>("get_recommended_java", { mcVersion }),

  // Instances
  listInstances: () => invoke<Instance[]>("list_instances"),
  getInstance: (id: string) => invoke<Instance | null>("get_instance", { id }),
  createInstance: (request: CreateInstanceRequest) =>
    invoke<Instance>("create_instance", { request }),
  updateInstance: (request: UpdateInstanceRequest) =>
    invoke<Instance>("update_instance", { request }),
  deleteInstance: (id: string) => invoke<void>("delete_instance", { id }),

  // Launch & Tasks
  launchInstance: (instanceId: string, accountId?: string | null) =>
    invoke<void>("launch_instance", { instanceId, accountId: accountId ?? null }),
  killInstance: (instanceId: string) => invoke<void>("kill_instance", { instanceId }),
  getRunningInstances: () => invoke<string[]>("get_running_instances"),
  cancelTask: (taskId: string) => invoke<boolean>("cancel_task", { taskId }),

  // Auto-Updater & Onboarding
  checkForUpdates: () => invoke<UpdateInfo>("check_for_updates"),
  installUpdate: (info: UpdateInfo) => invoke<string>("install_update", { info }),
  getOnboardingCompleted: () => invoke<boolean>("get_onboarding_completed"),
  setOnboardingCompleted: (completed: boolean) =>
    invoke<void>("set_onboarding_completed", { completed }),
};

export const events = {
  onTaskProgress: (handler: (e: TaskProgressEvent) => void): Promise<UnlistenFn> =>
    listen<TaskProgressEvent>("task://progress", (ev) => handler(ev.payload)),
  onInstanceLog: (handler: (e: InstanceLogEvent) => void): Promise<UnlistenFn> =>
    listen<InstanceLogEvent>("instance://log", (ev) => handler(ev.payload)),
  onInstanceStatus: (handler: (e: InstanceStatusEvent) => void): Promise<UnlistenFn> =>
    listen<InstanceStatusEvent>("instance://status", (ev) => handler(ev.payload)),
};
