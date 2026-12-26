import { open } from "@tauri-apps/plugin-dialog";
import {
  Database,
  FolderOpen,
  FilePlus2,
  Globe,
  X,
  Loader2,
  Sun,
  Moon,
  Monitor,
} from "lucide-react";
import { t } from "../../lib/i18n";
import { useAppStore, type ThemeMode } from "../../store/useAppStore";

const FORMAT_COLORS: Record<string, string> = {
  parquet:
    "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30",
  arrow:
    "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30",
  csv: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  hdf5: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
  zarr: "bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30",
  npz: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30",
  npy: "bg-pink-500/15 text-pink-700 dark:text-pink-300 border-pink-500/30",
};

const THEME_ORDER: ThemeMode[] = ["system", "light", "dark"];

export function TopBar() {
  const {
    tabs,
    activeHandle,
    lang,
    themeMode,
    loadingFile,
    setLang,
    setThemeMode,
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

  const cycleTheme = () => {
    const idx = THEME_ORDER.indexOf(themeMode);
    setThemeMode(THEME_ORDER[(idx + 1) % THEME_ORDER.length]);
  };

  const themeLabel =
    themeMode === "system"
      ? t(lang, "themeSystem")
      : themeMode === "light"
      ? t(lang, "themeLight")
      : t(lang, "themeDark");

  const themeIcon =
    themeMode === "system" ? (
      <Monitor className="w-3.5 h-3.5 text-sky-500" />
    ) : themeMode === "light" ? (
      <Sun className="w-3.5 h-3.5 text-amber-500" />
    ) : (
      <Moon className="w-3.5 h-3.5 text-indigo-400" />
    );

  return (
    <header className="h-12 bg-[var(--bg-surface)] border-b border-[var(--border-main)] flex items-center px-3 gap-2 select-none shrink-0">
      {/* Brand */}
      <div className="flex items-center gap-2 pr-3 border-r border-[var(--border-main)]">
        <div className="w-7 h-7 rounded-md bg-gradient-to-br from-sky-500 to-indigo-600 flex items-center justify-center shadow-sm">
          <Database className="w-4 h-4 text-white" />
        </div>
        <span className="font-semibold text-sm tracking-tight text-[var(--text-primary)]">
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
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[var(--bg-surface-2)] hover:bg-[var(--bg-hover)] border border-[var(--border-main)] text-[var(--text-primary)] text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
        >
          <FolderOpen className="w-3.5 h-3.5 text-purple-500 dark:text-purple-400" />
          {t(lang, "openZarr")}
        </button>
      </div>

      {/* Open file tabs */}
      <div className="flex-1 flex items-center gap-1 overflow-x-auto px-2 min-w-0">
        {tabs.map((tab) => {
          const isActive = tab.dataset.handle === activeHandle;
          const badgeCls =
            FORMAT_COLORS[tab.dataset.format] ||
            "bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30";
          return (
            <div
              key={tab.dataset.handle}
              onClick={() => setActiveHandle(tab.dataset.handle)}
              className={`group flex items-center gap-2 px-2.5 py-1 rounded-md text-xs cursor-pointer transition-colors shrink-0 max-w-[240px] border ${
                isActive
                  ? "bg-[var(--bg-app)] border-sky-500/60 text-[var(--text-primary)]"
                  : "bg-transparent border-transparent hover:bg-[var(--bg-surface-2)] text-[var(--text-muted)]"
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
                className="p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                title={t(lang, "close")}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Theme toggle (Auto / Light / Dark) */}
      <button
        onClick={cycleTheme}
        className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-[var(--bg-surface-2)] hover:bg-[var(--bg-hover)] border border-[var(--border-main)] text-xs text-[var(--text-secondary)] cursor-pointer shrink-0 transition-colors"
        title={`${themeLabel} (Click to switch / 点击切换)`}
      >
        {themeIcon}
        <span>{themeLabel}</span>
      </button>

      {/* Language toggle */}
      <button
        onClick={() => setLang(lang === "zh" ? "en" : "zh")}
        className="flex items-center gap-1 px-2 py-1 rounded-md bg-[var(--bg-surface-2)] hover:bg-[var(--bg-hover)] border border-[var(--border-main)] text-xs text-[var(--text-secondary)] cursor-pointer shrink-0 transition-colors"
        title="Switch Language / 切换语言"
      >
        <Globe className="w-3.5 h-3.5 text-[var(--text-muted)]" />
        <span>{lang === "zh" ? "中文" : "EN"}</span>
      </button>
    </header>
  );
}
