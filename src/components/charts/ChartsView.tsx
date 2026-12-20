import { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts";
import {
  BarChart3,
  ChartColumnBig,
  LineChart as LineChartIcon,
  Loader2,
  ZoomIn,
} from "lucide-react";
import { getHistogram, getLineChart, getTopK } from "../../lib/api";
import { t } from "../../lib/i18n";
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
  const { lang } = useAppStore();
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

  // Reset defaults when node changes
  useEffect(() => {
    setXColumn("");
    setYColumns(numericCols.slice(0, 2));
    setHistCol(numericCols[0] ?? "");
    setTopKCol(
      columns.find((c) => !c.is_numeric && !c.is_binary)?.name ??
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

  const toggleYCol = (col: string) => {
    setYColumns((prev) =>
      prev.includes(col) ? prev.filter((c) => c !== col) : [...prev, col]
    );
  };

  // Build ECharts option with full interactive zooming (wheel + slider + box zoom)
  const chartOption = useMemo<echarts.EChartsOption | null>(() => {
    const commonToolbox: echarts.ToolboxComponentOption = {
      right: 16,
      top: 8,
      iconStyle: { borderColor: "#8b949e" },
      emphasis: { iconStyle: { borderColor: "#38bdf8" } },
      feature: {
        dataZoom: {
          title: { zoom: "框选放大", back: "还原缩放" },
        },
        restore: { title: "重置" },
        saveAsImage: {
          title: "导出 PNG",
          backgroundColor: "#0d1117",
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
          backgroundColor: "#161b22",
          borderColor: "#30363d",
          textStyle: { color: "#e6edf3", fontSize: 12 },
        },
        legend: {
          top: 8,
          left: 16,
          textStyle: { color: "#c9d1d9", fontSize: 12 },
        },
        toolbox: commonToolbox,
        grid: { left: 60, right: 40, top: 48, bottom: 72 },
        xAxis: {
          type: "value",
          name: lineData.x_label,
          nameLocation: "middle",
          nameGap: 24,
          nameTextStyle: { color: "#8b949e" },
          axisLabel: { color: "#8b949e" },
          splitLine: { lineStyle: { color: "#21262d" } },
        },
        yAxis: {
          type: "value",
          scale: true,
          axisLabel: { color: "#8b949e" },
          splitLine: { lineStyle: { color: "#21262d" } },
        },
        dataZoom: [
          { type: "inside", xAxisIndex: 0, filterMode: "none" },
          { type: "inside", yAxisIndex: 0, filterMode: "none" },
          {
            type: "slider",
            xAxisIndex: 0,
            height: 22,
            bottom: 12,
            borderColor: "#30363d",
            backgroundColor: "#161b22",
            fillerColor: "rgba(56, 189, 248, 0.2)",
            textStyle: { color: "#8b949e" },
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
      const counts = histData.bins.map((b) => (logScale && b.count === 0 ? null : b.count));

      return {
        backgroundColor: "transparent",
        animationDuration: 250,
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          backgroundColor: "#161b22",
          borderColor: "#30363d",
          textStyle: { color: "#e6edf3", fontSize: 12 },
        },
        toolbox: commonToolbox,
        grid: { left: 64, right: 32, top: 44, bottom: 78 },
        xAxis: {
          type: "category",
          data: labels,
          axisLabel: {
            color: "#8b949e",
            rotate: 25,
            fontSize: 10,
          },
          axisLine: { lineStyle: { color: "#30363d" } },
        },
        yAxis: {
          type: logScale ? "log" : "value",
          name: "Count",
          nameTextStyle: { color: "#8b949e" },
          axisLabel: { color: "#8b949e" },
          splitLine: { lineStyle: { color: "#21262d" } },
        },
        dataZoom: [
          { type: "inside", xAxisIndex: 0 },
          {
            type: "slider",
            xAxisIndex: 0,
            height: 22,
            bottom: 10,
            borderColor: "#30363d",
            backgroundColor: "#161b22",
            fillerColor: "rgba(56, 189, 248, 0.2)",
            textStyle: { color: "#8b949e" },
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
          backgroundColor: "#161b22",
          borderColor: "#30363d",
          textStyle: { color: "#e6edf3", fontSize: 12 },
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
          axisLabel: { color: "#8b949e" },
          splitLine: { lineStyle: { color: "#21262d" } },
        },
        yAxis: {
          type: "category",
          data: reversed.map((i) =>
            i.label.length > 22 ? i.label.slice(0, 22) + "…" : i.label
          ),
          axisLabel: { color: "#c9d1d9", fontSize: 11 },
          axisLine: { lineStyle: { color: "#30363d" } },
        },
        dataZoom: [
          { type: "inside", yAxisIndex: 0 },
          {
            type: "slider",
            yAxisIndex: 0,
            right: 12,
            width: 18,
            borderColor: "#30363d",
            backgroundColor: "#161b22",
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
                if (item?.label.startsWith("Others (")) return "#484f58";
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
              color: "#8b949e",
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
  }, [chartType, lineData, histData, topKData, logScale]);

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-[#0d1117]">
      {/* Chart Type & Config Bar */}
      <div className="px-3 py-2 bg-[#161b22] border-b border-[#30363d] flex flex-wrap items-center gap-3 text-xs shrink-0">
        {/* Mode switcher */}
        <div className="flex items-center bg-[#0d1117] p-0.5 rounded-md border border-[#30363d]">
          <button
            onClick={() => setChartType("line")}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded cursor-pointer transition-colors ${
              chartType === "line"
                ? "bg-sky-600 text-white"
                : "text-slate-400 hover:text-slate-200"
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
                : "text-slate-400 hover:text-slate-200"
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
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            {t(lang, "chartTopK")}
          </button>
        </div>

        {/* Line controls */}
        {chartType === "line" && (
          <>
            {node.kind.type === "table" && (
              <>
                <label className="flex items-center gap-1.5 text-slate-400">
                  {t(lang, "xAxis")}:
                  <select
                    value={xColumn}
                    onChange={(e) => setXColumn(e.target.value)}
                    className="bg-[#0d1117] border border-[#30363d] rounded px-2 py-1 text-slate-200"
                  >
                    <option value="">Index (0..N)</option>
                    {numericCols.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="flex items-center gap-1 flex-wrap">
                  <span className="text-slate-400">{t(lang, "yAxis")}:</span>
                  {numericCols.map((c) => {
                    const active = yColumns.includes(c);
                    return (
                      <button
                        key={c}
                        onClick={() => toggleYCol(c)}
                        className={`px-2 py-0.5 rounded border text-[11px] font-mono cursor-pointer transition-colors ${
                          active
                            ? "bg-sky-500/20 border-sky-500/60 text-sky-200"
                            : "bg-[#0d1117] border-[#30363d] text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        {c}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            <label className="flex items-center gap-1.5 text-slate-400">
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
              <span className="font-mono text-slate-300 w-8">
                {emaAlpha.toFixed(2)}
              </span>
            </label>
          </>
        )}

        {/* Histogram controls */}
        {chartType === "histogram" && (
          <>
            {node.kind.type === "table" && (
              <label className="flex items-center gap-1.5 text-slate-400">
                {t(lang, "column")}:
                <select
                  value={histCol}
                  onChange={(e) => setHistCol(e.target.value)}
                  className="bg-[#0d1117] border border-[#30363d] rounded px-2 py-1 text-slate-200"
                >
                  {numericCols.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="flex items-center gap-1.5 text-slate-400">
              {t(lang, "bins")}:
              <input
                type="number"
                min={5}
                max={200}
                value={bins}
                onChange={(e) =>
                  setBins(Math.max(5, Math.min(200, Number(e.target.value) || 40)))
                }
                className="w-16 bg-[#0d1117] border border-[#30363d] rounded px-1.5 py-1 text-slate-200 font-mono"
              />
            </label>
            <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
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
              <label className="flex items-center gap-1.5 text-slate-400">
                {t(lang, "column")}:
                <select
                  value={topKCol}
                  onChange={(e) => setTopKCol(e.target.value)}
                  className="bg-[#0d1117] border border-[#30363d] rounded px-2 py-1 text-slate-200"
                >
                  {allColNames.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="flex items-center gap-1.5 text-slate-400">
              {t(lang, "topKCount")}:
              <input
                type="number"
                min={1}
                max={100}
                value={kVal}
                onChange={(e) =>
                  setKVal(Math.max(1, Math.min(100, Number(e.target.value) || 20)))
                }
                className="w-16 bg-[#0d1117] border border-[#30363d] rounded px-1.5 py-1 text-slate-200 font-mono"
              />
            </label>
            <select
              value={topKOrder}
              onChange={(e) => setTopKOrder(e.target.value as "top" | "bottom")}
              className="bg-[#0d1117] border border-[#30363d] rounded px-2 py-1 text-slate-200"
            >
              <option value="top">{t(lang, "orderTop")}</option>
              <option value="bottom">{t(lang, "orderBottom")}</option>
            </select>
            <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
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
          <Loader2 className="w-4 h-4 animate-spin text-sky-400 ml-auto" />
        )}
      </div>

      {/* Summary Stats Banner */}
      {chartType === "histogram" && histData && (
        <div className="px-4 py-2 bg-[#11161d] border-b border-[#21262d] flex flex-wrap gap-5 text-xs font-mono shrink-0">
          <StatBadge label="Count" value={histData.stats.total_count.toLocaleString()} />
          <StatBadge label="Valid" value={histData.stats.valid_count.toLocaleString()} />
          <StatBadge label="NaN" value={histData.stats.nan_count.toLocaleString()} />
          <StatBadge label="Min" value={formatCompact(histData.stats.min)} />
          <StatBadge label="Max" value={formatCompact(histData.stats.max)} />
          <StatBadge label="Mean" value={formatCompact(histData.stats.mean)} />
          <StatBadge label="Std" value={formatCompact(histData.stats.std)} />
          <StatBadge label="P50" value={formatCompact(histData.stats.p50)} />
        </div>
      )}

      {chartType === "topk" && topKData && (
        <div className="px-4 py-2 bg-[#11161d] border-b border-[#21262d] flex flex-wrap gap-5 text-xs font-mono shrink-0">
          <StatBadge label="Total" value={topKData.total_count.toLocaleString()} />
          <StatBadge label="Unique" value={topKData.unique_count.toLocaleString()} />
          <StatBadge label="Null" value={topKData.null_count.toLocaleString()} />
        </div>
      )}

      {error && (
        <div className="p-3 bg-rose-950/50 text-rose-300 text-xs border-b border-rose-800">
          {error}
        </div>
      )}

      {/* ECharts Interactive Canvas */}
      <div className="flex-1 relative overflow-hidden p-2">
        {chartOption ? (
          <EChartCanvas option={chartOption} />
        ) : (
          <div className="h-full flex items-center justify-center text-slate-500 text-sm">
            {loading ? t(lang, "loading") : t(lang, "noData")}
          </div>
        )}
      </div>

      {/* Interactive Zoom Hint Footer */}
      <div className="px-3 py-1.5 bg-[#161b22] border-t border-[#30363d] flex items-center gap-2 text-[11px] text-slate-400 shrink-0">
        <ZoomIn className="w-3.5 h-3.5 text-sky-400" />
        <span>{t(lang, "chartZoomTip")}</span>
      </div>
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
      <span className="text-slate-500">{label}:</span>
      <span className="text-sky-300">{value}</span>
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
