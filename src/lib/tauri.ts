import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  Account,
  AppSettings,
  AuthStatus,
  BackendError,
  CrashAnalysis,
  CreateInstanceRequest,
  CreateOfflineAccountRequest,
  DeviceCodeInfo,
  GcReport,
  InstalledResource,
  Instance,
  InstanceLogEvent,
  InstanceStatusEvent,
  JavaRuntime,
  LanWorldAnnouncement,
  LoaderVersionInfo,
  MarketplaceProjectDetails,
  MarketplaceSearchResponse,
  MarketplaceVersion,
  McLogsUploadResult,
  McProfile,
  ModUpdateItem,
  ModUpdateReport,
  ModrinthHashProject,
  ResourceKind,
  ScreenshotInfo,
  ServerPingResult,
  StorageBreakdown,
  SystemInfo,
  TaskProgressEvent,
  UpdateInfo,
  UpdateInstanceRequest,
  VersionManifestV2,
  WorldInfo,
  YggdrasilLoginResult,
  YggdrasilProfile,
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
  getStorageBreakdown: () => invoke<StorageBreakdown>("get_storage_breakdown"),
  setAppAccentIcon: (accentColor: string) =>
    invoke<void>("set_app_accent_icon", { accentColor }),
  saveBackgroundImage: (dataUrl: string) =>
    invoke<string>("save_background_image", { dataUrl }),
  loadLocalImageDataUrl: (path: string) =>
    invoke<string | null>("load_local_image_data_url", { path }),
  openPathInExplorer: (path: string) => invoke<void>("open_path_in_explorer", { path }),
  openExternalUrl: (url: string) => invoke<void>("open_external_url", { url }),

  // Accounts
  listAccounts: () => invoke<Account[]>("list_accounts"),
  createOfflineAccount: (request: CreateOfflineAccountRequest) =>
    invoke<Account>("create_offline_account", { request }),
  setActiveAccount: (id: string) => invoke<Account>("set_active_account", { id }),
  deleteAccount: (id: string) => invoke<void>("delete_account", { id }),
  getAuthStatuses: () => invoke<AuthStatus[]>("get_auth_statuses"),
  refreshMicrosoftTokens: (force = true) =>
    invoke<AuthStatus[]>("refresh_microsoft_tokens", { force }),
  msStartDeviceCode: () => invoke<DeviceCodeInfo>("ms_start_device_code"),
  msPollDeviceCode: (deviceCode: string) =>
    invoke<Account | null>("ms_poll_device_code", { deviceCode }),
  yggdrasilLogin: (apiUrl: string, username: string, password: string) =>
    invoke<YggdrasilLoginResult>("yggdrasil_login", { apiUrl, username, password }),
  yggdrasilSaveProfile: (
    apiUrl: string,
    profile: YggdrasilProfile,
    accessToken: string,
    clientToken: string
  ) =>
    invoke<Account>("yggdrasil_save_profile", {
      apiUrl,
      profile,
      accessToken,
      clientToken,
    }),
  getMicrosoftProfileDetails: (accountId: string) =>
    invoke<McProfile>("get_microsoft_profile_details", { accountId }),
  uploadMicrosoftSkin: (accountId: string, pngBase64: string, variant: string) =>
    invoke<Account>("upload_microsoft_skin", { accountId, pngBase64, variant }),
  setMicrosoftCape: (accountId: string, capeId: string | null) =>
    invoke<Account>("set_microsoft_cape", { accountId, capeId }),
  setOfflineSkin: (accountId: string, skinDataUrl: string | null, skinModel: string) =>
    invoke<Account>("set_offline_skin", { accountId, skinDataUrl, skinModel }),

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
  setInstanceIcon: (instanceId: string, iconValue: string | null) =>
    invoke<Instance>("set_instance_icon", { instanceId, iconValue }),
  cloneInstance: (
    id: string,
    newName: string,
    copyWorlds: boolean,
    copyConfigs: boolean
  ) =>
    invoke<Instance>("clone_instance", { id, newName, copyWorlds, copyConfigs }),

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

  // Phase 3: Modloaders & CAS Storage
  fetchLoaderVersions: (loaderType: string, mcVersion: string) =>
    invoke<LoaderVersionInfo[]>("fetch_loader_versions", { loaderType, mcVersion }),
  listInstanceResources: (instanceId: string, kind: ResourceKind) =>
    invoke<InstalledResource[]>("list_instance_resources", { instanceId, kind }),
  listWorldResources: (
    instanceId: string,
    worldFolder: string,
    kind: ResourceKind
  ) =>
    invoke<InstalledResource[]>("list_world_resources", {
      instanceId,
      worldFolder,
      kind,
    }),
  importInstanceResource: (
    instanceId: string,
    filePath: string,
    kind?: ResourceKind | null
  ) => invoke<InstalledResource>("import_instance_resource", { instanceId, filePath, kind: kind ?? null }),
  toggleResourceEnabled: (path: string) =>
    invoke<string>("toggle_resource_enabled", { path }),
  deleteInstanceResource: (path: string) =>
    invoke<void>("delete_instance_resource", { path }),
  runStorageGc: () => invoke<GcReport>("run_storage_gc"),

  // Phase 4: Marketplace & Modpacks
  marketplaceSearch: (params: {
    source: string;
    query: string;
    projectType: string;
    mcVersion?: string | null;
    loader?: string | null;
    categories?: string[] | null;
    sort?: string | null;
    offset?: number;
    limit?: number;
    curseforgeApiKey?: string | null;
  }) => invoke<MarketplaceSearchResponse>("marketplace_search", params),
  lookupModrinthByHashes: (hashes: string[]) =>
    invoke<Record<string, ModrinthHashProject>>("lookup_modrinth_by_hashes", {
      hashes,
    }),
  marketplaceGetVersions: (
    projectId: string,
    mcVersion?: string | null,
    loader?: string | null
  ) =>
    invoke<MarketplaceVersion[]>("marketplace_get_versions", {
      projectId,
      mcVersion: mcVersion ?? null,
      loader: loader ?? null,
    }),
  marketplaceGetProjectDetails: (
    source: string,
    projectId: string,
    curseforgeApiKey?: string | null
  ) =>
    invoke<MarketplaceProjectDetails>("marketplace_get_project_details", {
      source,
      projectId,
      curseforgeApiKey: curseforgeApiKey ?? null,
    }),
  marketplaceInstallModpack: (params: {
    source: string;
    projectId: string;
    versionId?: string | null;
    nameOverride?: string | null;
    iconUrl?: string | null;
  }) =>
    invoke<Instance>("marketplace_install_modpack", {
      source: params.source,
      projectId: params.projectId,
      versionId: params.versionId ?? null,
      nameOverride: params.nameOverride ?? null,
      iconUrl: params.iconUrl ?? null,
    }),
  marketplaceInstallProject: (
    instanceId: string,
    projectId: string,
    versionId: string | null,
    kind: ResourceKind,
    worldFolder?: string | null
  ) =>
    invoke<string[]>("marketplace_install_project", {
      instanceId,
      projectId,
      versionId,
      kind,
      worldFolder: worldFolder ?? null,
    }),
  checkInstanceModUpdates: (instanceId: string) =>
    invoke<ModUpdateItem[]>("check_instance_mod_updates", { instanceId }),
  updateInstanceMods: (instanceId: string) =>
    invoke<ModUpdateReport>("update_instance_mods", { instanceId }),
  installModpackMrpack: (mrpackPath: string, nameOverride?: string | null) =>
    invoke<Instance>("install_modpack_mrpack", {
      mrpackPath,
      nameOverride: nameOverride ?? null,
    }),
  exportModpackMrpack: (instanceId: string, destPath: string) =>
    invoke<string>("export_modpack_mrpack", { instanceId, destPath }),

  // Phase 5: Worlds, Servers, Screenshots, Configs & Diagnostics
  listInstanceWorlds: (instanceId: string) =>
    invoke<WorldInfo[]>("list_instance_worlds", { instanceId }),
  backupInstanceWorld: (instanceId: string, folderName: string) =>
    invoke<string>("backup_instance_world", { instanceId, folderName }),
  deleteInstanceWorld: (instanceId: string, folderName: string) =>
    invoke<void>("delete_instance_world", { instanceId, folderName }),
  listInstanceScreenshots: (instanceId: string) =>
    invoke<ScreenshotInfo[]>("list_instance_screenshots", { instanceId }),
  readInstanceOptions: (instanceId: string) =>
    invoke<Record<string, string>>("read_instance_options", { instanceId }),
  writeInstanceOptions: (instanceId: string, options: Record<string, string>) =>
    invoke<void>("write_instance_options", { instanceId, options }),
  listInstanceConfigs: (instanceId: string) =>
    invoke<string[]>("list_instance_configs", { instanceId }),
  readInstanceConfig: (instanceId: string, relPath: string) =>
    invoke<string>("read_instance_config", { instanceId, relPath }),
  writeInstanceConfig: (instanceId: string, relPath: string, content: string) =>
    invoke<void>("write_instance_config", { instanceId, relPath, content }),
  pingMcServer: (address: string) =>
    invoke<ServerPingResult>("ping_mc_server", { address }),
  analyzeCrashLog: (logText: string) =>
    invoke<CrashAnalysis>("analyze_crash_log", { logText }),
  uploadLogToMclogs: (logText: string) =>
    invoke<McLogsUploadResult>("upload_log_to_mclogs", { logText }),

  // Phase 6: P2P LAN
  discoverLanWorlds: (timeoutMs = 2000) =>
    invoke<LanWorldAnnouncement[]>("discover_lan_worlds", { timeoutMs }),
  broadcastLanWorld: (motd: string, port: number) =>
    invoke<void>("broadcast_lan_world", { motd, port }),
};

export const events = {
  onTaskProgress: (handler: (e: TaskProgressEvent) => void): Promise<UnlistenFn> =>
    listen<TaskProgressEvent>("task://progress", (ev) => handler(ev.payload)),
  onInstanceLog: (handler: (e: InstanceLogEvent) => void): Promise<UnlistenFn> =>
    listen<InstanceLogEvent>("instance://log", (ev) => handler(ev.payload)),
  onInstanceStatus: (handler: (e: InstanceStatusEvent) => void): Promise<UnlistenFn> =>
    listen<InstanceStatusEvent>("instance://status", (ev) => handler(ev.payload)),
  onAuthStatus: (handler: (e: AuthStatus[]) => void): Promise<UnlistenFn> =>
    listen<AuthStatus[]>("auth://token-status", (ev) => handler(ev.payload)),
};
