export type DatasetFormat =
  | "parquet"
  | "arrow"
  | "csv"
  | "hdf5"
  | "zarr"
  | "npz"
  | "npy";

export interface ColumnInfo {
  name: string;
  dtype: string;
  nullable: boolean;
  is_numeric: boolean;
  is_binary: boolean;
}

export type NodeKind =
  | { type: "group"; children: DataNode[] }
  | { type: "table"; num_rows: number; columns: ColumnInfo[] }
  | {
      type: "tensor";
      shape: number[];
      dtype: string;
      chunks: number[] | null;
      total_elements: number;
    };

export interface DataNode {
  id: string;
  name: string;
  path: string;
  kind: NodeKind;
  attributes: Record<string, unknown>;
}

export interface OpenDatasetResponse {
  handle: string;
  file_name: string;
  file_path: string;
  file_size: number;
  format: DatasetFormat;
  root: DataNode;
}

export interface TableSliceResponse {
  columns: ColumnInfo[];
  rows: unknown[][];
  total_rows: number;
  offset: number;
}

export interface TensorSliceRequest {
  handle: string;
  node_path: string;
  row_axis: number;
  col_axis: number | null;
  fixed_indices: Record<number, number>;
  row_offset: number;
  row_limit: number;
  col_offset: number;
  col_limit: number;
}

export interface TensorSliceResponse {
  shape: number[];
  dtype: string;
  row_count: number;
  col_count: number;
  row_offset: number;
  col_offset: number;
  values: unknown[][];
}

export type ImageSliceMode =
  | "row_wise"
  | "col_wise"
  | "batch_axis"
  | "binary_column";

export type ChannelLayout = "hwc" | "chw";
export type MemoryOrder = "c" | "f";
export type NormalizeMode = "auto_min_max" | "raw255" | "float01" | "percentile";
export type Colormap = "gray" | "viridis" | "magma" | "plasma" | "turbo" | "jet";

export interface ImageMetaResponse {
  total_images: number;
  suggested_mode: ImageSliceMode;
  suggested_width: number | null;
  suggested_height: number | null;
  suggested_channels: number;
  suggested_layout: ChannelLayout;
  available_binary_columns: string[];
  shape: number[] | null;
}

export interface ImageRenderRequest {
  handle: string;
  node_path: string;
  mode: ImageSliceMode;
  index: number;
  column: string | null;
  width: number | null;
  height: number | null;
  channels: number | null;
  layout: ChannelLayout;
  order: MemoryOrder;
  transpose: boolean;
  normalize: NormalizeMode;
  colormap: Colormap;
}

export interface DecodedImageFrame {
  width: number;
  height: number;
  channels: number;
  rawMin: number;
  rawMax: number;
  rgba: Uint8ClampedArray;
  rawValues?: Float32Array;
}

export interface LineChartRequest {
  handle: string;
  node_path: string;
  x_column: string | null;
  y_columns: string[];
  max_points: number;
  ema_alpha: number;
}

export interface LineSeries {
  name: string;
  points: [number, number][];
  raw_count: number;
  downsampled: boolean;
}

export interface LineChartResponse {
  x_label: string;
  series: LineSeries[];
}

export interface HistogramRequest {
  handle: string;
  node_path: string;
  column: string | null;
  bins: number;
  max_samples: number;
}

export interface SummaryStats {
  total_count: number;
  valid_count: number;
  nan_count: number;
  min: number;
  max: number;
  mean: number;
  std: number;
  p50: number;
}

export interface HistogramBin {
  start: number;
  end: number;
  count: number;
}

export interface HistogramResponse {
  label: string;
  bins: HistogramBin[];
  stats: SummaryStats;
}

export interface TopKRequest {
  handle: string;
  node_path: string;
  column: string | null;
  k: number;
  order: "top" | "bottom";
  group_others: boolean;
  max_samples: number;
}

export interface TopKItem {
  label: string;
  count: number;
  ratio: number;
}

export interface TopKResponse {
  label: string;
  total_count: number;
  unique_count: number;
  null_count: number;
  items: TopKItem[];
}
