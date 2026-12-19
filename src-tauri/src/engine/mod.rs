pub mod types;

use anyhow::{bail, Context, Result};
use parking_lot::RwLock;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use uuid::Uuid;

use crate::engine::types::{
    DataNode, DatasetFormat, ImageSliceMode, OpenDatasetResponse, TableSliceResponse,
    TensorSliceRequest, TensorSliceResponse,
};
use crate::formats::{
    arrow_ipc::ArrowIpcDataset, csv::CsvDataset, hdf5::Hdf5Dataset, npz::NpzDataset,
    parquet::ParquetDataset, zarr::ZarrDataset,
};

pub trait DatasetBackend: Send + Sync {
    fn format(&self) -> DatasetFormat;
    fn root(&self) -> &DataNode;

    fn read_table_slice(
        &self,
        _node_path: &str,
        _offset: usize,
        _limit: usize,
    ) -> Result<TableSliceResponse> {
        bail!("This dataset format does not support tabular slices")
    }

    fn read_tensor_slice(&self, _req: &TensorSliceRequest) -> Result<TensorSliceResponse> {
        bail!("This dataset format does not support tensor slices")
    }

    fn read_numeric_series(
        &self,
        node_path: &str,
        column: Option<&str>,
        max_samples: Option<usize>,
    ) -> Result<Vec<f64>>;

    fn read_categorical_series(
        &self,
        node_path: &str,
        column: Option<&str>,
        max_samples: Option<usize>,
    ) -> Result<Vec<Option<String>>>;

    /// Extract a single image's raw f64 values and its natural shape (before user reshape).
    fn read_image_f64(
        &self,
        _node_path: &str,
        _mode: ImageSliceMode,
        _index: usize,
        _column: Option<&str>,
    ) -> Result<(Vec<f64>, Vec<usize>)> {
        bail!("Numeric image extraction not supported for this node")
    }

    /// Extract encoded image bytes (PNG/JPEG/WebP) from a tabular binary/struct column.
    fn read_image_bytes(
        &self,
        _node_path: &str,
        _column: &str,
        _row_index: usize,
    ) -> Result<Vec<u8>> {
        bail!("Binary image column extraction not supported for this dataset")
    }

    /// Return total number of images available under the given slice mode.
    fn count_images(
        &self,
        node_path: &str,
        mode: ImageSliceMode,
        column: Option<&str>,
    ) -> Result<usize>;
}

pub struct SessionManager {
    sessions: RwLock<HashMap<String, Arc<dyn DatasetBackend>>>,
}

impl SessionManager {
    pub fn new() -> Self {
        Self {
            sessions: RwLock::new(HashMap::new()),
        }
    }

    pub fn open_path(&self, path_str: &str) -> Result<OpenDatasetResponse> {
        let path = Path::new(path_str);
        if !path.exists() {
            bail!("Path does not exist: {}", path_str);
        }

        let format = detect_format(path)?;
        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(path_str)
            .to_string();
        let file_size = compute_path_size(path);

        let backend: Arc<dyn DatasetBackend> = match format {
            DatasetFormat::Parquet => Arc::new(ParquetDataset::open(path)?),
            DatasetFormat::Arrow => Arc::new(ArrowIpcDataset::open(path)?),
            DatasetFormat::Csv => Arc::new(CsvDataset::open(path)?),
            DatasetFormat::Hdf5 => Arc::new(Hdf5Dataset::open(path)?),
            DatasetFormat::Zarr => Arc::new(ZarrDataset::open(path)?),
            DatasetFormat::Npz => Arc::new(NpzDataset::open_npz(path)?),
            DatasetFormat::Npy => Arc::new(NpzDataset::open_npy(path)?),
        };

        let root = backend.root().clone();
        let handle = Uuid::new_v4().to_string();
        self.sessions.write().insert(handle.clone(), backend);

        Ok(OpenDatasetResponse {
            handle,
            file_name,
            file_path: path_str.to_string(),
            file_size,
            format,
            root,
        })
    }

    pub fn get(&self, handle: &str) -> Result<Arc<dyn DatasetBackend>> {
        self.sessions
            .read()
            .get(handle)
            .cloned()
            .with_context(|| format!("Dataset session not found: {}", handle))
    }

    pub fn close(&self, handle: &str) {
        self.sessions.write().remove(handle);
    }
}

pub fn detect_format(path: &Path) -> Result<DatasetFormat> {
    if path.is_dir() {
        // Check Zarr v2 (.zgroup / .zarray) or Zarr v3 (zarr.json) or .zarr extension
        if path.join("zarr.json").exists()
            || path.join(".zgroup").exists()
            || path.join(".zarray").exists()
            || path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("zarr"))
                .unwrap_or(false)
        {
            return Ok(DatasetFormat::Zarr);
        }
        bail!("Directory is not a recognized Zarr store: {}", path.display());
    }

    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    match ext.as_str() {
        "parquet" | "pq" => Ok(DatasetFormat::Parquet),
        "arrow" | "feather" | "ipc" => Ok(DatasetFormat::Arrow),
        "csv" | "tsv" => Ok(DatasetFormat::Csv),
        "h5" | "hdf5" | "hdf" | "he5" => Ok(DatasetFormat::Hdf5),
        "npz" => Ok(DatasetFormat::Npz),
        "npy" => Ok(DatasetFormat::Npy),
        "zarr" => Ok(DatasetFormat::Zarr),
        _ => bail!("Unsupported file extension: .{}", ext),
    }
}

fn compute_path_size(path: &Path) -> u64 {
    if path.is_file() {
        return std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    }
    let mut total = 0u64;
    if let Ok(entries) = std::fs::read_dir(path) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() {
                total += std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            } else if p.is_dir() {
                total += compute_path_size(&p);
            }
        }
    }
    total
}

/// Find a DataNode by its path recursively.
pub fn find_node<'a>(root: &'a DataNode, target_path: &str) -> Option<&'a DataNode> {
    if root.path == target_path || target_path.is_empty() {
        return Some(root);
    }
    if let types::NodeKind::Group { children } = &root.kind {
        for child in children {
            if let Some(found) = find_node(child, target_path) {
                return Some(found);
            }
        }
    }
    None
}
