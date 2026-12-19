use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DatasetFormat {
    Parquet,
    Arrow,
    Csv,
    Hdf5,
    Zarr,
    Npz,
    Npy,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ColumnInfo {
    pub name: String,
    pub dtype: String,
    pub nullable: bool,
    pub is_numeric: bool,
    pub is_binary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum NodeKind {
    Group {
        children: Vec<DataNode>,
    },
    Table {
        num_rows: usize,
        columns: Vec<ColumnInfo>,
    },
    Tensor {
        shape: Vec<usize>,
        dtype: String,
        chunks: Option<Vec<usize>>,
        total_elements: usize,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DataNode {
    pub id: String,
    pub name: String,
    pub path: String,
    pub kind: NodeKind,
    pub attributes: BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpenDatasetResponse {
    pub handle: String,
    pub file_name: String,
    pub file_path: String,
    pub file_size: u64,
    pub format: DatasetFormat,
    pub root: DataNode,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TableSliceResponse {
    pub columns: Vec<ColumnInfo>,
    pub rows: Vec<Vec<serde_json::Value>>,
    pub total_rows: usize,
    pub offset: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TensorSliceRequest {
    pub handle: String,
    pub node_path: String,
    pub row_axis: usize,
    pub col_axis: Option<usize>,
    #[serde(default)]
    pub fixed_indices: BTreeMap<usize, usize>,
    pub row_offset: usize,
    pub row_limit: usize,
    pub col_offset: usize,
    pub col_limit: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TensorSliceResponse {
    pub shape: Vec<usize>,
    pub dtype: String,
    pub row_count: usize,
    pub col_count: usize,
    pub row_offset: usize,
    pub col_offset: usize,
    pub values: Vec<Vec<serde_json::Value>>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ImageSliceMode {
    /// Each row of a 2D tensor (or table list column) is one image: shape (N, ...)
    RowWise,
    /// Each column of a 2D tensor is one image: shape (..., N)
    ColWise,
    /// Leading axis of a 3D/4D tensor is the batch/image index
    BatchAxis,
    /// Encoded PNG/JPEG/WebP bytes in a Parquet/Arrow binary or struct column
    BinaryColumn,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ChannelLayout {
    Hwc,
    Chw,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum MemoryOrder {
    C,
    F,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NormalizeMode {
    AutoMinMax,
    Raw255,
    Float01,
    Percentile,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Colormap {
    Gray,
    Viridis,
    Magma,
    Plasma,
    Turbo,
    Jet,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImageRenderRequest {
    pub handle: String,
    pub node_path: String,
    pub mode: ImageSliceMode,
    pub index: usize,
    pub column: Option<String>,
    pub width: Option<usize>,
    pub height: Option<usize>,
    pub channels: Option<usize>,
    #[serde(default = "default_layout")]
    pub layout: ChannelLayout,
    #[serde(default = "default_order")]
    pub order: MemoryOrder,
    #[serde(default)]
    pub transpose: bool,
    #[serde(default = "default_norm")]
    pub normalize: NormalizeMode,
    #[serde(default = "default_colormap")]
    pub colormap: Colormap,
}

fn default_layout() -> ChannelLayout {
    ChannelLayout::Hwc
}
fn default_order() -> MemoryOrder {
    MemoryOrder::C
}
fn default_norm() -> NormalizeMode {
    NormalizeMode::AutoMinMax
}
fn default_colormap() -> Colormap {
    Colormap::Gray
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImageMetaResponse {
    pub total_images: usize,
    pub suggested_mode: ImageSliceMode,
    pub suggested_width: Option<usize>,
    pub suggested_height: Option<usize>,
    pub suggested_channels: usize,
    pub suggested_layout: ChannelLayout,
    pub available_binary_columns: Vec<String>,
    pub shape: Option<Vec<usize>>,
}
