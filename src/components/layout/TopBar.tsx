import { open } from "@tauri-apps/plugin-dialog";
import {
  Database,
  FolderOpen,
  FilePlus2,
  Globe,
  X,
  Loader2,
} from "lucide-react";
import { t } from "../../lib/i18n";
import { useAppStore } from "../../store/useAppStore";

const FORMAT_COLORS: Record<string, string> = {
  parquet: "bg-sky-500/20 text-sky-300 border-sky-500/30",
  arrow: "bg-indigo-500/20 text-indigo-300 border-indigo-500/30",
  csv: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  hdf5: "bg-amber-500/20 text-amber-300 border-amber-500/30",
  zarr: "bg-purple-500/20 text-purple-300 border-purple-500/30",
  npz: "bg-rose-500/20 text-rose-300 border-rose-500/30",
  npy: "bg-pink-500/20 text-pink-300 border-pink-500/30",
};

export function TopBar() {
  const {
    tabs,
    activeHandle,
    lang,
    loadingFile,
    setLang,
    setActiveHandle,
    openPath,
    closeTab,
  } = useAppStore();

  const handleOpenFile = async () => {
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

  const handleOpenZarr = async () => {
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
    <header className="h-12 bg-[#161b22] border-b border-[#30363d] flex items-center px-3 gap-2 select-none shrink-0">
      {/* Brand */}
      <div className="flex items-center gap-2 pr-3 border-r border-[#30363d]">
        <div className="w-7 h-7 rounded-md bg-gradient-to-br from-sky-500 to-indigo-600 flex items-center justify-center shadow-sm">
          <Database className="w-4 h-4 text-white" />
        </div>
        <span className="font-semibold text-sm tracking-tight text-slate-100">
          MLViewer
        </span>
      </div>

      {/* Action buttons */}
      <div className="flex items-center gap-1.5">
        <button
          onClick={handleOpenFile}
          disabled={loadingFile}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
        >
          {loadingFile ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <FilePlus2 className="w-3.5 h-3.5" />
          )}
          {t(lang, "openFile")}
        </button>

        <button
          onClick={handleOpenZarr}
          disabled={loadingFile}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#21262d] hover:bg-[#30363d] border border-[#30363d] text-slate-200 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
        >
          <FolderOpen className="w-3.5 h-3.5 text-purple-400" />
          {t(lang, "openZarr")}
        </button>
      </div>

      {/* Open file tabs */}
      <div className="flex-1 flex items-center gap-1 overflow-x-auto px-2 min-w-0">
        {tabs.map((tab) => {
          const isActive = tab.dataset.handle === activeHandle;
          const badgeCls =
            FORMAT_COLORS[tab.dataset.format] ||
            "bg-slate-700 text-slate-200 border-slate-600";
          return (
            <div
              key={tab.dataset.handle}
              onClick={() => setActiveHandle(tab.dataset.handle)}
              className={`group flex items-center gap-2 px-2.5 py-1 rounded-md text-xs cursor-pointer transition-colors shrink-0 max-w-[240px] border ${
                isActive
                  ? "bg-[#0d1117] border-sky-500/60 text-slate-100"
                  : "bg-transparent border-transparent hover:bg-[#21262d] text-slate-400"
              }`}
              title={tab.dataset.file_path}
            >
              <span
                className={`text-[10px] uppercase font-mono px-1.5 py-0.2 rounded border ${badgeCls}`}
              >
                {tab.dataset.format}
              </span>
              <span className="truncate font-medium">
                {tab.dataset.file_name}
              </span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(tab.dataset.handle);
                }}
                className="p-0.5 rounded hover:bg-[#30363d] text-slate-500 hover:text-slate-200 cursor-pointer"
                title={t(lang, "close")}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Language toggle */}
      <button
        onClick={() => setLang(lang === "zh" ? "en" : "zh")}
        className="flex items-center gap-1 px-2 py-1 rounded-md bg-[#21262d] hover:bg-[#30363d] border border-[#30363d] text-xs text-slate-300 cursor-pointer shrink-0"
        title="Switch Language / 切换语言"
      >
        <Globe className="w-3.5 h-3.5 text-slate-400" />
        <span>{lang === "zh" ? "中文" : "EN"}</span>
      </button>
    </header>
  );
}
