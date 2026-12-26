import { useEffect } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import {
  BarChart3,
  Database,
  FileImage,
  FilePlus2,
  FolderOpen,
  Info,
  Table2,
  X,
} from "lucide-react";
import { ChartsView } from "./components/charts/ChartsView";
import { DatasetTree } from "./components/explorer/DatasetTree";
import { ImagePreviewView } from "./components/image/ImagePreviewView";
import { TopBar } from "./components/layout/TopBar";
import { MetadataView } from "./components/meta/MetadataView";
import { DataGridView } from "./components/table/DataGridView";
import { t } from "./lib/i18n";
import {
  findNodeByPath,
  useAppStore,
  type ViewTab,
} from "./store/useAppStore";

export default function App() {
  const {
    tabs,
    activeHandle,
    activeView,
    lang,
    error,
    setActiveView,
    syncSystemTheme,
    openPath,
    clearError,
  } = useAppStore();

  // Auto-sync with OS light/dark preference when themeMode === "system"
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const onChange = (e: MediaQueryListEvent) => syncSystemTheme(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [syncSystemTheme]);

  // Native Tauri drag-and-drop file/folder opening
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type === "drop") {
          for (const p of event.payload.paths) {
            openPath(p);
          }
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      unlisten?.();
    };
  }, [openPath]);

  const activeTab = tabs.find((tab) => tab.dataset.handle === activeHandle);
  const selectedNode = activeTab
    ? findNodeByPath(activeTab.dataset.root, activeTab.selectedNodePath)
    : null;
  const activeSelectedColumns =
    activeTab && selectedNode && selectedNode.kind.type === "table"
      ? activeTab.selectedColumns[selectedNode.path] ??
        selectedNode.kind.columns.map((c) => c.name)
      : undefined;

  const viewTabs: { id: ViewTab; label: string; icon: React.ReactNode }[] = [
    {
      id: "table",
      label: t(lang, "tabTable"),
      icon: <Table2 className="w-3.5 h-3.5" />,
    },
    {
      id: "image",
      label: t(lang, "tabImage"),
      icon: <FileImage className="w-3.5 h-3.5" />,
    },
    {
      id: "charts",
      label: t(lang, "tabCharts"),
      icon: <BarChart3 className="w-3.5 h-3.5" />,
    },
    {
      id: "meta",
      label: t(lang, "tabMeta"),
      icon: <Info className="w-3.5 h-3.5" />,
    },
  ];

  const handleQuickOpenFile = async () => {
    const selected = await open({
      multiple: true,
      filters: [
        {
          name: "ML Datasets",
          extensions: [
            "parquet",
            "pq",
            "h5",
            "hdf5",
            "hdf",
            "npz",
            "npy",
            "arrow",
            "feather",
            "ipc",
            "csv",
            "tsv",
          ],
        },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    if (!selected) return;
    const paths = Array.isArray(selected) ? selected : [selected];
    for (const p of paths) {
      await openPath(p);
    }
  };

  const handleQuickOpenZarr = async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Select Zarr Directory (.zarr)",
    });
    if (typeof selected === "string") {
      await openPath(selected);
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-[var(--bg-app)] text-[var(--text-primary)] overflow-hidden">
      <TopBar />

      {/* Global Error Toast */}
      {error && (
        <div className="bg-rose-500/15 border-b border-rose-500/40 px-4 py-2 text-xs text-rose-700 dark:text-rose-200 flex items-center justify-between shrink-0">
          <span className="font-mono break-all">{error}</span>
          <button
            onClick={clearError}
            className="p-1 hover:bg-rose-500/20 rounded cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {!activeTab ? (
        /* Welcome Empty State */
        <main className="flex-1 flex flex-col items-center justify-center p-8 text-center">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-sky-500/20 to-indigo-600/20 border border-sky-500/30 flex items-center justify-center mb-5">
            <Database className="w-8 h-8 text-sky-500 dark:text-sky-400" />
          </div>
          <h1 className="text-xl font-semibold text-[var(--text-primary)] mb-2">
            {t(lang, "welcomeTitle")}
          </h1>
          <p className="text-sm text-[var(--text-muted)] max-w-lg mb-6">
            {t(lang, "welcomeSubtitle")}
          </p>

          <div className="flex items-center gap-3 mb-8">
            <button
              onClick={handleQuickOpenFile}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              <FilePlus2 className="w-4 h-4" />
              {t(lang, "openFile")}
            </button>
            <button
              onClick={handleQuickOpenZarr}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[var(--bg-surface-2)] hover:bg-[var(--bg-hover)] border border-[var(--border-main)] text-[var(--text-primary)] text-sm font-medium transition-colors cursor-pointer"
            >
              <FolderOpen className="w-4 h-4 text-purple-500 dark:text-purple-400" />
              {t(lang, "openZarr")}
            </button>
          </div>

          <div className="flex flex-wrap justify-center gap-2 max-w-xl">
            {[
              "Parquet",
              "HDF5",
              "NPZ / NPY",
              "Arrow IPC",
              "Zarr v2/v3",
              "CSV / TSV",
            ].map((fmt) => (
              <span
                key={fmt}
                className="px-2.5 py-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border-main)] text-xs font-mono text-[var(--text-muted)]"
              >
                {fmt}
              </span>
            ))}
          </div>
        </main>
      ) : (
        /* Main IDE Workspace */
        <div className="flex-1 flex overflow-hidden">
          <DatasetTree
            dataset={activeTab.dataset}
            selectedNodePath={activeTab.selectedNodePath}
            selectedColumns={activeTab.selectedColumns}
          />

          <main className="flex-1 flex flex-col overflow-hidden min-w-0">
            {/* View Mode Tabs */}
            <div className="h-10 px-3 bg-[var(--bg-surface)] border-b border-[var(--border-main)] flex items-center gap-1 shrink-0">
              {viewTabs.map((vt) => (
                <button
                  key={vt.id}
                  onClick={() => setActiveView(vt.id)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    activeView === vt.id
                      ? "bg-[var(--bg-surface-2)] text-sky-600 dark:text-sky-300 border border-[var(--border-main)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-2)]/50 border border-transparent"
                  }`}
                >
                  {vt.icon}
                  {vt.label}
                </button>
              ))}

              {selectedNode && (
                <div className="ml-auto text-xs font-mono text-[var(--text-muted)] truncate max-w-[300px]">
                  {selectedNode.path}
                </div>
              )}
            </div>

            {/* Active View Body */}
            {selectedNode ? (
              <>
                {activeView === "table" && (
                  <DataGridView
                    handle={activeTab.dataset.handle}
                    node={selectedNode}
                    selectedColumns={activeSelectedColumns}
                  />
                )}
                {activeView === "image" && (
                  <ImagePreviewView
                    handle={activeTab.dataset.handle}
                    node={selectedNode}
                    selectedColumns={activeSelectedColumns}
                  />
                )}
                {activeView === "charts" && (
                  <ChartsView
                    handle={activeTab.dataset.handle}
                    node={selectedNode}
                    selectedColumns={activeSelectedColumns}
                  />
                )}
                {activeView === "meta" && (
                  <MetadataView
                    dataset={activeTab.dataset}
                    node={selectedNode}
                    selectedColumns={activeSelectedColumns}
                  />
                )}
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-[var(--text-muted)] text-sm">
                {t(lang, "noData")}
              </div>
            )}
          </main>
        </div>
      )}
    </div>
  );
}
