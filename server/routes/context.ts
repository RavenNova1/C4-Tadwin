export interface ServerRouteContext {
  getVaultPath: () => string;
  setVaultPath: (vaultPath: string) => void;
  ensureVaultDirs: (vaultPath: string) => Promise<void>;
  fs: any;
  createZipArchive: (options?: Record<string, any>) => any;
  AdmZip: any;
  markTrimmed: () => void;
}
