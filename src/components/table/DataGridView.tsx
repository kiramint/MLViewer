import { useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { getTableSlice, getTensorSlice } from "../../lib/api";
import { t } from "../../lib/i18n";
import type {
  DataNode,
  TableSliceResponse,
  TensorSliceResponse,
} from "../../lib/types";
import { useAppStore } from "../../store/useAppStore";

interface Props {
  handle: string;
  node: DataNode;
  selectedColumns?: string[];
}

export function DataGridView({ handle, node, selectedColumns }: Props) {
  const { lang } = useAppStore();

  if (node.kind.type === "table") {
    return (
      <TabularGrid
        handle={handle}
        nodePath={node.path}
        selectedColumns={selectedColumns}
      />
    );
  }
  if (node.kind.type === "tensor") {
    return (
      <TensorSliceGrid
        handle={handle}
        nodePath={node.path}
        shape={node.kind.shape}
      />
    );
  }
  return (
    <div className="flex-1 flex items-center justify-center text-[var(--text-muted)] text-sm">
      {t(lang, "noData")}
    </div>
  );
}

function TabularGrid({
  handle,
  nodePath,
  selectedColumns,
}: {
  handle: string;
  nodePath: string;
  selectedColumns?: string[];
}) {
  const { lang } = useAppStore();
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(200);
  const [data, setData] = useState<TableSliceResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setPage(0);
  }, [handle, nodePath]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getTableSlice(handle, nodePath, page * pageSize, pageSize)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setLoading(false);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(String(e));
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [handle, nodePath, page, pageSize]);

  const rows = data?.rows ?? [];
  const totalPages = data
    ? Math.max(1, Math.ceil(data.total_rows / pageSize))
    : 1;

  const visibleColIndices = data
    ? data.columns
        .map((col, idx) => ({ col, idx }))
        .filter(({ col }) =>
          selectedColumns ? selectedColumns.includes(col.name) : true
        )
    : [];

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 30,
    overscan: 15,
  });

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* Toolbar */}
      <div className="h-10 px-3 bg-[var(--bg-surface)] border-b border-[var(--border-main)] flex items-center justify-between text-xs shrink-0">
        <div className="flex items-center gap-3 text-[var(--text-muted)]">
          {data && (
            <>
              <span>
                {data.total_rows.toLocaleString()} {t(lang, "rows")} ×{" "}
                {visibleColIndices.length}/{data.columns.length}{" "}
                {t(lang, "cols")}
              </span>
              <span className="opacity-40">|</span>
              <span className="font-mono text-[var(--text-secondary)]">
                #{data.offset.toLocaleString()} –{" "}
                {(data.offset + rows.length).toLocaleString()}
              </span>
            </>
          )}
          {loading && (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500" />
          )}
        </div>

        <div className="flex items-center gap-2">
          <select
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(0);
            }}
            className="bg-[var(--bg-app)] border border-[var(--border-main)] rounded px-2 py-1 text-xs text-[var(--text-primary)]"
          >
            {[50, 100, 200, 500, 1000].map((s) => (
              <option key={s} value={s}>
                {s} / {t(lang, "pageSize")}
              </option>
            ))}
          </select>

          <button
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="p-1 rounded bg-[var(--bg-surface-2)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="font-mono text-[var(--text-secondary)] min-w-[70px] text-center">
            {page + 1} / {totalPages}
          </span>
          <button
            disabled={page + 1 >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
            className="p-1 rounded bg-[var(--bg-surface-2)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-rose-500/15 text-rose-700 dark:text-rose-300 text-xs border-b border-rose-500/40">
          {error}
        </div>
      )}

      {/* Virtualized Table */}
      <div ref={parentRef} className="flex-1 overflow-auto bg-[var(--bg-app)]">
        {data && visibleColIndices.length === 0 ? (
          <div className="h-full flex items-center justify-center text-[var(--text-muted)] text-sm">
            {t(lang, "noFieldsSelected")}
          </div>
        ) : (
          data && (
            <div className="min-w-max">
              {/* Sticky Header */}
              <div className="sticky top-0 z-10 flex bg-[var(--bg-surface)] border-b border-[var(--border-main)] text-xs font-medium text-[var(--text-secondary)]">
                <div className="w-16 shrink-0 px-2 py-2 border-r border-[var(--border-main)] text-right font-mono text-[var(--text-muted)]">
                  #
                </div>
                {visibleColIndices.map(({ col }) => (
                  <div
                    key={col.name}
                    className="w-44 shrink-0 px-2.5 py-1.5 border-r border-[var(--border-main)] flex flex-col"
                  >
                    <span
                      className="truncate text-[var(--text-primary)]"
                      title={col.name}
                    >
                      {col.name}
                    </span>
                    <span className="text-[10px] font-mono text-[var(--text-muted)] truncate">
                      {col.dtype}
                    </span>
                  </div>
                ))}
              </div>

              {/* Virtual rows */}
              <div
                style={{
                  height: `${rowVirtualizer.getTotalSize()}px`,
                  position: "relative",
                }}
              >
                {rowVirtualizer.getVirtualItems().map((vRow) => {
                  const row = rows[vRow.index];
                  const absIndex = data.offset + vRow.index;
                  return (
                    <div
                      key={vRow.key}
                      style={{
                        position: "absolute",
                        top: 0,
                        left: 0,
                        width: "100%",
                        height: `${vRow.size}px`,
                        transform: `translateY(${vRow.start}px)`,
                      }}
                      className={`flex items-center border-b border-[var(--border-subtle)] text-xs font-mono ${
                        vRow.index % 2 === 0
                          ? "bg-[var(--bg-app)]"
                          : "bg-[var(--bg-row-alt)]"
                      } hover:bg-sky-500/10`}
                    >
                      <div className="w-16 shrink-0 px-2 text-right text-[var(--text-muted)] border-r border-[var(--border-subtle)]">
                        {absIndex}
                      </div>
                      {visibleColIndices.map(({ idx: ci }) => {
                        const cell = row[ci];
                        return (
                          <div
                            key={ci}
                            className="w-44 shrink-0 px-2.5 truncate border-r border-[var(--border-subtle)] text-[var(--text-primary)]"
                            title={formatCell(cell)}
                          >
                            {cell === null ? (
                              <span className="text-[var(--text-muted)] italic opacity-60">
                                null
                              </span>
                            ) : (
                              formatCell(cell)
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
}

function TensorSliceGrid({
  handle,
  nodePath,
  shape,
}: {
  handle: string;
  nodePath: string;
  shape: number[];
}) {
  const { lang } = useAppStore();
  const ndim = shape.length;

  const [rowAxis, setRowAxis] = useState(0);
  const [colAxis, setColAxis] = useState<number | null>(ndim >= 2 ? 1 : null);
  const [fixedIndices, setFixedIndices] = useState<Record<number, number>>({});
  const [rowPage, setRowPage] = useState(0);
  const [colPage, setColPage] = useState(0);
  const rowLimit = 100;
  const colLimit = 32;

  const [data, setData] = useState<TensorSliceResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRowAxis(0);
    setColAxis(shape.length >= 2 ? 1 : null);
    setFixedIndices({});
    setRowPage(0);
    setColPage(0);
  }, [handle, nodePath, shape.length]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getTensorSlice({
      handle,
      node_path: nodePath,
      row_axis: rowAxis,
      col_axis: colAxis,
      fixed_indices: fixedIndices,
      row_offset: rowPage * rowLimit,
      row_limit: rowLimit,
      col_offset: colPage * colLimit,
      col_limit: colLimit,
    })
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setLoading(false);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(String(e));
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [handle, nodePath, rowAxis, colAxis, fixedIndices, rowPage, colPage]);

  const totalRowPages = data
    ? Math.max(1, Math.ceil(data.row_count / rowLimit))
    : 1;
  const totalColPages = data
    ? Math.max(1, Math.ceil(data.col_count / colLimit))
    : 1;

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* Tensor Slice Controls */}
      <div className="px-3 py-2 bg-[var(--bg-surface)] border-b border-[var(--border-main)] flex flex-wrap items-center gap-3 text-xs shrink-0">
        <span className="font-mono text-sky-600 dark:text-sky-300">
          Shape: [{shape.join(", ")}]
        </span>

        {ndim >= 2 && (
          <>
            <label className="flex items-center gap-1.5 text-[var(--text-muted)]">
              {t(lang, "rowAxis")}:
              <select
                value={rowAxis}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setRowAxis(next);
                  if (colAxis === next) {
                    setColAxis(next === 0 ? 1 : 0);
                  }
                  setRowPage(0);
                }}
                className="bg-[var(--bg-app)] border border-[var(--border-main)] rounded px-1.5 py-0.5 text-[var(--text-primary)] font-mono"
              >
                {shape.map((dim, ax) => (
                  <option key={ax} value={ax}>
                    axis {ax} ({dim})
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-[var(--text-muted)]">
              {t(lang, "colAxis")}:
              <select
                value={colAxis ?? 1}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setColAxis(next);
                  if (rowAxis === next) {
                    setRowAxis(next === 0 ? 1 : 0);
                  }
                  setColPage(0);
                }}
                className="bg-[var(--bg-app)] border border-[var(--border-main)] rounded px-1.5 py-0.5 text-[var(--text-primary)] font-mono"
              >
                {shape.map((dim, ax) => (
                  <option key={ax} value={ax}>
                    axis {ax} ({dim})
                  </option>
                ))}
              </select>
            </label>
          </>
        )}

        {/* Fixed index sliders for 3D+ tensors */}
        {shape.map((dim, ax) => {
          if (ax === rowAxis || ax === colAxis) return null;
          const val = fixedIndices[ax] ?? 0;
          return (
            <label
              key={ax}
              className="flex items-center gap-1.5 text-[var(--text-muted)] bg-[var(--bg-app)] px-2 py-0.5 rounded border border-[var(--border-main)]"
            >
              <span className="font-mono text-amber-600 dark:text-amber-300">
                axis {ax}:
              </span>
              <input
                type="number"
                min={0}
                max={Math.max(0, dim - 1)}
                value={val}
                onChange={(e) =>
                  setFixedIndices((prev) => ({
                    ...prev,
                    [ax]: Math.max(
                      0,
                      Math.min(dim - 1, Number(e.target.value) || 0)
                    ),
                  }))
                }
                className="w-16 bg-transparent text-[var(--text-primary)] font-mono focus:outline-none"
              />
              <span className="text-[var(--text-muted)] font-mono">
                / {dim - 1}
              </span>
            </label>
          );
        })}

        <div className="ml-auto flex items-center gap-3">
          {loading && (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500" />
          )}

          {/* Row pagination */}
          <div className="flex items-center gap-1">
            <span className="text-[var(--text-muted)]">R:</span>
            <button
              disabled={rowPage === 0}
              onClick={() => setRowPage((p) => Math.max(0, p - 1))}
              className="p-0.5 rounded bg-[var(--bg-surface-2)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono text-[var(--text-secondary)]">
              {rowPage + 1}/{totalRowPages}
            </span>
            <button
              disabled={rowPage + 1 >= totalRowPages}
              onClick={() =>
                setRowPage((p) => Math.min(totalRowPages - 1, p + 1))
              }
              className="p-0.5 rounded bg-[var(--bg-surface-2)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Col pagination */}
          {totalColPages > 1 && (
            <div className="flex items-center gap-1">
              <span className="text-[var(--text-muted)]">C:</span>
              <button
                disabled={colPage === 0}
                onClick={() => setColPage((p) => Math.max(0, p - 1))}
                className="p-0.5 rounded bg-[var(--bg-surface-2)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="font-mono text-[var(--text-secondary)]">
                {colPage + 1}/{totalColPages}
              </span>
              <button
                disabled={colPage + 1 >= totalColPages}
                onClick={() =>
                  setColPage((p) => Math.min(totalColPages - 1, p + 1))
                }
                className="p-0.5 rounded bg-[var(--bg-surface-2)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 bg-rose-500/15 text-rose-700 dark:text-rose-300 text-xs border-b border-rose-500/40">
          {error}
        </div>
      )}

      {/* 2D Matrix Grid */}
      <div className="flex-1 overflow-auto bg-[var(--bg-app)]">
        {data && data.values.length > 0 && (
          <table className="border-collapse text-xs font-mono">
            <thead className="sticky top-0 z-10 bg-[var(--bg-surface)]">
              <tr>
                <th className="px-2.5 py-1.5 border border-[var(--border-main)] text-[var(--text-muted)] text-right min-w-[60px]">
                  r \ c
                </th>
                {data.values[0].map((_, ci) => (
                  <th
                    key={ci}
                    className="px-2.5 py-1.5 border border-[var(--border-main)] text-[var(--text-muted)] text-right min-w-[84px]"
                  >
                    {data.col_offset + ci}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.values.map((row, ri) => (
                <tr
                  key={ri}
                  className={
                    ri % 2 === 0
                      ? "bg-[var(--bg-app)] hover:bg-sky-500/10"
                      : "bg-[var(--bg-row-alt)] hover:bg-sky-500/10"
                  }
                >
                  <td className="px-2.5 py-1 border border-[var(--border-subtle)] text-[var(--text-muted)] text-right bg-[var(--bg-surface)]/80">
                    {data.row_offset + ri}
                  </td>
                  {row.map((val, ci) => (
                    <td
                      key={ci}
                      className="px-2.5 py-1 border border-[var(--border-subtle)] text-right text-[var(--text-primary)] whitespace-nowrap"
                    >
                      {formatNumberOrCell(val)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function formatCell(val: unknown): string {
  if (val === null || val === undefined) return "null";
  if (typeof val === "number") {
    return Number.isInteger(val)
      ? String(val)
      : val.toFixed(5).replace(/\.?0+$/, "");
  }
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

function formatNumberOrCell(val: unknown): string {
  if (typeof val === "number") {
    if (Number.isInteger(val)) return String(val);
    return Math.abs(val) < 1e-3 && val !== 0
      ? val.toExponential(3)
      : val.toFixed(4);
  }
  return formatCell(val);
}
