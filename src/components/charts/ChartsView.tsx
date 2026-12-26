import { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts";
import {
  BarChart3,
  ChartColumnBig,
  Check,
  ChevronDown,
  LineChart as LineChartIcon,
  Loader2,
  Search,
  X,
  ZoomIn,
} from "lucide-react";
import { getHistogram, getLineChart, getTopK } from "../../lib/api";
import { t, type Lang } from "../../lib/i18n";
import type {
  DataNode,
  HistogramResponse,
  LineChartResponse,
  TopKResponse,
} from "../../lib/types";
import { useAppStore } from "../../store/useAppStore";

interface Props {
  handle: string;
  node: DataNode;
  selectedColumns?: string[];
}

type ChartType = "line" | "histogram" | "topk";

export function ChartsView({ handle, node, selectedColumns }: Props) {
  const { lang, resolvedTheme } = useAppStore();
  const isDark = resolvedTheme === "dark";
  const [chartType, setChartType] = useState<ChartType>("line");

  const columns = useMemo(() => {
    if (node.kind.type !== "table") return [];
    if (!selectedColumns) return node.kind.columns;
    const allowed = new Set(selectedColumns);
    return node.kind.columns.filter((c) => allowed.has(c.name));
  }, [node, selectedColumns]);

  const numericCols = useMemo(
    () => columns.filter((c) => c.is_numeric).map((c) => c.name),
    [columns]
  );
  const allColNames = useMemo(() => columns.map((c) => c.name), [columns]);

  // Line chart controls
  const [xColumn, setXColumn] = useState<string>("");
  const [yColumns, setYColumns] = useState<string[]>([]);
  const [emaAlpha, setEmaAlpha] = useState<number>(0);

  // Histogram controls
  const [histCol, setHistCol] = useState<string>("");
  const [bins, setBins] = useState<number>(40);
  const [logScale, setLogScale] = useState<boolean>(false);

  // Top-K controls
  const [topKCol, setTopKCol] = useState<string>("");
  const [kVal, setKVal] = useState<number>(20);
  const [topKOrder, setTopKOrder] = useState<"top" | "bottom">("top");
  const [groupOthers, setGroupOthers] = useState<boolean>(true);

  // Data state
  const [lineData, setLineData] = useState<LineChartResponse | null>(null);
  const [histData, setHistData] = useState<HistogramResponse | null>(null);
  const [topKData, setTopKData] = useState<TopKResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset defaults when node or filtered columns change
  useEffect(() => {
    setXColumn((prev) => (prev && numericCols.includes(prev) ? prev : ""));
    setYColumns((prev) => {
      const kept = prev.filter((c) => numericCols.includes(c));
      return kept.length > 0 ? kept : numericCols.slice(0, 2);
    });
    setHistCol((prev) =>
      prev && numericCols.includes(prev) ? prev : numericCols[0] ?? ""
    );
    setTopKCol((prev) =>
      prev && allColNames.includes(prev)
        ? prev
        : columns.find((c) => !c.is_numeric && !c.is_binary)?.name ??
          allColNames[0] ??
          ""
    );
  }, [handle, node.path, numericCols, allColNames, columns]);

  // Fetch data for active chart type
  useEffect(() => {
    if (node.kind.type === "group") return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    if (chartType === "line") {
      if (node.kind.type === "table" && yColumns.length === 0) {
        setLineData(null);
        setLoading(false);
        return;
      }
      getLineChart({
        handle,
        node_path: node.path,
        x_column: xColumn || null,
        y_columns: node.kind.type === "table" ? yColumns : [],
        max_points: 5000,
        ema_alpha: emaAlpha,
      })
        .then((res) => {
          if (!cancelled) {
            setLineData(res);
            setLoading(false);
          }
        })
        .catch((e) => {
          if (!cancelled) {
            setError(String(e));
            setLoading(false);
          }
        });
    } else if (chartType === "histogram") {
      if (node.kind.type === "table" && !histCol) {
        setHistData(null);
        setLoading(false);
        return;
      }
      getHistogram({
        handle,
        node_path: node.path,
        column: node.kind.type === "table" ? histCol : null,
        bins,
        max_samples: 500_000,
      })
        .then((res) => {
          if (!cancelled) {
            setHistData(res);
            setLoading(false);
          }
        })
        .catch((e) => {
          if (!cancelled) {
            setError(String(e));
            setLoading(false);
          }
        });
    } else if (chartType === "topk") {
      if (node.kind.type === "table" && !topKCol) {
        setTopKData(null);
        setLoading(false);
        return;
      }
      getTopK({
        handle,
        node_path: node.path,
        column: node.kind.type === "table" ? topKCol : null,
        k: kVal,
        order: topKOrder,
        group_others: groupOthers,
        max_samples: 500_000,
      })
        .then((res) => {
          if (!cancelled) {
            setTopKData(res);
            setLoading(false);
          }
        })
        .catch((e) => {
          if (!cancelled) {
            setError(String(e));
            setLoading(false);
          }
        });
    }

    return () => {
      cancelled = true;
    };
  }, [
    handle,
    node.path,
    node.kind.type,
    chartType,
    xColumn,
    yColumns,
    emaAlpha,
    histCol,
    bins,
    topKCol,
    kVal,
    topKOrder,
    groupOthers,
  ]);

  // Build ECharts option with full interactive zooming & Light/Dark palette
  const chartOption = useMemo<echarts.EChartsOption | null>(() => {
    const palette = isDark
      ? {
          bgExport: "#0d1117",
          tooltipBg: "#161b22",
          tooltipBorder: "#30363d",
          tooltipText: "#e6edf3",
          axisText: "#8b949e",
          labelText: "#c9d1d9",
          axisLine: "#30363d",
          splitLine: "#21262d",
          sliderBg: "#161b22",
          sliderBorder: "#30363d",
          otherBar: "#484f58",
        }
      : {
          bgExport: "#f8fafc",
          tooltipBg: "#ffffff",
          tooltipBorder: "#cbd5e1",
          tooltipText: "#0f172a",
          axisText: "#475569",
          labelText: "#334155",
          axisLine: "#cbd5e1",
          splitLine: "#e2e8f0",
          sliderBg: "#f1f5f9",
          sliderBorder: "#cbd5e1",
          otherBar: "#94a3b8",
        };

    const commonToolbox: echarts.ToolboxComponentOption = {
      right: 16,
      top: 8,
      iconStyle: { borderColor: palette.axisText },
      emphasis: { iconStyle: { borderColor: "#0284c7" } },
      feature: {
        dataZoom: {
          title: { zoom: "框选放大", back: "还原缩放" },
        },
        restore: { title: "重置" },
        saveAsImage: {
          title: "导出 PNG",
          backgroundColor: palette.bgExport,
        },
      },
    };

    if (chartType === "line" && lineData) {
      return {
        backgroundColor: "transparent",
        animation: false,
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "cross" },
          backgroundColor: palette.tooltipBg,
          borderColor: palette.tooltipBorder,
          textStyle: { color: palette.tooltipText, fontSize: 12 },
        },
        legend: {
          type: "scroll",
          top: 8,
          left: 16,
          right: 130,
          textStyle: { color: palette.labelText, fontSize: 12 },
          pageTextStyle: { color: palette.axisText },
        },
        toolbox: commonToolbox,
        grid: { left: 60, right: 40, top: 48, bottom: 72 },
        xAxis: {
          type: "value",
          name: lineData.x_label,
          nameLocation: "middle",
          nameGap: 24,
          nameTextStyle: { color: palette.axisText },
          axisLabel: { color: palette.axisText },
          axisLine: { lineStyle: { color: palette.axisLine } },
          splitLine: { lineStyle: { color: palette.splitLine } },
        },
        yAxis: {
          type: "value",
          scale: true,
          axisLabel: { color: palette.axisText },
          axisLine: { lineStyle: { color: palette.axisLine } },
          splitLine: { lineStyle: { color: palette.splitLine } },
        },
        dataZoom: [
          { type: "inside", xAxisIndex: 0, filterMode: "none" },
          { type: "inside", yAxisIndex: 0, filterMode: "none" },
          {
            type: "slider",
            xAxisIndex: 0,
            height: 22,
            bottom: 12,
            borderColor: palette.sliderBorder,
            backgroundColor: palette.sliderBg,
            fillerColor: "rgba(56, 189, 248, 0.2)",
            textStyle: { color: palette.axisText },
          },
        ],
        series: lineData.series.map((s) => ({
          name: s.name,
          type: "line",
          showSymbol: s.points.length <= 150,
          symbolSize: 4,
          sampling: "lttb",
          lineStyle: { width: 1.8 },
          data: s.points,
        })),
      };
    }

    if (chartType === "histogram" && histData) {
      const labels = histData.bins.map(
        (b) => `${formatCompact(b.start)} ~ ${formatCompact(b.end)}`
      );
      const counts = histData.bins.map((b) =>
        logScale && b.count === 0 ? null : b.count
      );

      return {
        backgroundColor: "transparent",
        animationDuration: 250,
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          backgroundColor: palette.tooltipBg,
          borderColor: palette.tooltipBorder,
          textStyle: { color: palette.tooltipText, fontSize: 12 },
        },
        toolbox: commonToolbox,
        grid: { left: 64, right: 32, top: 44, bottom: 78 },
        xAxis: {
          type: "category",
          data: labels,
          axisLabel: {
            color: palette.axisText,
            rotate: 25,
            fontSize: 10,
          },
          axisLine: { lineStyle: { color: palette.axisLine } },
        },
        yAxis: {
          type: logScale ? "log" : "value",
          name: "Count",
          nameTextStyle: { color: palette.axisText },
          axisLabel: { color: palette.axisText },
          splitLine: { lineStyle: { color: palette.splitLine } },
        },
        dataZoom: [
          { type: "inside", xAxisIndex: 0 },
          {
            type: "slider",
            xAxisIndex: 0,
            height: 22,
            bottom: 10,
            borderColor: palette.sliderBorder,
            backgroundColor: palette.sliderBg,
            fillerColor: "rgba(56, 189, 248, 0.2)",
            textStyle: { color: palette.axisText },
          },
        ],
        series: [
          {
            name: histData.label,
            type: "bar",
            barCategoryGap: "6%",
            itemStyle: {
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: "#38bdf8" },
                { offset: 1, color: "#0284c7" },
              ]),
              borderRadius: [3, 3, 0, 0],
            },
            data: counts,
          },
        ],
      };
    }

    if (chartType === "topk" && topKData) {
      const reversed = [...topKData.items].reverse();
      return {
        backgroundColor: "transparent",
        animationDuration: 250,
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          backgroundColor: palette.tooltipBg,
          borderColor: palette.tooltipBorder,
          textStyle: { color: palette.tooltipText, fontSize: 12 },
          formatter: (params: unknown) => {
            const list = params as Array<{ dataIndex: number }>;
            const idx = list?.[0]?.dataIndex ?? 0;
            const item = reversed[idx];
            if (!item) return "";
            return `<div style="font-family:monospace">
              <b>${escapeHtml(item.label)}</b><br/>
              Count: ${item.count.toLocaleString()}<br/>
              Ratio: ${(item.ratio * 100).toFixed(2)}%
            </div>`;
          },
        },
        toolbox: commonToolbox,
        grid: { left: 150, right: 80, top: 44, bottom: 52 },
        xAxis: {
          type: "value",
          axisLabel: { color: palette.axisText },
          splitLine: { lineStyle: { color: palette.splitLine } },
        },
        yAxis: {
          type: "category",
          data: reversed.map((i) =>
            i.label.length > 22 ? i.label.slice(0, 22) + "…" : i.label
          ),
          axisLabel: { color: palette.labelText, fontSize: 11 },
          axisLine: { lineStyle: { color: palette.axisLine } },
        },
        dataZoom: [
          { type: "inside", yAxisIndex: 0 },
          {
            type: "slider",
            yAxisIndex: 0,
            right: 12,
            width: 18,
            borderColor: palette.sliderBorder,
            backgroundColor: palette.sliderBg,
            fillerColor: "rgba(129, 140, 248, 0.25)",
          },
          { type: "inside", xAxisIndex: 0 },
        ],
        series: [
          {
            name: topKData.label,
            type: "bar",
            barMaxWidth: 28,
            itemStyle: {
              color: (params) => {
                const item = reversed[params.dataIndex];
                if (item?.label.startsWith("Others (")) return palette.otherBar;
                return new echarts.graphic.LinearGradient(0, 0, 1, 0, [
                  { offset: 0, color: "#6366f1" },
                  { offset: 1, color: "#38bdf8" },
                ]);
              },
              borderRadius: [0, 4, 4, 0],
            },
            label: {
              show: true,
              position: "right",
              color: palette.axisText,
              fontSize: 11,
              formatter: (p) => {
                const item = reversed[p.dataIndex];
                return item
                  ? `${item.count.toLocaleString()} (${(item.ratio * 100).toFixed(1)}%)`
                  : "";
              },
            },
            data: reversed.map((i) => i.count),
          },
        ],
      };
    }

    return null;
  }, [chartType, lineData, histData, topKData, logScale, isDark]);

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-[var(--bg-app)]">
      {/* Compact Single-Row Chart Controls Bar */}
      <div className="px-3 py-2 bg-[var(--bg-surface)] border-b border-[var(--border-main)] flex flex-wrap items-center gap-3 text-xs shrink-0">
        {/* Mode switcher */}
        <div className="flex items-center bg-[var(--bg-app)] p-0.5 rounded-md border border-[var(--border-main)]">
          <button
            onClick={() => setChartType("line")}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded cursor-pointer transition-colors ${
              chartType === "line"
                ? "bg-sky-600 text-white"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <LineChartIcon className="w-3.5 h-3.5" />
            {t(lang, "chartLine")}
          </button>
          <button
            onClick={() => setChartType("histogram")}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded cursor-pointer transition-colors ${
              chartType === "histogram"
                ? "bg-sky-600 text-white"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <ChartColumnBig className="w-3.5 h-3.5" />
            {t(lang, "chartHist")}
          </button>
          <button
            onClick={() => setChartType("topk")}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded cursor-pointer transition-colors ${
              chartType === "topk"
                ? "bg-sky-600 text-white"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            {t(lang, "chartTopK")}
          </button>
        </div>

        {/* Line controls — ALL dropdowns */}
        {chartType === "line" && (
          <>
            {node.kind.type === "table" && (
              <>
                <div className="flex items-center gap-1.5 text-[var(--text-muted)]">
                  <span>{t(lang, "xAxis")}:</span>
                  <SearchableSingleSelect
                    lang={lang}
                    value={xColumn}
                    options={[
                      { value: "", label: "Index (0..N)" },
                      ...numericCols.map((c) => ({ value: c, label: c })),
                    ]}
                    onChange={setXColumn}
                    placeholder="Index (0..N)"
                  />
                </div>

                <div className="flex items-center gap-1.5 text-[var(--text-muted)]">
                  <span>{t(lang, "yAxis")}:</span>
                  <SearchableMultiSelect
                    lang={lang}
                    options={numericCols}
                    selected={yColumns}
                    onChange={setYColumns}
                  />
                </div>
              </>
            )}

            <label className="flex items-center gap-1.5 text-[var(--text-muted)]">
              {t(lang, "emaAlpha")}:
              <input
                type="range"
                min={0}
                max={0.95}
                step={0.05}
                value={emaAlpha}
                onChange={(e) => setEmaAlpha(Number(e.target.value))}
                className="w-20 accent-sky-500"
              />
              <span className="font-mono text-[var(--text-primary)] w-8">
                {emaAlpha.toFixed(2)}
              </span>
            </label>
          </>
        )}

        {/* Histogram controls */}
        {chartType === "histogram" && (
          <>
            {node.kind.type === "table" && (
              <div className="flex items-center gap-1.5 text-[var(--text-muted)]">
                <span>{t(lang, "column")}:</span>
                <SearchableSingleSelect
                  lang={lang}
                  value={histCol}
                  options={numericCols.map((c) => ({ value: c, label: c }))}
                  onChange={setHistCol}
                  placeholder="--"
                />
              </div>
            )}
            <label className="flex items-center gap-1.5 text-[var(--text-muted)]">
              {t(lang, "bins")}:
              <input
                type="number"
                min={5}
                max={200}
                value={bins}
                onChange={(e) =>
                  setBins(
                    Math.max(5, Math.min(200, Number(e.target.value) || 40))
                  )
                }
                className="w-16 bg-[var(--bg-app)] border border-[var(--border-main)] rounded px-1.5 py-1 text-[var(--text-primary)] font-mono"
              />
            </label>
            <label className="flex items-center gap-1.5 text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={logScale}
                onChange={(e) => setLogScale(e.target.checked)}
                className="accent-sky-500"
              />
              {t(lang, "logScale")}
            </label>
          </>
        )}

        {/* Top-K controls */}
        {chartType === "topk" && (
          <>
            {node.kind.type === "table" && (
              <div className="flex items-center gap-1.5 text-[var(--text-muted)]">
                <span>{t(lang, "column")}:</span>
                <SearchableSingleSelect
                  lang={lang}
                  value={topKCol}
                  options={allColNames.map((c) => ({ value: c, label: c }))}
                  onChange={setTopKCol}
                  placeholder="--"
                />
              </div>
            )}
            <label className="flex items-center gap-1.5 text-[var(--text-muted)]">
              {t(lang, "topKCount")}:
              <input
                type="number"
                min={1}
                max={100}
                value={kVal}
                onChange={(e) =>
                  setKVal(
                    Math.max(1, Math.min(100, Number(e.target.value) || 20))
                  )
                }
                className="w-16 bg-[var(--bg-app)] border border-[var(--border-main)] rounded px-1.5 py-1 text-[var(--text-primary)] font-mono"
              />
            </label>
            <select
              value={topKOrder}
              onChange={(e) =>
                setTopKOrder(e.target.value as "top" | "bottom")
              }
              className="bg-[var(--bg-app)] border border-[var(--border-main)] rounded px-2 py-1 text-[var(--text-primary)]"
            >
              <option value="top">{t(lang, "orderTop")}</option>
              <option value="bottom">{t(lang, "orderBottom")}</option>
            </select>
            <label className="flex items-center gap-1.5 text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={groupOthers}
                onChange={(e) => setGroupOthers(e.target.checked)}
                className="accent-sky-500"
              />
              {t(lang, "groupOthers")}
            </label>
          </>
        )}

        {loading && (
          <Loader2 className="w-4 h-4 animate-spin text-sky-500 ml-auto" />
        )}
      </div>

      {/* Summary Stats Banner */}
      {chartType === "histogram" && histData && (
        <div className="px-4 py-2 bg-[var(--bg-row-alt)] border-b border-[var(--border-subtle)] flex flex-wrap gap-5 text-xs font-mono shrink-0">
          <StatBadge
            label="Count"
            value={histData.stats.total_count.toLocaleString()}
          />
          <StatBadge
            label="Valid"
            value={histData.stats.valid_count.toLocaleString()}
          />
          <StatBadge
            label="NaN"
            value={histData.stats.nan_count.toLocaleString()}
          />
          <StatBadge label="Min" value={formatCompact(histData.stats.min)} />
          <StatBadge label="Max" value={formatCompact(histData.stats.max)} />
          <StatBadge label="Mean" value={formatCompact(histData.stats.mean)} />
          <StatBadge label="Std" value={formatCompact(histData.stats.std)} />
          <StatBadge label="P50" value={formatCompact(histData.stats.p50)} />
        </div>
      )}

      {chartType === "topk" && topKData && (
        <div className="px-4 py-2 bg-[var(--bg-row-alt)] border-b border-[var(--border-subtle)] flex flex-wrap gap-5 text-xs font-mono shrink-0">
          <StatBadge
            label="Total"
            value={topKData.total_count.toLocaleString()}
          />
          <StatBadge
            label="Unique"
            value={topKData.unique_count.toLocaleString()}
          />
          <StatBadge
            label="Null"
            value={topKData.null_count.toLocaleString()}
          />
        </div>
      )}

      {error && (
        <div className="p-3 bg-rose-500/15 text-rose-700 dark:text-rose-300 text-xs border-b border-rose-500/40">
          {error}
        </div>
      )}

      {/* ECharts Interactive Canvas */}
      <div className="flex-1 relative overflow-hidden p-2">
        {chartOption ? (
          <EChartCanvas option={chartOption} />
        ) : (
          <div className="h-full flex items-center justify-center text-[var(--text-muted)] text-sm">
            {loading ? t(lang, "loading") : t(lang, "noData")}
          </div>
        )}
      </div>

      {/* Interactive Zoom Hint Footer */}
      <div className="px-3 py-1.5 bg-[var(--bg-surface)] border-t border-[var(--border-main)] flex items-center gap-2 text-[11px] text-[var(--text-muted)] shrink-0">
        <ZoomIn className="w-3.5 h-3.5 text-sky-500 dark:text-sky-400" />
        <span>{t(lang, "chartZoomTip")}</span>
      </div>
    </div>
  );
}

/** Searchable single-select dropdown for wide datasets with many columns */
function SearchableSingleSelect({
  lang,
  value,
  options,
  onChange,
  placeholder,
}: {
  lang: Lang;
  value: string;
  options: { value: string; label: string }[];
  onChange: (val: string) => void;
  placeholder: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const currentLabel =
    options.find((o) => o.value === value)?.label ?? placeholder;
  const filtered = query.trim()
    ? options.filter((o) =>
        o.label.toLowerCase().includes(query.trim().toLowerCase())
      )
    : options;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center justify-between gap-2 min-w-[180px] max-w-[280px] px-2.5 py-1 rounded bg-[var(--bg-app)] border border-[var(--border-main)] hover:border-sky-500/60 text-xs text-[var(--text-primary)] font-mono cursor-pointer transition-colors"
        title={currentLabel}
      >
        <span className="truncate">{currentLabel}</span>
        <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1 z-50 w-80 max-w-[85vw] rounded-lg bg-[var(--bg-surface)] border border-[var(--border-main)] shadow-xl overflow-hidden">
          <div className="p-2 border-b border-[var(--border-subtle)]">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2 pointer-events-none" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t(lang, "searchColumn")}
                className="w-full bg-[var(--bg-app)] border border-[var(--border-main)] focus:border-sky-500/60 rounded pl-7 pr-6 py-1 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
              {query && (
                <button
                  onClick={() => setQuery("")}
                  className="absolute right-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto p-1">
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-[var(--text-muted)]">
                --
              </div>
            ) : (
              filtered.map((opt) => {
                const active = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                      setQuery("");
                    }}
                    className={`w-full flex items-center gap-2 px-2 py-1.5 rounded text-left text-xs font-mono cursor-pointer transition-colors ${
                      active
                        ? "bg-sky-500/15 text-sky-600 dark:text-sky-300"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)]"
                    }`}
                    title={opt.label}
                  >
                    <Check
                      className={`w-3.5 h-3.5 shrink-0 ${
                        active ? "opacity-100 text-sky-500" : "opacity-0"
                      }`}
                    />
                    <span className="truncate">{opt.label}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Searchable multi-select dropdown for Line Chart Y-axis columns */
function SearchableMultiSelect({
  lang,
  options,
  selected,
  onChange,
}: {
  lang: Lang;
  options: string[];
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const selectedSet = new Set(selected);
  const trimmed = query.trim().toLowerCase();
  const filtered = trimmed
    ? options.filter((o) => o.toLowerCase().includes(trimmed))
    : options;

  const toggle = (col: string) => {
    if (selectedSet.has(col)) {
      onChange(selected.filter((c) => c !== col));
    } else {
      onChange([...selected, col]);
    }
  };

  const summaryText =
    selected.length === 0
      ? t(lang, "selectYFields")
      : selected.length === 1
      ? selected[0]
      : `${selected[0]} (+${selected.length - 1})`;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center justify-between gap-2 min-w-[200px] max-w-[320px] px-2.5 py-1 rounded bg-[var(--bg-app)] border border-[var(--border-main)] hover:border-sky-500/60 text-xs text-[var(--text-primary)] font-mono cursor-pointer transition-colors"
        title={selected.join(", ")}
      >
        <span className="truncate">{summaryText}</span>
        <span className="flex items-center gap-1 shrink-0">
          <span className="px-1.5 py-0.2 rounded bg-sky-500/15 text-sky-600 dark:text-sky-300 text-[10px]">
            {selected.length}/{options.length}
          </span>
          <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
        </span>
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1 z-50 w-96 max-w-[90vw] rounded-lg bg-[var(--bg-surface)] border border-[var(--border-main)] shadow-xl overflow-hidden">
          <div className="p-2 border-b border-[var(--border-subtle)] space-y-1.5">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2 pointer-events-none" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t(lang, "searchColumn")}
                className="w-full bg-[var(--bg-app)] border border-[var(--border-main)] focus:border-sky-500/60 rounded pl-7 pr-6 py-1 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
              {query && (
                <button
                  onClick={() => setQuery("")}
                  className="absolute right-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between text-[11px]">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const merged = new Set(selectedSet);
                    for (const c of filtered.slice(0, 20)) merged.add(c);
                    onChange(options.filter((o) => merged.has(o)));
                  }}
                  className="px-2 py-0.5 rounded bg-[var(--bg-surface-2)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                >
                  {t(lang, "selectAll")}
                  {filtered.length > 20 ? " (Top 20)" : ""}
                </button>
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className="px-2 py-0.5 rounded bg-[var(--bg-surface-2)] hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {t(lang, "clearAll")}
                </button>
              </div>
              <span className="font-mono text-[var(--text-muted)]">
                {t(lang, "selectedCount")} {selected.length}
              </span>
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto p-1 space-y-0.5">
            {filtered.map((col) => {
              const checked = selectedSet.has(col);
              return (
                <label
                  key={col}
                  className={`flex items-center gap-2 px-2 py-1.5 rounded text-xs font-mono cursor-pointer transition-colors ${
                    checked
                      ? "bg-sky-500/15 text-sky-700 dark:text-sky-200"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)]"
                  }`}
                  title={col}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggle(col)}
                    className="accent-sky-500 w-3.5 h-3.5 shrink-0 cursor-pointer"
                  />
                  <span className="truncate">{col}</span>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function EChartCanvas({ option }: { option: echarts.EChartsOption }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = echarts.init(el, undefined, { renderer: "canvas" });
    instanceRef.current = chart;

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.dispose();
      instanceRef.current = null;
    };
  }, []);

  useEffect(() => {
    instanceRef.current?.setOption(option, { notMerge: true });
  }, [option]);

  return <div ref={containerRef} className="w-full h-full" />;
}

function StatBadge({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-[var(--text-muted)]">{label}:</span>
      <span className="text-sky-600 dark:text-sky-300">{value}</span>
    </div>
  );
}

function formatCompact(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  if (Math.abs(v) >= 1e5 || (Math.abs(v) > 0 && Math.abs(v) < 1e-3)) {
    return v.toExponential(2);
  }
  return Number(v.toFixed(4)).toString();
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
