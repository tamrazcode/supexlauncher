export interface AppSettings {
  dataRoot: string;
  maxConcurrentDownloads: number;
  defaultMinMemoryMb: number;
  defaultMaxMemoryMb: number;
  defaultJavaPath: string | null;
  defaultJvmArgs: string[];
  theme: "dark" | "light" | "system" | string;
  locale: "ru" | "en" | string;
  onLaunchBehavior: "keep" | "minimize" | "hide" | string;
}

export interface SystemInfo {
  os: string;
  arch: string;
  totalMemoryMb: number;
  availableMemoryMb: number;
  dataRoot: string;
  appVersion: string;
}

export type AccountType = "offline" | "microsoft" | "yggdrasil";

export interface Account {
  id: string;
  accountType: AccountType;
  username: string;
  uuid: string;
  yggdrasilUrl: string | null;
  skinUrl: string | null;
  skinModel: string;
  capeUrl: string | null;
  isActive: boolean;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface CreateOfflineAccountRequest {
  username: string;
  customUuid?: string | null;
  allowNonStandardUsername?: boolean;
}

export interface VersionSummary {
  id: string;
  type: "release" | "snapshot" | "old_beta" | "old_alpha" | string;
  url: string;
  time: string;
  releaseTime: string;
  sha1?: string | null;
}

export interface VersionManifestV2 {
  latest: {
    release: string;
    snapshot: string;
  };
  versions: VersionSummary[];
}

export interface JavaRuntime {
  id: string;
  path: string;
  majorVersion: number;
  fullVersion: string;
  vendor: string | null;
  arch: string;
  isManaged: boolean;
  lastVerifiedAt: number;
}

export interface Instance {
  id: string;
  name: string;
  groupName: string | null;
  description: string | null;
  iconPath: string | null;
  mcVersion: string;
  loaderType: string;
  loaderVersion: string | null;
  javaPath: string | null;
  minMemoryMb: number | null;
  maxMemoryMb: number | null;
  jvmArgs: string[];
  windowWidth: number | null;
  windowHeight: number | null;
  fullscreen: boolean;
  accountId: string | null;
  playtimeSeconds: number;
  createdAt: number;
  lastPlayedAt: number | null;
  dirPath: string;
}

export interface CreateInstanceRequest {
  name: string;
  mcVersion: string;
  loaderType?: string;
  loaderVersion?: string | null;
  groupName?: string | null;
  description?: string | null;
  javaPath?: string | null;
  minMemoryMb?: number | null;
  maxMemoryMb?: number | null;
  jvmArgs?: string[];
  windowWidth?: number | null;
  windowHeight?: number | null;
  fullscreen?: boolean;
}

export interface UpdateInstanceRequest {
  id: string;
  name?: string;
  groupName?: string;
  description?: string;
  mcVersion?: string;
  javaPath?: string;
  clearJavaPath?: boolean;
  minMemoryMb?: number;
  maxMemoryMb?: number;
  jvmArgs?: string[];
  windowWidth?: number;
  windowHeight?: number;
  fullscreen?: boolean;
  accountId?: string;
}

export interface TaskProgressEvent {
  taskId: string;
  title: string;
  stage: string;
  current: number;
  total: number;
  bytesDownloaded: number;
  bytesTotal: number;
  speedBps: number;
  status: "running" | "completed" | "failed" | "cancelled" | string;
}

export interface InstanceLogEvent {
  instanceId: string;
  timestamp: number;
  level: "DEBUG" | "INFO" | "WARN" | "ERROR" | "FATAL" | string;
  stream: "stdout" | "stderr" | "launcher" | string;
  line: string;
}

export interface InstanceStatusEvent {
  instanceId: string;
  status: "preparing" | "downloading" | "launching" | "running" | "exited" | "crashed" | string;
  exitCode: number | null;
  message: string | null;
}

export interface BackendError {
  code: string;
  message: string;
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName: string;
  body: string;
  htmlUrl: string;
  downloadUrl: string | null;
  assetName: string | null;
  assetSize: number | null;
  publishedAt: string | null;
}
