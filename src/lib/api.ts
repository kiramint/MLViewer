import { invoke } from "@tauri-apps/api/core";
import type {
  DecodedImageFrame,
  HistogramRequest,
  HistogramResponse,
  ImageMetaResponse,
  ImageRenderRequest,
  ImageSliceMode,
  LineChartRequest,
  LineChartResponse,
  OpenDatasetResponse,
  TableSliceResponse,
  TensorSliceRequest,
  TensorSliceResponse,
  TopKRequest,
  TopKResponse,
} from "./types";

export async function openDataset(path: string): Promise<OpenDatasetResponse> {
  return invoke<OpenDatasetResponse>("open_dataset", { path });
}

export async function closeDataset(handle: string): Promise<void> {
  return invoke<void>("close_dataset", { handle });
}

export async function getTableSlice(
  handle: string,
  nodePath: string,
  offset: number,
  limit: number
): Promise<TableSliceResponse> {
  return invoke<TableSliceResponse>("get_table_slice", {
    handle,
    nodePath,
    offset,
    limit,
  });
}

export async function getTensorSlice(
  req: TensorSliceRequest
): Promise<TensorSliceResponse> {
  return invoke<TensorSliceResponse>("get_tensor_slice", { req });
}

export async function getImageMeta(
  handle: string,
  nodePath: string
): Promise<ImageMetaResponse> {
  return invoke<ImageMetaResponse>("get_image_meta", { handle, nodePath });
}

export async function countImages(
  handle: string,
  nodePath: string,
  mode: ImageSliceMode,
  column: string | null
): Promise<number> {
  return invoke<number>("count_images", { handle, nodePath, mode, column });
}

export async function renderImage(
  req: ImageRenderRequest,
  includeRaw = false
): Promise<DecodedImageFrame> {
  const buf = await invoke<ArrayBuffer>("render_image", {
    req,
    includeRaw,
  });
  return decodeImageFrame(buf, includeRaw);
}

export function decodeImageFrame(
  buf: ArrayBuffer,
  includeRaw: boolean
): DecodedImageFrame {
  const view = new DataView(buf);
  const width = view.getUint32(0, true);
  const height = view.getUint32(4, true);
  const channels = view.getUint32(8, true);
  const rawMin = view.getFloat64(12, true);
  const rawMax = view.getFloat64(20, true);
  const rgbaByteLen = width * height * 4;
  const rgba = new Uint8ClampedArray(buf, 28, rgbaByteLen);

  let rawValues: Float32Array | undefined;
  const rawOffset = 28 + rgbaByteLen;
  if (includeRaw && buf.byteLength >= rawOffset + width * height * channels * 4) {
    rawValues = new Float32Array(buf, rawOffset, width * height * channels);
  }

  return { width, height, channels, rawMin, rawMax, rgba, rawValues };
}

export async function getLineChart(
  req: LineChartRequest
): Promise<LineChartResponse> {
  return invoke<LineChartResponse>("get_line_chart", { req });
}

export async function getHistogram(
  req: HistogramRequest
): Promise<HistogramResponse> {
  return invoke<HistogramResponse>("get_histogram", { req });
}

export async function getTopK(req: TopKRequest): Promise<TopKResponse> {
  return invoke<TopKResponse>("get_topk", { req });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(2)} ${units[i]}`;
}
