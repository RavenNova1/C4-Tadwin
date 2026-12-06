import {
  API_ENDPOINTS,
  type VibeVaultFile,
  type VibeVaultFileVersion,
  type VibeVaultFolder,
  type VibeVaultFolderKind,
  type VibeVaultImportResponse,
  type VibeVaultSnippet,
  type VibeVaultStatsResponse,
} from '../shared/apiContract';

export type {
  VibeVaultFile,
  VibeVaultFileVersion,
  VibeVaultFolder,
  VibeVaultFolderKind,
  VibeVaultSnippet,
};

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const vibeVaultService = {
  // Folders
  async listFolders(kind?: VibeVaultFolderKind): Promise<VibeVaultFolder[]> {
    const data = await requestJson<{ folders: VibeVaultFolder[] }>(
      API_ENDPOINTS.vibeVault.folders(kind)
    );
    return data.folders || [];
  },

  async createFolder(input: {
    name: string;
    kind: VibeVaultFolderKind;
    parentId?: string | null;
  }): Promise<VibeVaultFolder> {
    const data = await requestJson<{ folder: VibeVaultFolder }>(API_ENDPOINTS.vibeVault.folders(), {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.folder;
  },

  async updateFolder(
    id: string,
    patch: { name?: string; parentId?: string | null }
  ): Promise<VibeVaultFolder> {
    const data = await requestJson<{ folder: VibeVaultFolder }>(
      API_ENDPOINTS.vibeVault.folderById(id),
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    return data.folder;
  },

  async deleteFolder(id: string): Promise<{ deletedIds: string[] }> {
    return requestJson<{ deletedIds: string[] }>(API_ENDPOINTS.vibeVault.folderById(id), {
      method: 'DELETE',
    });
  },

  // Files & Versions
  async listFiles(options?: {
    folderId?: string | null;
    includeArchived?: boolean;
    q?: string;
  }): Promise<VibeVaultFile[]> {
    const params = new URLSearchParams();
    if (options?.folderId) params.set('folderId', options.folderId);
    if (options?.includeArchived) params.set('includeArchived', '1');
    if (options?.q) params.set('q', options.q);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const data = await requestJson<{ files: VibeVaultFile[] }>(
      `${API_ENDPOINTS.vibeVault.files}${qs}`
    );
    return data.files || [];
  },

  async createFile(input: {
    name: string;
    language?: string;
    folderId?: string | null;
    content?: string;
    note?: string;
    model?: string;
  }): Promise<{ file: VibeVaultFile; initialVersion: VibeVaultFileVersion }> {
    return requestJson(API_ENDPOINTS.vibeVault.files, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async updateFile(
    id: string,
    patch: {
      name?: string;
      language?: string;
      folderId?: string | null;
      isPinned?: boolean;
      isArchived?: boolean;
    }
  ): Promise<VibeVaultFile> {
    const data = await requestJson<{ file: VibeVaultFile }>(API_ENDPOINTS.vibeVault.fileById(id), {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return data.file;
  },

  async duplicateFile(
    id: string
  ): Promise<{ file: VibeVaultFile; versions: VibeVaultFileVersion[] }> {
    return requestJson(API_ENDPOINTS.vibeVault.duplicateFile(id), {
      method: 'POST',
    });
  },

  async deleteFile(id: string): Promise<void> {
    await requestJson(API_ENDPOINTS.vibeVault.fileById(id), { method: 'DELETE' });
  },

  async listVersions(
    fileId: string
  ): Promise<{ file: VibeVaultFile; versions: VibeVaultFileVersion[] }> {
    return requestJson(API_ENDPOINTS.vibeVault.fileVersions(fileId));
  },

  async addVersion(
    fileId: string,
    input: { content: string; note?: string; model?: string }
  ): Promise<VibeVaultFileVersion> {
    const data = await requestJson<{ version: VibeVaultFileVersion }>(
      API_ENDPOINTS.vibeVault.fileVersions(fileId),
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return data.version;
  },

  async updateVersion(
    versionId: string,
    patch: { note?: string; model?: string }
  ): Promise<VibeVaultFileVersion> {
    const data = await requestJson<{ version: VibeVaultFileVersion }>(
      API_ENDPOINTS.vibeVault.versionById(versionId),
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    return data.version;
  },

  async deleteVersion(versionId: string): Promise<{ deleted: boolean; fileId: string }> {
    return requestJson(API_ENDPOINTS.vibeVault.versionById(versionId), {
      method: 'DELETE',
    });
  },

  getVersionExportUrl(versionId: string): string {
    return API_ENDPOINTS.vibeVault.exportVersion(versionId);
  },

  // Snippets
  async listSnippets(options?: {
    folderId?: string | null;
    language?: string;
    tag?: string;
    includeArchived?: boolean;
    q?: string;
  }): Promise<VibeVaultSnippet[]> {
    const params = new URLSearchParams();
    if (options?.folderId) params.set('folderId', options.folderId);
    if (options?.language && options.language !== 'all') params.set('language', options.language);
    if (options?.tag) params.set('tag', options.tag);
    if (options?.includeArchived) params.set('includeArchived', '1');
    if (options?.q) params.set('q', options.q);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const data = await requestJson<{ snippets: VibeVaultSnippet[] }>(
      `${API_ENDPOINTS.vibeVault.snippets}${qs}`
    );
    return data.snippets || [];
  },

  async saveSnippet(input: {
    id?: string;
    title: string;
    language?: string;
    code?: string;
    tags?: string[];
    note?: string;
    folderId?: string | null;
    isPinned?: boolean;
    isArchived?: boolean;
  }): Promise<VibeVaultSnippet> {
    const data = await requestJson<{ snippet: VibeVaultSnippet }>(API_ENDPOINTS.vibeVault.snippets, {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.snippet;
  },

  async patchSnippet(
    id: string,
    patch: Partial<
      Pick<
        VibeVaultSnippet,
        'title' | 'language' | 'code' | 'tags' | 'note' | 'folderId' | 'isPinned' | 'isArchived'
      >
    >
  ): Promise<VibeVaultSnippet> {
    const data = await requestJson<{ snippet: VibeVaultSnippet }>(
      API_ENDPOINTS.vibeVault.snippetById(id),
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    return data.snippet;
  },

  async duplicateSnippet(id: string): Promise<VibeVaultSnippet> {
    const data = await requestJson<{ snippet: VibeVaultSnippet }>(
      API_ENDPOINTS.vibeVault.duplicateSnippet(id),
      { method: 'POST' }
    );
    return data.snippet;
  },

  async deleteSnippet(id: string): Promise<void> {
    await requestJson(API_ENDPOINTS.vibeVault.snippetById(id), { method: 'DELETE' });
  },

  getSnippetExportUrl(id: string): string {
    return API_ENDPOINTS.vibeVault.exportSnippet(id);
  },

  // Config, Stats & Portable JSON Backup
  async getConfig(): Promise<Record<string, unknown>> {
    return requestJson<Record<string, unknown>>(API_ENDPOINTS.vibeVault.config);
  },

  async saveConfig(config: Record<string, unknown>): Promise<void> {
    await requestJson(API_ENDPOINTS.vibeVault.config, {
      method: 'POST',
      body: JSON.stringify(config),
    });
  },

  async getStats(): Promise<VibeVaultStatsResponse> {
    return requestJson<VibeVaultStatsResponse>(API_ENDPOINTS.vibeVault.stats);
  },

  getExportJsonUrl(): string {
    return API_ENDPOINTS.vibeVault.exportJson;
  },

  async importJson(
    payload: Record<string, unknown>,
    mode: 'merge' | 'replace' = 'merge'
  ): Promise<VibeVaultImportResponse> {
    return requestJson<VibeVaultImportResponse>(API_ENDPOINTS.vibeVault.importJson, {
      method: 'POST',
      body: JSON.stringify({ ...payload, mode }),
    });
  },
};
