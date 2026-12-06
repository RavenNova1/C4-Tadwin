export type GraphNodeKind = 'root' | 'folder' | 'masala' | 'tag' | 'chapter';

export type GraphEdgeKind =
  | 'hierarchy'
  | 'contains'
  | 'tag'
  | 'mention'
  | 'wikilink'
  | 'chapter';

export type GraphColorMode = 'obsidian' | 'folder';

export interface GraphSettings {
  // Filters
  searchQuery: string;
  showRootHub: boolean;
  showFolders: boolean;
  showTags: boolean;
  showCrossLinks: boolean;
  showChapters: boolean;
  showArchived: boolean;
  showOrphans: boolean;

  // Local Graph Mode
  localMode: boolean;
  localFocusId: string | null;
  localDepth: number; // 1 | 2 | 3

  // Display
  colorMode: GraphColorMode;
  showArrows: boolean;
  nodeSizeScale: number; // 0.6 to 2.0
  linkThickness: number; // 0.5 to 2.5
  textFadeThreshold: number; // 0.2 to 1.6 (zoom threshold where non-hub labels fade in)

  // Forces
  centerForce: number; // 0.05 to 1.0
  repelForce: number; // 100 to 1200
  linkForce: number; // 0.05 to 1.0
  linkDistance: number; // 45 to 220
}

export const DEFAULT_GRAPH_SETTINGS: GraphSettings = {
  searchQuery: '',
  showRootHub: true,
  showFolders: true,
  showTags: true,
  showCrossLinks: true,
  showChapters: false,
  showArchived: false,
  showOrphans: true,

  localMode: false,
  localFocusId: null,
  localDepth: 2,

  colorMode: 'obsidian',
  showArrows: false,
  nodeSizeScale: 1.0,
  linkThickness: 1.0,
  textFadeThreshold: 0.48,

  centerForce: 0.22,
  repelForce: 560,
  linkForce: 0.35,
  linkDistance: 128,
};

export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  label: string;
  subtitle?: string;
  snippet?: string;
  masalaId?: string;
  folderId?: string | null;
  folderColor?: string;
  tagName?: string;
  wordCount?: number;
  isFavorite?: boolean;
  isActiveMasala?: boolean;
  degree: number;
  baseRadius: number;
  color: string;

  // Physics state
  x: number;
  y: number;
  vx: number;
  vy: number;
  fx?: number | null;
  fy?: number | null;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: GraphEdgeKind;
  weight: number;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats: {
    masailCount: number;
    foldersCount: number;
    tagsCount: number;
    chaptersCount: number;
    linksCount: number;
  };
}
