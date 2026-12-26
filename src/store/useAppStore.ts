import { create } from "zustand";
import { closeDataset, openDataset } from "../lib/api";
import type { Lang } from "../lib/i18n";
import type { DataNode, OpenDatasetResponse } from "../lib/types";

export type ViewTab = "table" | "image" | "charts" | "meta";
export type ThemeMode = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export interface DatasetTab {
  dataset: OpenDatasetResponse;
  selectedNodePath: string;
  /** Table nodePath -> list of checked column names */
  selectedColumns: Record<string, string[]>;
}

interface AppState {
  tabs: DatasetTab[];
  activeHandle: string | null;
  activeView: ViewTab;
  lang: Lang;
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  sidebarWidth: number;
  loadingFile: boolean;
  error: string | null;

  setLang: (lang: Lang) => void;
  setThemeMode: (mode: ThemeMode) => void;
  syncSystemTheme: (isDark: boolean) => void;
  setSidebarWidth: (width: number) => void;
  setActiveView: (view: ViewTab) => void;
  setActiveHandle: (handle: string) => void;
  selectNode: (nodePath: string) => void;
  toggleColumn: (nodePath: string, colName: string) => void;
  setSelectedColumns: (nodePath: string, colNames: string[]) => void;
  openPath: (path: string) => Promise<void>;
  closeTab: (handle: string) => Promise<void>;
  clearError: () => void;
}

function loadSavedThemeMode(): ThemeMode {
  try {
    const v = localStorage.getItem("mlviewer-theme");
    if (v === "light" || v === "dark" || v === "system") return v;
  } catch {
    // ignore
  }
  return "system";
}

function loadSavedSidebarWidth(): number {
  try {
    const v = Number(localStorage.getItem("mlviewer-sidebar-width"));
    if (Number.isFinite(v) && v >= 200 && v <= 680) return v;
  } catch {
    // ignore
  }
  return 288;
}

function getSystemIsDark(): boolean {
  if (typeof window === "undefined") return true;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
}

export function applyThemeToDom(resolved: ResolvedTheme) {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("dark", resolved === "dark");
}

function initSelectedColumns(
  node: DataNode,
  acc: Record<string, string[]> = {}
): Record<string, string[]> {
  if (node.kind.type === "table") {
    acc[node.path] = node.kind.columns.map((c) => c.name);
  } else if (node.kind.type === "group") {
    for (const child of node.kind.children) {
      initSelectedColumns(child, acc);
    }
  }
  return acc;
}

function findFirstLeafPath(node: DataNode): string {
  if (node.kind.type === "table" || node.kind.type === "tensor") {
    return node.path;
  }
  for (const child of node.kind.children) {
    const found = findFirstLeafPath(child);
    if (found) return found;
  }
  return node.path;
}

export function findNodeByPath(node: DataNode, path: string): DataNode | null {
  if (node.path === path) return node;
  if (node.kind.type === "group") {
    for (const child of node.kind.children) {
      const found = findNodeByPath(child, path);
      if (found) return found;
    }
  }
  return null;
}

const initialThemeMode = loadSavedThemeMode();
const initialResolved: ResolvedTheme =
  initialThemeMode === "system"
    ? getSystemIsDark()
      ? "dark"
      : "light"
    : initialThemeMode;
applyThemeToDom(initialResolved);

export const useAppStore = create<AppState>((set) => ({
  tabs: [],
  activeHandle: null,
  activeView: "table",
  lang: "zh",
  themeMode: initialThemeMode,
  resolvedTheme: initialResolved,
  sidebarWidth: loadSavedSidebarWidth(),
  loadingFile: false,
  error: null,

  setLang: (lang) => set({ lang }),

  setThemeMode: (themeMode) => {
    try {
      localStorage.setItem("mlviewer-theme", themeMode);
    } catch {
      // ignore
    }
    const resolvedTheme: ResolvedTheme =
      themeMode === "system"
        ? getSystemIsDark()
          ? "dark"
          : "light"
        : themeMode;
    applyThemeToDom(resolvedTheme);
    set({ themeMode, resolvedTheme });
  },

  syncSystemTheme: (isDark) =>
    set((state) => {
      if (state.themeMode !== "system") return state;
      const resolvedTheme: ResolvedTheme = isDark ? "dark" : "light";
      applyThemeToDom(resolvedTheme);
      return { resolvedTheme };
    }),

  setSidebarWidth: (width) => {
    const clamped = Math.max(200, Math.min(680, Math.round(width)));
    try {
      localStorage.setItem("mlviewer-sidebar-width", String(clamped));
    } catch {
      // ignore
    }
    set({ sidebarWidth: clamped });
  },

  setActiveView: (activeView) => set({ activeView }),
  setActiveHandle: (activeHandle) => set({ activeHandle }),
  clearError: () => set({ error: null }),

  selectNode: (nodePath) =>
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.dataset.handle === state.activeHandle
          ? { ...tab, selectedNodePath: nodePath }
          : tab
      ),
    })),

  toggleColumn: (nodePath, colName) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.dataset.handle !== state.activeHandle) return tab;
        const current = tab.selectedColumns[nodePath] ?? [];
        const exists = current.includes(colName);
        const next = exists
          ? current.filter((c) => c !== colName)
          : [...current, colName];
        return {
          ...tab,
          selectedColumns: { ...tab.selectedColumns, [nodePath]: next },
        };
      }),
    })),

  setSelectedColumns: (nodePath, colNames) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.dataset.handle !== state.activeHandle) return tab;
        return {
          ...tab,
          selectedColumns: { ...tab.selectedColumns, [nodePath]: colNames },
        };
      }),
    })),

  openPath: async (path: string) => {
    set({ loadingFile: true, error: null });
    try {
      const dataset = await openDataset(path);
      const selectedNodePath = findFirstLeafPath(dataset.root);
      const selectedColumns = initSelectedColumns(dataset.root);
      set((state) => ({
        tabs: [...state.tabs, { dataset, selectedNodePath, selectedColumns }],
        activeHandle: dataset.handle,
        loadingFile: false,
      }));
    } catch (e) {
      set({
        loadingFile: false,
        error: typeof e === "string" ? e : (e as Error).message,
      });
    }
  },

  closeTab: async (handle: string) => {
    try {
      await closeDataset(handle);
    } catch {
      // ignore close errors
    }
    set((state) => {
      const remaining = state.tabs.filter((t) => t.dataset.handle !== handle);
      const nextActive =
        state.activeHandle === handle
          ? remaining[remaining.length - 1]?.dataset.handle ?? null
          : state.activeHandle;
      return { tabs: remaining, activeHandle: nextActive };
    });
  },
}));
