import { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  Grid3X3,
  Table2,
  Hash,
  FileImage,
  Type,
  Search,
  X,
} from "lucide-react";
import { formatBytes } from "../../lib/api";
import { t, type Lang } from "../../lib/i18n";
import type { DataNode, OpenDatasetResponse } from "../../lib/types";
import { findNodeByPath, useAppStore } from "../../store/useAppStore";

interface Props {
  dataset: OpenDatasetResponse;
  selectedNodePath: string;
  selectedColumns: Record<string, string[]>;
}

export function DatasetTree({
  dataset,
  selectedNodePath,
  selectedColumns,
}: Props) {
  const { lang, selectNode, toggleColumn, setSelectedColumns } = useAppStore();
  const selectedNode = findNodeByPath(dataset.root, selectedNodePath);

  return (
    <aside className="w-72 bg-[#161b22] border-r border-[#30363d] flex flex-col shrink-0 overflow-hidden select-none">
      {/* Header */}
      <div className="px-3 py-2 border-b border-[#30363d] flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          {t(lang, "explorer")}
        </span>
        <span className="text-[11px] font-mono text-slate-500">
          {formatBytes(dataset.file_size)}
        </span>
      </div>

      {/* Tree list */}
      <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
        <TreeNodeItem
          node={dataset.root}
          depth={0}
          lang={lang}
          selectedPath={selectedNodePath}
          selectedColumns={selectedColumns}
          onSelect={selectNode}
          onToggleColumn={toggleColumn}
          onSetSelectedColumns={setSelectedColumns}
        />
      </div>

      {/* Quick metadata footer */}
      {selectedNode && (
        <div className="border-t border-[#30363d] bg-[#0d1117]/60 p-3 max-h-56 overflow-y-auto">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
            {t(lang, "attributes")}
          </div>
          <div className="space-y-1 text-xs font-mono">
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Path</span>
              <span
                className="text-slate-200 truncate"
                title={selectedNode.path}
              >
                {selectedNode.path}
              </span>
            </div>
            {selectedNode.kind.type === "tensor" && (
              <>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t(lang, "shape")}</span>
                  <span className="text-sky-300">
                    [{selectedNode.kind.shape.join(", ")}]
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t(lang, "dtype")}</span>
                  <span className="text-emerald-300">
                    {selectedNode.kind.dtype}
                  </span>
                </div>
                {selectedNode.kind.chunks && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Chunks</span>
                    <span className="text-purple-300">
                      [{selectedNode.kind.chunks.join(", ")}]
                    </span>
                  </div>
                )}
              </>
            )}
            {selectedNode.kind.type === "table" && (
              <>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t(lang, "rows")}</span>
                  <span className="text-sky-300">
                    {selectedNode.kind.num_rows.toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t(lang, "cols")}</span>
                  <span className="text-emerald-300">
                    {(selectedColumns[selectedNode.path]?.length ??
                      selectedNode.kind.columns.length)}{" "}
                    / {selectedNode.kind.columns.length}
                  </span>
                </div>
              </>
            )}
            {Object.entries(selectedNode.attributes)
              .slice(0, 6)
              .map(([k, v]) => (
                <div key={k} className="flex justify-between gap-2">
                  <span className="text-slate-500 truncate">{k}</span>
                  <span className="text-slate-300 truncate max-w-[140px]">
                    {typeof v === "string" ? v : JSON.stringify(v)}
                  </span>
                </div>
              ))}
          </div>
        </div>
      )}
    </aside>
  );
}

function TreeNodeItem({
  node,
  depth,
  lang,
  selectedPath,
  selectedColumns,
  onSelect,
  onToggleColumn,
  onSetSelectedColumns,
}: {
  node: DataNode;
  depth: number;
  lang: Lang;
  selectedPath: string;
  selectedColumns: Record<string, string[]>;
  onSelect: (path: string) => void;
  onToggleColumn: (nodePath: string, colName: string) => void;
  onSetSelectedColumns: (nodePath: string, colNames: string[]) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const [fieldQuery, setFieldQuery] = useState("");
  const isSelected = node.path === selectedPath;

  const paddingLeft = 8 + depth * 14;

  if (node.kind.type === "group") {
    return (
      <div>
        <div
          onClick={() => {
            setExpanded((e) => !e);
            onSelect(node.path);
          }}
          style={{ paddingLeft }}
          className={`flex items-center gap-1.5 py-1 pr-2 rounded-md text-xs cursor-pointer transition-colors ${
            isSelected
              ? "bg-sky-500/15 text-sky-200"
              : "hover:bg-[#21262d] text-slate-300"
          }`}
        >
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          )}
          {expanded ? (
            <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          ) : (
            <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          )}
          <span className="truncate font-medium">{node.name}</span>
          <span className="ml-auto text-[10px] font-mono text-slate-500">
            ({node.kind.children.length})
          </span>
        </div>
        {expanded &&
          node.kind.children.map((child) => (
            <TreeNodeItem
              key={child.id}
              node={child}
              depth={depth + 1}
              lang={lang}
              selectedPath={selectedPath}
              selectedColumns={selectedColumns}
              onSelect={onSelect}
              onToggleColumn={onToggleColumn}
              onSetSelectedColumns={onSetSelectedColumns}
            />
          ))}
      </div>
    );
  }

  if (node.kind.type === "tensor") {
    return (
      <div
        onClick={() => onSelect(node.path)}
        style={{ paddingLeft: paddingLeft + 14 }}
        className={`flex items-center gap-1.5 py-1 pr-2 rounded-md text-xs cursor-pointer transition-colors ${
          isSelected
            ? "bg-sky-500/20 text-sky-200 border border-sky-500/40"
            : "hover:bg-[#21262d] text-slate-300 border border-transparent"
        }`}
      >
        <Grid3X3 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
        <span className="truncate">{node.name}</span>
        <span className="ml-auto text-[10px] font-mono text-slate-400 shrink-0">
          [{node.kind.shape.join("×")}]
        </span>
      </div>
    );
  }

  // Table node with interactive field filter + checkboxes
  const allCols = node.kind.columns;
  const checkedSet = new Set(
    selectedColumns[node.path] ?? allCols.map((c) => c.name)
  );
  const trimmedQuery = fieldQuery.trim().toLowerCase();
  const visibleCols = trimmedQuery
    ? allCols.filter(
        (c) =>
          c.name.toLowerCase().includes(trimmedQuery) ||
          c.dtype.toLowerCase().includes(trimmedQuery)
      )
    : allCols;

  const handleSelectAll = () => {
    if (trimmedQuery) {
      const merged = new Set(checkedSet);
      for (const c of visibleCols) merged.add(c.name);
      onSetSelectedColumns(
        node.path,
        allCols.filter((c) => merged.has(c.name)).map((c) => c.name)
      );
    } else {
      onSetSelectedColumns(
        node.path,
        allCols.map((c) => c.name)
      );
    }
  };

  const handleInvert = () => {
    const targetNames = new Set(visibleCols.map((c) => c.name));
    const next = allCols
      .filter((c) =>
        targetNames.has(c.name) ? !checkedSet.has(c.name) : checkedSet.has(c.name)
      )
      .map((c) => c.name);
    onSetSelectedColumns(node.path, next);
  };

  const handleClear = () => {
    if (trimmedQuery) {
      const targetNames = new Set(visibleCols.map((c) => c.name));
      const next = allCols
        .filter((c) => checkedSet.has(c.name) && !targetNames.has(c.name))
        .map((c) => c.name);
      onSetSelectedColumns(node.path, next);
    } else {
      onSetSelectedColumns(node.path, []);
    }
  };

  return (
    <div>
      <div
        onClick={() => {
          onSelect(node.path);
          setExpanded((e) => !e);
        }}
        style={{ paddingLeft }}
        className={`flex items-center gap-1.5 py-1 pr-2 rounded-md text-xs cursor-pointer transition-colors ${
          isSelected
            ? "bg-sky-500/20 text-sky-200 border border-sky-500/40"
            : "hover:bg-[#21262d] text-slate-300 border border-transparent"
        }`}
      >
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
        )}
        <Table2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        <span className="truncate font-medium">{node.name}</span>
        <span className="ml-auto text-[10px] font-mono text-slate-400 shrink-0">
          {node.kind.num_rows.toLocaleString()}r
        </span>
      </div>

      {expanded && (
        <div className="mt-1.5 space-y-1.5" style={{ paddingLeft: paddingLeft + 10 }}>
          {/* Field Search & Quick Selection Controls */}
          <div className="pr-1 space-y-1">
            <div className="relative flex items-center">
              <Search className="w-3 h-3 text-slate-500 absolute left-2 pointer-events-none" />
              <input
                type="text"
                value={fieldQuery}
                onChange={(e) => setFieldQuery(e.target.value)}
                placeholder={t(lang, "filterFields")}
                className="w-full bg-[#0d1117] border border-[#30363d] focus:border-sky-500/60 rounded pl-6 pr-6 py-1 text-[11px] text-slate-200 placeholder:text-slate-600 focus:outline-none"
              />
              {fieldQuery && (
                <button
                  onClick={() => setFieldQuery("")}
                  className="absolute right-1.5 text-slate-500 hover:text-slate-300 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between text-[10px]">
              <div className="flex items-center gap-1">
                <button
                  onClick={handleSelectAll}
                  className="px-1.5 py-0.5 rounded bg-[#21262d] hover:bg-[#30363d] text-slate-300 cursor-pointer"
                >
                  {t(lang, "selectAll")}
                </button>
                <button
                  onClick={handleInvert}
                  className="px-1.5 py-0.5 rounded bg-[#21262d] hover:bg-[#30363d] text-slate-300 cursor-pointer"
                >
                  {t(lang, "invertSelection")}
                </button>
                <button
                  onClick={handleClear}
                  className="px-1.5 py-0.5 rounded bg-[#21262d] hover:bg-[#30363d] text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  {t(lang, "clearAll")}
                </button>
              </div>
              <span className="font-mono text-sky-400">
                {checkedSet.size}/{allCols.length}
              </span>
            </div>
          </div>

          {/* Checkable Field Rows */}
          <div className="space-y-0.5 pr-1">
            {visibleCols.map((col) => {
              const checked = checkedSet.has(col.name);
              return (
                <label
                  key={col.name}
                  className={`flex items-center gap-1.5 px-1.5 py-1 rounded text-[11px] cursor-pointer transition-colors ${
                    checked
                      ? "text-slate-200 hover:bg-[#21262d]"
                      : "text-slate-500 hover:bg-[#21262d]/60"
                  }`}
                  title={`${col.name}: ${col.dtype}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => onToggleColumn(node.path, col.name)}
                    className="accent-sky-500 w-3 h-3 shrink-0 cursor-pointer"
                  />
                  {col.is_binary ? (
                    <FileImage className="w-3 h-3 text-amber-400 shrink-0" />
                  ) : col.is_numeric ? (
                    <Hash className="w-3 h-3 text-sky-400 shrink-0" />
                  ) : (
                    <Type className="w-3 h-3 text-slate-500 shrink-0" />
                  )}
                  <span className="truncate">{col.name}</span>
                  <span className="ml-auto text-[10px] font-mono text-slate-500 truncate max-w-[75px]">
                    {col.dtype}
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
