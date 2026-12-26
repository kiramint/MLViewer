import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Maximize2,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { countImages, getImageMeta, renderImage } from "../../lib/api";
import { t } from "../../lib/i18n";
import type {
  ChannelLayout,
  Colormap,
  DataNode,
  DecodedImageFrame,
  ImageMetaResponse,
  ImageSliceMode,
  MemoryOrder,
  NormalizeMode,
} from "../../lib/types";
import { useAppStore } from "../../store/useAppStore";

interface Props {
  handle: string;
  node: DataNode;
  selectedColumns?: string[];
}

export function ImagePreviewView({ handle, node, selectedColumns }: Props) {
  const { lang } = useAppStore();

  const [meta, setMeta] = useState<ImageMetaResponse | null>(null);
  const [totalImages, setTotalImages] = useState(0);
  const [mode, setMode] = useState<ImageSliceMode>("row_wise");
  const [column, setColumn] = useState<string | null>(null);
  const [width, setWidth] = useState<string>("");
  const [height, setHeight] = useState<string>("");
  const [channels, setChannels] = useState<number>(1);
  const [layout, setLayout] = useState<ChannelLayout>("hwc");
  const [order, setOrder] = useState<MemoryOrder>("c");
  const [transpose, setTranspose] = useState(false);
  const [normalize, setNormalize] = useState<NormalizeMode>("auto_min_max");
  const [colormap, setColormap] = useState<Colormap>("gray");

  const [page, setPage] = useState(0);
  const pageSize = 16;
  const [frames, setFrames] = useState<Record<number, DecodedImageFrame>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [inspectedIdx, setInspectedIdx] = useState<number | null>(null);
  const [inspectedFrame, setInspectedFrame] =
    useState<DecodedImageFrame | null>(null);

  // Inspect node metadata when node changes
  useEffect(() => {
    let cancelled = false;
    setError(null);
    setInspectedIdx(null);
    setInspectedFrame(null);
    setFrames({});
    setPage(0);

    getImageMeta(handle, node.path)
      .then((res) => {
        if (cancelled) return;
        setMeta(res);
        setMode(res.suggested_mode);
        setTotalImages(res.total_images);
        setWidth(res.suggested_width ? String(res.suggested_width) : "");
        setHeight(res.suggested_height ? String(res.suggested_height) : "");
        setChannels(res.suggested_channels);
        setLayout(res.suggested_layout);
        setColumn(res.available_binary_columns[0] ?? null);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [handle, node.path]);

  // Recount images when mode or column changes
  useEffect(() => {
    let cancelled = false;
    countImages(handle, node.path, mode, column)
      .then((cnt) => {
        if (!cancelled) {
          setTotalImages(cnt);
          setPage(0);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [handle, node.path, mode, column]);

  const parsedW = width.trim() ? Math.max(1, parseInt(width, 10) || 1) : null;
  const parsedH = height.trim() ? Math.max(1, parseInt(height, 10) || 1) : null;

  // Render current page of thumbnails
  useEffect(() => {
    if (totalImages === 0) {
      setFrames({});
      return;
    }
    if (mode === "binary_column" && !column) {
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const start = page * pageSize;
    const end = Math.min(totalImages, start + pageSize);
    const indices = Array.from({ length: end - start }, (_, i) => start + i);

    Promise.all(
      indices.map(async (idx) => {
        const frame = await renderImage(
          {
            handle,
            node_path: node.path,
            mode,
            index: idx,
            column,
            width: parsedW,
            height: parsedH,
            channels,
            layout,
            order,
            transpose,
            normalize,
            colormap,
          },
          false
        );
        return [idx, frame] as const;
      })
    )
      .then((pairs) => {
        if (cancelled) return;
        const map: Record<number, DecodedImageFrame> = {};
        for (const [idx, f] of pairs) {
          map[idx] = f;
        }
        setFrames(map);
        setLoading(false);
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
  }, [
    handle,
    node.path,
    mode,
    column,
    parsedW,
    parsedH,
    channels,
    layout,
    order,
    transpose,
    normalize,
    colormap,
    page,
    totalImages,
  ]);

  // Fetch high-detail frame with raw float values when inspecting a single image
  useEffect(() => {
    if (inspectedIdx === null) {
      setInspectedFrame(null);
      return;
    }
    let cancelled = false;
    renderImage(
      {
        handle,
        node_path: node.path,
        mode,
        index: inspectedIdx,
        column,
        width: parsedW,
        height: parsedH,
        channels,
        layout,
        order,
        transpose,
        normalize,
        colormap,
      },
      true
    )
      .then((frame) => {
        if (!cancelled) setInspectedFrame(frame);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    handle,
    node.path,
    mode,
    column,
    parsedW,
    parsedH,
    channels,
    layout,
    order,
    transpose,
    normalize,
    colormap,
    inspectedIdx,
  ]);

  const totalPages = Math.max(1, Math.ceil(totalImages / pageSize));
  const tableColumns =
    node.kind.type === "table"
      ? selectedColumns
        ? node.kind.columns.filter((c) => selectedColumns.includes(c.name))
        : node.kind.columns
      : [];

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-[var(--bg-app)]">
      {/* Controls Bar */}
      <div className="px-3 py-2 bg-[var(--bg-surface)] border-b border-[var(--border-main)] flex flex-wrap items-center gap-2.5 text-xs shrink-0">
        {/* Extract Mode */}
        <label className="flex items-center gap-1.5 text-[var(--text-muted)]">
          {t(lang, "imageMode")}:
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as ImageSliceMode)}
            className="bg-[var(--bg-app)] border border-[var(--border-main)] rounded px-2 py-1 text-[var(--text-primary)]"
          >
            {node.kind.type === "tensor" && (
              <>
                <option value="row_wise">{t(lang, "rowWise")}</option>
                <option value="col_wise">{t(lang, "colWise")}</option>
                <option value="batch_axis">{t(lang, "batchAxis")}</option>
              </>
            )}
            {node.kind.type === "table" && (
              <>
                <option value="binary_column">{t(lang, "binaryColumn")}</option>
                <option value="row_wise">{t(lang, "rowWise")} (List)</option>
              </>
            )}
          </select>
        </label>

        {/* Column selector for tabular data */}
        {node.kind.type === "table" && (
          <label className="flex items-center gap-1.5 text-[var(--text-muted)]">
            {t(lang, "column")}:
            <select
              value={column ?? ""}
              onChange={(e) => setColumn(e.target.value || null)}
              className="bg-[var(--bg-app)] border border-[var(--border-main)] rounded px-2 py-1 text-[var(--text-primary)] max-w-[240px]"
            >
              <option value="">--</option>
              {tableColumns.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name} ({c.dtype})
                </option>
              ))}
            </select>
          </label>
        )}

        {/* Reshape controls (for numeric arrays) */}
        {mode !== "binary_column" && (
          <>
            <label className="flex items-center gap-1 text-[var(--text-muted)]">
              {t(lang, "width")}:
              <input
                type="number"
                min={1}
                placeholder="auto"
                value={width}
                onChange={(e) => setWidth(e.target.value)}
                className="w-16 bg-[var(--bg-app)] border border-[var(--border-main)] rounded px-1.5 py-1 text-[var(--text-primary)] font-mono"
              />
            </label>
            <label className="flex items-center gap-1 text-[var(--text-muted)]">
              {t(lang, "height")}:
              <input
                type="number"
                min={1}
                placeholder="auto"
                value={height}
                onChange={(e) => setHeight(e.target.value)}
                className="w-16 bg-[var(--bg-app)] border border-[var(--border-main)] rounded px-1.5 py-1 text-[var(--text-primary)] font-mono"
              />
            </label>
            <label className="flex items-center gap-1 text-[var(--text-muted)]">
              {t(lang, "channels")}:
              <select
                value={channels}
                onChange={(e) => setChannels(Number(e.target.value))}
                className="bg-[var(--bg-app)] border border-[var(--border-main)] rounded px-1.5 py-1 text-[var(--text-primary)] font-mono"
              >
                <option value={1}>1 (Gray)</option>
                <option value={3}>3 (RGB)</option>
                <option value={4}>4 (RGBA)</option>
              </select>
            </label>
            <label className="flex items-center gap-1 text-[var(--text-muted)]">
              {t(lang, "layout")}:
              <select
                value={layout}
                onChange={(e) => setLayout(e.target.value as ChannelLayout)}
                className="bg-[var(--bg-app)] border border-[var(--border-main)] rounded px-1.5 py-1 text-[var(--text-primary)] font-mono"
              >
                <option value="hwc">HWC</option>
                <option value="chw">CHW</option>
              </select>
            </label>
            <label className="flex items-center gap-1 text-[var(--text-muted)]">
              {t(lang, "order")}:
              <select
                value={order}
                onChange={(e) => setOrder(e.target.value as MemoryOrder)}
                className="bg-[var(--bg-app)] border border-[var(--border-main)] rounded px-1.5 py-1 text-[var(--text-primary)] font-mono"
              >
                <option value="c">C</option>
                <option value="f">F</option>
              </select>
            </label>
            <label className="flex items-center gap-1 text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={transpose}
                onChange={(e) => setTranspose(e.target.checked)}
                className="accent-sky-500"
              />
              {t(lang, "transpose")}
            </label>
            <label className="flex items-center gap-1 text-[var(--text-muted)]">
              {t(lang, "normalize")}:
              <select
                value={normalize}
                onChange={(e) => setNormalize(e.target.value as NormalizeMode)}
                className="bg-[var(--bg-app)] border border-[var(--border-main)] rounded px-1.5 py-1 text-[var(--text-primary)]"
              >
                <option value="auto_min_max">Auto Min-Max</option>
                <option value="raw255">Raw 0–255</option>
                <option value="float01">Float 0–1</option>
                <option value="percentile">Percentile 1–99%</option>
              </select>
            </label>
            {channels === 1 && (
              <label className="flex items-center gap-1 text-[var(--text-muted)]">
                {t(lang, "colormap")}:
                <select
                  value={colormap}
                  onChange={(e) => setColormap(e.target.value as Colormap)}
                  className="bg-[var(--bg-app)] border border-[var(--border-main)] rounded px-1.5 py-1 text-[var(--text-primary)]"
                >
                  <option value="gray">Gray</option>
                  <option value="viridis">Viridis</option>
                  <option value="magma">Magma</option>
                  <option value="plasma">Plasma</option>
                  <option value="turbo">Turbo</option>
                  <option value="jet">Jet</option>
                </select>
              </label>
            )}
          </>
        )}

        {/* Pagination */}
        <div className="ml-auto flex items-center gap-2">
          {loading && (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500" />
          )}
          <span className="text-[var(--text-muted)] font-mono">
            {totalImages.toLocaleString()} imgs
          </span>
          <button
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="p-1 rounded bg-[var(--bg-surface-2)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="font-mono text-[var(--text-secondary)]">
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

      {/* Main Content: Gallery + Optional Inspector */}
      <div className="flex-1 flex overflow-hidden">
        <div className="flex-1 overflow-y-auto p-4">
          {totalImages === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-[var(--text-muted)] text-sm gap-2">
              <p>当前节点没有可预览的图像数据</p>
              {meta?.shape && (
                <p className="text-xs font-mono opacity-70">
                  Shape: [{meta.shape.join(", ")}]
                </p>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-3">
              {Object.entries(frames)
                .sort(([a], [b]) => Number(a) - Number(b))
                .map(([idxStr, frame]) => {
                  const idx = Number(idxStr);
                  const selected = inspectedIdx === idx;
                  return (
                    <div
                      key={idx}
                      onClick={() => setInspectedIdx(idx)}
                      className={`group rounded-lg bg-[var(--bg-surface)] border overflow-hidden cursor-pointer transition-all ${
                        selected
                          ? "border-sky-500 ring-1 ring-sky-500/50"
                          : "border-[var(--border-main)] hover:border-sky-500/60"
                      }`}
                    >
                      <div className="aspect-square bg-[var(--bg-canvas)] flex items-center justify-center p-2 relative">
                        <FrameCanvas frame={frame} />
                        <div className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 transition-opacity bg-black/70 p-1 rounded">
                          <Maximize2 className="w-3 h-3 text-slate-200" />
                        </div>
                      </div>
                      <div className="px-2 py-1.5 flex items-center justify-between text-[11px] font-mono text-[var(--text-muted)] border-t border-[var(--border-subtle)]">
                        <span className="text-[var(--text-primary)]">
                          #{idx}
                        </span>
                        <span>
                          {frame.width}×{frame.height}
                        </span>
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </div>

        {/* Single Image Interactive Inspector */}
        {inspectedIdx !== null && inspectedFrame && (
          <ImageInspectorPane
            index={inspectedIdx}
            total={totalImages}
            frame={inspectedFrame}
            onClose={() => setInspectedIdx(null)}
            onNavigate={(next) => setInspectedIdx(next)}
          />
        )}
      </div>
    </div>
  );
}

function FrameCanvas({ frame }: { frame: DecodedImageFrame }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = frame.width;
    canvas.height = frame.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const imgData = new ImageData(
      new Uint8ClampedArray(frame.rgba),
      frame.width,
      frame.height
    );
    ctx.putImageData(imgData, 0, 0);
  }, [frame]);

  return (
    <canvas
      ref={ref}
      className="max-w-full max-h-full object-contain"
      style={{
        imageRendering: frame.width <= 128 ? "pixelated" : "auto",
        width: "100%",
        height: "100%",
      }}
    />
  );
}

function ImageInspectorPane({
  index,
  total,
  frame,
  onClose,
  onNavigate,
}: {
  index: number;
  total: number;
  frame: DecodedImageFrame;
  onClose: () => void;
  onNavigate: (next: number) => void;
}) {
  const { lang } = useAppStore();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    y: number;
    values: number[];
  } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = frame.width;
    canvas.height = frame.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const imgData = new ImageData(
      new Uint8ClampedArray(frame.rgba),
      frame.width,
      frame.height
    );
    ctx.putImageData(imgData, 0, 0);
  }, [frame]);

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
    setZoom((z) => Math.max(0.25, Math.min(32, z * factor)));
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (dragging) {
      setPan({
        x: dragStart.current.panX + (e.clientX - dragStart.current.x),
        y: dragStart.current.panY + (e.clientY - dragStart.current.y),
      });
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const px = Math.floor(((e.clientX - rect.left) / rect.width) * frame.width);
    const py = Math.floor(((e.clientY - rect.top) / rect.height) * frame.height);
    if (px >= 0 && px < frame.width && py >= 0 && py < frame.height) {
      const ch = frame.channels;
      const values: number[] = [];
      if (frame.rawValues) {
        const base = (py * frame.width + px) * ch;
        for (let c = 0; c < ch; c++) {
          values.push(frame.rawValues[base + c]);
        }
      } else {
        const base = (py * frame.width + px) * 4;
        for (let c = 0; c < Math.min(ch, 4); c++) {
          values.push(frame.rgba[base + c]);
        }
      }
      setHoverInfo({ x: px, y: py, values });
    } else {
      setHoverInfo(null);
    }
  };

  return (
    <div className="w-[460px] bg-[var(--bg-surface)] border-l border-[var(--border-main)] flex flex-col shrink-0">
      {/* Header */}
      <div className="px-3 py-2 border-b border-[var(--border-main)] flex items-center justify-between text-xs">
        <div className="flex items-center gap-2 font-mono">
          <span className="text-sky-600 dark:text-sky-300 font-semibold">
            Image #{index}
          </span>
          <span className="text-[var(--text-muted)]">
            {frame.width}×{frame.height}×{frame.channels}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            disabled={index <= 0}
            onClick={() => onNavigate(index - 1)}
            className="p-1 rounded bg-[var(--bg-surface-2)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            disabled={index + 1 >= total}
            onClick={() => onNavigate(index + 1)}
            className="p-1 rounded bg-[var(--bg-surface-2)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setZoom((z) => Math.min(32, z * 1.4))}
            className="p-1 rounded bg-[var(--bg-surface-2)] hover:bg-[var(--bg-hover)] cursor-pointer"
            title="Zoom In"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setZoom((z) => Math.max(0.25, z / 1.4))}
            className="p-1 rounded bg-[var(--bg-surface-2)] hover:bg-[var(--bg-hover)] cursor-pointer"
            title="Zoom Out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={resetView}
            className="p-1 rounded bg-[var(--bg-surface-2)] hover:bg-[var(--bg-hover)] cursor-pointer"
            title={t(lang, "resetZoom")}
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer ml-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Interactive Canvas Viewport */}
      <div
        ref={containerRef}
        onWheel={handleWheel}
        onMouseDown={(e) => {
          setDragging(true);
          dragStart.current = {
            x: e.clientX,
            y: e.clientY,
            panX: pan.x,
            panY: pan.y,
          };
        }}
        onMouseUp={() => setDragging(false)}
        onMouseLeave={() => {
          setDragging(false);
          setHoverInfo(null);
        }}
        onMouseMove={handleMouseMove}
        className="flex-1 bg-[var(--bg-canvas)] overflow-hidden flex items-center justify-center relative cursor-grab active:cursor-grabbing select-none"
      >
        <canvas
          ref={canvasRef}
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            imageRendering:
              zoom >= 2 || frame.width <= 128 ? "pixelated" : "auto",
            maxWidth: "88%",
            maxHeight: "88%",
          }}
          className="shadow-xl border border-[var(--border-main)]"
        />
        <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-black/70 text-[11px] font-mono text-slate-200">
          {(zoom * 100).toFixed(0)}%
        </div>
      </div>

      {/* Pixel Value HUD */}
      <div className="px-3 py-2.5 border-t border-[var(--border-main)] bg-[var(--bg-app)] text-xs font-mono space-y-1">
        <div className="flex justify-between text-[var(--text-muted)]">
          <span>
            Range: [{frame.rawMin.toFixed(4)}, {frame.rawMax.toFixed(4)}]
          </span>
        </div>
        <div className="text-sky-600 dark:text-sky-300 min-h-[18px]">
          {hoverInfo ? (
            <>
              ({hoverInfo.x}, {hoverInfo.y}) = [
              {hoverInfo.values
                .map((v) => (Number.isInteger(v) ? v : v.toFixed(4)))
                .join(", ")}
              ]
            </>
          ) : (
            <span className="text-[var(--text-muted)] font-sans text-[11px]">
              {t(lang, "zoomHint")}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
