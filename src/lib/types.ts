export interface AppSettings {
  dataRoot: string;
  maxConcurrentDownloads: number;
  defaultMinMemoryMb: number;
  defaultMaxMemoryMb: number;
  memoryMode?: "unassigned" | "auto" | "manual" | string;
  defaultJavaPath: string | null;
  defaultJvmArgs: string[];
  theme: "dark" | "light" | "system" | string;
  locale: "ru" | "en" | string;
  onLaunchBehavior: "keep" | "minimize" | "hide" | string;

  // Appearance
  accentColor: string;
  backgroundType: "grid" | "solid" | "gradient" | "image" | string;
  backgroundImagePath: string | null;
  backgroundBlur: number;
  backgroundDim: number;
  glassOpacity: number;
  sidebarCollapsed: boolean;

  // Launch & JVM defaults
  defaultJvmPreset: string;
  defaultWindowWidth: number | null;
  defaultWindowHeight: number | null;
  defaultFullscreen: boolean;
  defaultEnvVars: Record<string, string>;
  defaultPreLaunchCommand: string | null;
  defaultPostExitCommand: string | null;
  defaultWrapperCommand: string | null;

  // Network & Marketplace
  downloadSpeedLimitKbps: number | null;
  downloadMirror: "official" | "bmclapi" | "custom" | string;
  customMirrorUrl: string | null;
  proxyUrl: string | null;
  curseforgeApiKey: string | null;

  // Storage & Integrations
  storageLinkMode: "hardlink" | "symlink" | "copy" | string;
  autoCheckUpdates: boolean;
  updateChannel: "stable" | "beta" | string;
  discordRpcEnabled: boolean;
}

export interface StorageBreakdown {
  instancesBytes: number;
  resourcesBytes: number;
  assetsBytes: number;
  librariesBytes: number;
  javaBytes: number;
  cacheBytes: number;
  totalBytes: number;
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

export interface AuthStatus {
  accountId: string;
  username: string;
  status: "valid" | "reauth_required" | "error" | string;
  expiresAt: number | null;
  checkedAt: number;
  lastRefreshAt: number | null;
  error: string | null;
}

export interface SavedSkin {
  id: string;
  name: string;
  model: "classic" | "slim" | string;
  dataUrl: string;
  createdAt: number;
}

export interface GlobalScreenshotInfo {
  instanceId: string;
  instanceName: string;
  fileName: string;
  path: string;
  sizeBytes: number;
  modifiedAt: number;
  dataUrl: string;
}

export interface DetectedExternalInstance {
  launcherName: string;
  name: string;
  path: string;
  mcVersion: string;
  loaderType: string;
  loaderVersion: string | null;
  modCount: number;
}

export interface SnapshotModEntry {
  fileName: string;
  sha1: string;
  enabled: boolean;
}

export interface ModSnapshot {
  id: string;
  label: string;
  createdAt: number;
  modCount: number;
  files: SnapshotModEntry[];
}

export interface ModpackUpdateInfo {
  projectId: string;
  title: string;
  currentVersionId: string;
  currentVersionNumber: string;
  latestVersionId: string;
  latestVersionNumber: string;
  changelog: string | null;
  mcVersion: string | null;
}

export interface ProcessStats {
  pid: number;
  memoryMb: number;
  cpuPercent: number;
  uptimeSecs: number;
}

export interface P2pTunnelInfo {
  roomCode: string;
  publicAddress: string;
  localPort: number;
  relayHost: string;
  remotePort: number;
}

export interface JoinedRoomInfo {
  roomCode: string;
  remoteAddress: string;
  localProxyPort: number;
  motd: string;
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
  iconDataUrl: string | null;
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
  tags: string[];
  jvmPreset: string | null;
  gameArgs: string[];
  envVars: Record<string, string>;
  preLaunchCommand: string | null;
  postExitCommand: string | null;
  wrapperCommand: string | null;
  quickPlayType: string | null;
  quickPlayTarget: string | null;
  useGlobalMemory: boolean;
  useGlobalJvmArgs: boolean;
}

export interface CreateInstanceRequest {
  name: string;
  mcVersion: string;
  loaderType?: string;
  loaderVersion?: string | null;
  groupName?: string | null;
  description?: string | null;
  iconPath?: string | null;
  iconDataUrl?: string | null;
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
  iconPath?: string;
  clearIcon?: boolean;
  mcVersion?: string;
  loaderType?: string;
  loaderVersion?: string;
  javaPath?: string;
  clearJavaPath?: boolean;
  minMemoryMb?: number;
  maxMemoryMb?: number;
  jvmArgs?: string[];
  windowWidth?: number;
  windowHeight?: number;
  fullscreen?: boolean;
  accountId?: string;
  tags?: string[];
  jvmPreset?: string;
  gameArgs?: string[];
  envVars?: Record<string, string>;
  preLaunchCommand?: string;
  postExitCommand?: string;
  wrapperCommand?: string;
  quickPlayType?: string;
  quickPlayTarget?: string;
  useGlobalMemory?: boolean;
  useGlobalJvmArgs?: boolean;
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
  accountId?: string | null;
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
  isDirectBinary: boolean;
}

export interface DeviceCodeInfo {
  userCode: string;
  deviceCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
  message: string;
}

export interface YggdrasilProfile {
  id: string;
  name: string;
}

export interface YggdrasilLoginResult {
  apiUrl: string;
  accessToken: string;
  clientToken: string;
  availableProfiles: YggdrasilProfile[];
  selectedProfile: YggdrasilProfile | null;
}

export interface McSkin {
  id: string;
  state: string;
  url: string;
  variant: string;
}

export interface McCape {
  id: string;
  state: string;
  url: string;
  alias: string;
}

export interface McProfile {
  id: string;
  name: string;
  skins: McSkin[];
  capes: McCape[];
}

export interface LoaderVersionInfo {
  version: string;
  stable: boolean;
  mcVersion: string;
}

export type ResourceKind =
  | "mod"
  | "plugin"
  | "resourcepack"
  | "shaderpack"
  | "datapack";

export interface InstalledResource {
  fileName: string;
  path: string;
  kind: ResourceKind;
  enabled: boolean;
  sizeBytes: number;
  sha1: string;
  modId: string | null;
  name: string;
  version: string | null;
  description: string | null;
  loader: string | null;
  iconDataUrl: string | null;
}

export interface GcReport {
  removedFiles: number;
  freedBytes: number;
}

export interface MarketplaceProject {
  id: string;
  slug: string;
  source: string;
  projectType: string;
  title: string;
  description: string;
  author: string;
  iconUrl: string | null;
  featuredGallery: string | null;
  downloads: number;
  categories: string[];
  versions: string[];
  dateModified: string | null;
  websiteUrl: string;
}

export interface ModrinthHashProject {
  projectId: string;
  slug: string;
  title: string;
  description: string;
  iconUrl: string | null;
  projectType: string;
}

export interface ModUpdateItem {
  sha1: string;
  path: string;
  fileName: string;
  name: string;
  projectId: string;
  currentVersion: string | null;
  latestVersionId: string;
  latestVersionNumber: string;
  latestFileName: string;
}

export interface MarketplaceSearchResponse {
  hits: MarketplaceProject[];
  totalHits: number;
}

export interface MarketplaceGalleryImage {
  url: string;
  title: string | null;
  description: string | null;
  featured: boolean;
}

export interface MarketplaceDonationLink {
  id: string;
  platform: string;
  url: string;
}

export interface MarketplaceMember {
  username: string;
  name: string | null;
  avatarUrl: string | null;
  role: string;
}

export interface MarketplaceProjectDetails {
  id: string;
  slug: string;
  source: string;
  projectType: string;
  title: string;
  description: string;
  body: string;
  bodyFormat: "markdown" | "html" | string;
  iconUrl: string | null;
  downloads: number;
  followers: number;
  published: string | null;
  updated: string | null;
  license: string | null;
  licenseUrl: string | null;
  categories: string[];
  gameVersions: string[];
  loaders: string[];
  clientSide: string | null;
  serverSide: string | null;
  websiteUrl: string;
  sourceUrl: string | null;
  wikiUrl: string | null;
  discordUrl: string | null;
  issuesUrl: string | null;
  donationUrls: MarketplaceDonationLink[];
  members: MarketplaceMember[];
  gallery: MarketplaceGalleryImage[];
}

export interface MarketplaceVersion {
  id: string;
  projectId: string;
  name: string;
  versionNumber: string;
  versionType: string;
  changelog: string | null;
  datePublished: string | null;
  downloads: number;
  gameVersions: string[];
  loaders: string[];
  downloadUrl: string;
  fileName: string;
  sha1: string | null;
  size: number | null;
  dependencies?: {
    projectId: string | null;
    versionId: string | null;
    dependencyType: string;
  }[];
}

export interface ModUpdateReport {
  checked: number;
  updated: number;
  updatedNames: string[];
}

export interface WorldInfo {
  folderName: string;
  path: string;
  sizeBytes: number;
  lastModified: number;
  iconDataUrl: string | null;
  datapacks: string[];
}

export interface ScreenshotInfo {
  fileName: string;
  path: string;
  sizeBytes: number;
  modifiedAt: number;
  dataUrl: string;
}

export interface ServerPingResult {
  address: string;
  online: boolean;
  motd: string;
  versionName: string | null;
  playersOnline: number | null;
  playersMax: number | null;
  latencyMs: number | null;
}

export interface CrashAnalysis {
  title: string;
  cause: string;
  suggestion: string;
  severity: string;
}

export interface McLogsUploadResult {
  url: string;
  id: string;
  rawUrl: string;
}

export interface LanWorldAnnouncement {
  motd: string;
  port: number;
  sourceIp: string;
}
