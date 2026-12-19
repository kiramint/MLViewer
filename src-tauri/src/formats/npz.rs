use anyhow::{bail, Context, Result};
use npyz::{DType, NpyFile, Order};
use parking_lot::RwLock;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use zip::ZipArchive;

use crate::engine::types::{
    DataNode, DatasetFormat, ImageSliceMode, NodeKind, TensorSliceRequest, TensorSliceResponse,
};
use crate::engine::DatasetBackend;

#[derive(Clone)]
struct CachedTensor {
    shape: Vec<usize>,
    dtype: String,
    fortran_order: bool,
    /// Stored as f64 for numeric arrays (or strings for string arrays)
    numeric: Option<Vec<f64>>,
    strings: Option<Vec<String>>,
}

impl CachedTensor {
    fn flat_index(&self, coords: &[usize]) -> usize {
        if self.shape.is_empty() {
            return 0;
        }
        if self.fortran_order {
            let mut idx = 0usize;
            let mut stride = 1usize;
            for (c, &dim) in coords.iter().zip(self.shape.iter()) {
                idx += c * stride;
                stride *= dim;
            }
            idx
        } else {
            let mut idx = 0usize;
            for (&c, &dim) in coords.iter().zip(self.shape.iter()) {
                idx = idx * dim + c;
            }
            idx
        }
    }

    fn value_at_json(&self, idx: usize) -> Value {
        if let Some(ref nums) = self.numeric {
            let v = nums.get(idx).copied().unwrap_or(f64::NAN);
            if v.is_finite() {
                serde_json::Number::from_f64(v)
                    .map(Value::Number)
                    .unwrap_or_else(|| Value::String(v.to_string()))
            } else {
                Value::String(v.to_string())
            }
        } else if let Some(ref strs) = self.strings {
            Value::String(strs.get(idx).cloned().unwrap_or_default())
        } else {
            Value::Null
        }
    }
}

pub struct NpzDataset {
    path: PathBuf,
    is_npz: bool,
    root: DataNode,
    /// Entry metadata: node_path -> (zip_entry_name, shape, dtype, fortran_order)
    entries: HashMap<String, (String, Vec<usize>, String, bool)>,
    cache: RwLock<HashMap<String, CachedTensor>>,
}

impl NpzDataset {
    pub fn open_npz(path: &Path) -> Result<Self> {
        let file = File::open(path).with_context(|| format!("Failed to open {}", path.display()))?;
        let mut archive = ZipArchive::new(file)
            .with_context(|| format!("Invalid NPZ (zip) archive: {}", path.display()))?;

        let mut children = Vec::new();
        let mut entries = HashMap::new();

        for i in 0..archive.len() {
            let entry = archive.by_index(i)?;
            let raw_name = entry.name().to_string();
            if !raw_name.ends_with(".npy") {
                continue;
            }
            let key = raw_name.trim_end_matches(".npy").to_string();
            let node_path = format!("/{}", key);

            // Read header only
            let npy = NpyFile::new(BufReader::new(entry))
                .with_context(|| format!("Failed to parse NPY header for {}", raw_name))?;
            let shape: Vec<usize> = npy.shape().iter().map(|&d| d as usize).collect();
            let dtype = format_npy_dtype(&npy.dtype());
            let fortran_order = matches!(npy.order(), Order::Fortran);
            let total_elements: usize = shape.iter().product::<usize>().max(1);

            let mut attrs = BTreeMap::new();
            attrs.insert("order".into(), serde_json::json!(if fortran_order { "F" } else { "C" }));
            attrs.insert("entry_name".into(), serde_json::json!(raw_name));

            children.push(DataNode {
                id: node_path.clone(),
                name: key,
                path: node_path.clone(),
                kind: NodeKind::Tensor {
                    shape: shape.clone(),
                    dtype: dtype.clone(),
                    chunks: None,
                    total_elements,
                },
                attributes: attrs,
            });

            entries.insert(node_path, (raw_name, shape, dtype, fortran_order));
        }

        children.sort_by(|a, b| a.name.cmp(&b.name));

        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("archive.npz")
            .to_string();

        let mut root_attrs = BTreeMap::new();
        root_attrs.insert("num_arrays".into(), serde_json::json!(children.len()));

        let root = DataNode {
            id: "/".to_string(),
            name,
            path: "/".to_string(),
            kind: NodeKind::Group { children },
            attributes: root_attrs,
        };

        Ok(Self {
            path: path.to_path_buf(),
            is_npz: true,
            root,
            entries,
            cache: RwLock::new(HashMap::new()),
        })
    }

    pub fn open_npy(path: &Path) -> Result<Self> {
        let file = File::open(path).with_context(|| format!("Failed to open {}", path.display()))?;
        let npy = NpyFile::new(BufReader::new(file))
            .with_context(|| format!("Invalid NPY file: {}", path.display()))?;
        let shape: Vec<usize> = npy.shape().iter().map(|&d| d as usize).collect();
        let dtype = format_npy_dtype(&npy.dtype());
        let fortran_order = matches!(npy.order(), Order::Fortran);
        let total_elements: usize = shape.iter().product::<usize>().max(1);

        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("array.npy")
            .to_string();

        let mut attrs = BTreeMap::new();
        attrs.insert("order".into(), serde_json::json!(if fortran_order { "F" } else { "C" }));

        let root = DataNode {
            id: "/".to_string(),
            name: name.clone(),
            path: "/".to_string(),
            kind: NodeKind::Tensor {
                shape: shape.clone(),
                dtype: dtype.clone(),
                chunks: None,
                total_elements,
            },
            attributes: attrs,
        };

        let mut entries = HashMap::new();
        entries.insert("/".to_string(), (name, shape, dtype, fortran_order));

        Ok(Self {
            path: path.to_path_buf(),
            is_npz: false,
            root,
            entries,
            cache: RwLock::new(HashMap::new()),
        })
    }

    fn load_tensor(&self, node_path: &str) -> Result<CachedTensor> {
        if let Some(cached) = self.cache.read().get(node_path) {
            return Ok(cached.clone());
        }

        let (entry_name, shape, dtype, fortran_order) = self
            .entries
            .get(node_path)
            .with_context(|| format!("Array not found: {}", node_path))?
            .clone();

        let tensor = if self.is_npz {
            let file = File::open(&self.path)?;
            let mut archive = ZipArchive::new(file)?;
            let entry = archive.by_name(&entry_name)?;
            parse_npy_reader(BufReader::new(entry), shape, dtype, fortran_order)?
        } else {
            let file = File::open(&self.path)?;
            parse_npy_reader(BufReader::new(file), shape, dtype, fortran_order)?
        };

        // Keep cache bounded to avoid excessive RAM usage
        {
            let mut w = self.cache.write();
            if w.len() >= 8 {
                w.clear();
            }
            w.insert(node_path.to_string(), tensor.clone());
        }

        Ok(tensor)
    }
}

fn format_npy_dtype(dt: &DType) -> String {
    match dt {
        DType::Plain(descr) => descr.to_string(),
        DType::Array(n, inner) => format!("({}; {})", format_npy_dtype(inner), n),
        DType::Record(fields) => format!("struct({} fields)", fields.len()),
    }
}

fn parse_npy_reader<R: Read>(
    reader: R,
    shape: Vec<usize>,
    dtype: String,
    fortran_order: bool,
) -> Result<CachedTensor> {
    let npy = NpyFile::new(reader)?;
    let dt_str = match npy.dtype() {
        DType::Plain(s) => s.to_string(),
        other => format_npy_dtype(&other),
    };

    // Match common numpy type descriptors (e.g. "<f4", "|u1", "<i8", "|b1", "<U10", "|S10")
    let trimmed = dt_str.trim_start_matches(['<', '>', '|', '=']);
    match trimmed {
        "u1" => {
            let v = npy.into_vec::<u8>()?.into_iter().map(|v| v as f64).collect();
            return Ok(CachedTensor { shape, dtype, fortran_order, numeric: Some(v), strings: None });
        }
        "i1" => {
            let v = npy.into_vec::<i8>()?.into_iter().map(|v| v as f64).collect();
            return Ok(CachedTensor { shape, dtype, fortran_order, numeric: Some(v), strings: None });
        }
        "u2" => {
            let v = npy.into_vec::<u16>()?.into_iter().map(|v| v as f64).collect();
            return Ok(CachedTensor { shape, dtype, fortran_order, numeric: Some(v), strings: None });
        }
        "i2" => {
            let v = npy.into_vec::<i16>()?.into_iter().map(|v| v as f64).collect();
            return Ok(CachedTensor { shape, dtype, fortran_order, numeric: Some(v), strings: None });
        }
        "u4" => {
            let v = npy.into_vec::<u32>()?.into_iter().map(|v| v as f64).collect();
            return Ok(CachedTensor { shape, dtype, fortran_order, numeric: Some(v), strings: None });
        }
        "i4" => {
            let v = npy.into_vec::<i32>()?.into_iter().map(|v| v as f64).collect();
            return Ok(CachedTensor { shape, dtype, fortran_order, numeric: Some(v), strings: None });
        }
        "u8" => {
            let v = npy.into_vec::<u64>()?.into_iter().map(|v| v as f64).collect();
            return Ok(CachedTensor { shape, dtype, fortran_order, numeric: Some(v), strings: None });
        }
        "i8" => {
            let v = npy.into_vec::<i64>()?.into_iter().map(|v| v as f64).collect();
            return Ok(CachedTensor { shape, dtype, fortran_order, numeric: Some(v), strings: None });
        }
        "f4" => {
            let v = npy.into_vec::<f32>()?.into_iter().map(|v| v as f64).collect();
            return Ok(CachedTensor { shape, dtype, fortran_order, numeric: Some(v), strings: None });
        }
        "f8" => {
            let v = npy.into_vec::<f64>()?;
            return Ok(CachedTensor { shape, dtype, fortran_order, numeric: Some(v), strings: None });
        }
        "b1" => {
            let v = npy.into_vec::<bool>()?.into_iter().map(|v| if v { 1.0 } else { 0.0 }).collect();
            return Ok(CachedTensor { shape, dtype, fortran_order, numeric: Some(v), strings: None });
        }
        _ => {
            if let Ok(strs) = npy.into_vec::<String>() {
                return Ok(CachedTensor { shape, dtype, fortran_order, numeric: None, strings: Some(strs) });
            }
            bail!("Unsupported NPY dtype: {}", dt_str)
        }
    }
}

impl DatasetBackend for NpzDataset {
    fn format(&self) -> DatasetFormat {
        if self.is_npz {
            DatasetFormat::Npz
        } else {
            DatasetFormat::Npy
        }
    }

    fn root(&self) -> &DataNode {
        &self.root
    }

    fn read_tensor_slice(&self, req: &TensorSliceRequest) -> Result<TensorSliceResponse> {
        let tensor = self.load_tensor(&req.node_path)?;
        let ndim = tensor.shape.len();

        if ndim == 0 {
            return Ok(TensorSliceResponse {
                shape: tensor.shape.clone(),
                dtype: tensor.dtype.clone(),
                row_count: 1,
                col_count: 1,
                row_offset: 0,
                col_offset: 0,
                values: vec![vec![tensor.value_at_json(0)]],
            });
        }

        let row_axis = req.row_axis.min(ndim - 1);
        let row_total = tensor.shape[row_axis];
        let row_start = req.row_offset.min(row_total);
        let row_end = (row_start + req.row_limit).min(row_total);

        if ndim == 1 || req.col_axis.is_none() {
            let mut values = Vec::with_capacity(row_end.saturating_sub(row_start));
            let mut coords = vec![0usize; ndim];
            for (&ax, &idx) in &req.fixed_indices {
                if ax < ndim {
                    coords[ax] = idx.min(tensor.shape[ax].saturating_sub(1));
                }
            }
            for r in row_start..row_end {
                coords[row_axis] = r;
                let flat = tensor.flat_index(&coords);
                values.push(vec![tensor.value_at_json(flat)]);
            }
            return Ok(TensorSliceResponse {
                shape: tensor.shape.clone(),
                dtype: tensor.dtype.clone(),
                row_count: row_total,
                col_count: 1,
                row_offset: row_start,
                col_offset: 0,
                values,
            });
        }

        let col_axis = req.col_axis.unwrap().min(ndim - 1);
        let col_total = tensor.shape[col_axis];
        let col_start = req.col_offset.min(col_total);
        let col_end = (col_start + req.col_limit).min(col_total);

        let mut coords = vec![0usize; ndim];
        for (&ax, &idx) in &req.fixed_indices {
            if ax < ndim {
                coords[ax] = idx.min(tensor.shape[ax].saturating_sub(1));
            }
        }

        let mut values = Vec::with_capacity(row_end.saturating_sub(row_start));
        for r in row_start..row_end {
            coords[row_axis] = r;
            let mut row_vals = Vec::with_capacity(col_end.saturating_sub(col_start));
            for c in col_start..col_end {
                coords[col_axis] = c;
                let flat = tensor.flat_index(&coords);
                row_vals.push(tensor.value_at_json(flat));
            }
            values.push(row_vals);
        }

        Ok(TensorSliceResponse {
            shape: tensor.shape.clone(),
            dtype: tensor.dtype.clone(),
            row_count: row_total,
            col_count: col_total,
            row_offset: row_start,
            col_offset: col_start,
            values,
        })
    }

    fn read_numeric_series(
        &self,
        node_path: &str,
        _column: Option<&str>,
        max_samples: Option<usize>,
    ) -> Result<Vec<f64>> {
        let tensor = self.load_tensor(node_path)?;
        let nums = tensor
            .numeric
            .as_ref()
            .context("Selected NPY/NPZ array is not numeric")?;
        let limit = max_samples.unwrap_or(nums.len()).min(nums.len());
        Ok(nums[..limit].to_vec())
    }

    fn read_categorical_series(
        &self,
        node_path: &str,
        _column: Option<&str>,
        max_samples: Option<usize>,
    ) -> Result<Vec<Option<String>>> {
        let tensor = self.load_tensor(node_path)?;
        if let Some(ref strs) = tensor.strings {
            let limit = max_samples.unwrap_or(strs.len()).min(strs.len());
            return Ok(strs[..limit].iter().cloned().map(Some).collect());
        }
        if let Some(ref nums) = tensor.numeric {
            let limit = max_samples.unwrap_or(nums.len()).min(nums.len());
            return Ok(nums[..limit]
                .iter()
                .map(|v| {
                    if v.fract() == 0.0 && v.is_finite() {
                        Some(format!("{}", *v as i64))
                    } else {
                        Some(format!("{:.4}", v))
                    }
                })
                .collect());
        }
        bail!("Array has no readable data")
    }

    fn read_image_f64(
        &self,
        node_path: &str,
        mode: ImageSliceMode,
        index: usize,
        _column: Option<&str>,
    ) -> Result<(Vec<f64>, Vec<usize>)> {
        let tensor = self.load_tensor(node_path)?;
        let nums = tensor
            .numeric
            .as_ref()
            .context("Selected NPY/NPZ array is not numeric")?;
        let ndim = tensor.shape.len();

        match mode {
            ImageSliceMode::RowWise | ImageSliceMode::BatchAxis => {
                if ndim < 2 {
                    bail!("Array must be at least 2D for row/batch image extraction");
                }
                if index >= tensor.shape[0] {
                    bail!("Image index {} out of bounds (total {})", index, tensor.shape[0]);
                }
                let sub_shape = tensor.shape[1..].to_vec();
                let count: usize = sub_shape.iter().product();
                if !tensor.fortran_order {
                    let start = index * count;
                    Ok((nums[start..start + count].to_vec(), sub_shape))
                } else {
                    let mut out = Vec::with_capacity(count);
                    let mut coords = vec![0usize; ndim];
                    coords[0] = index;
                    for flat_sub in 0..count {
                        let mut rem = flat_sub;
                        for ax in (1..ndim).rev() {
                            coords[ax] = rem % tensor.shape[ax];
                            rem /= tensor.shape[ax];
                        }
                        out.push(nums[tensor.flat_index(&coords)]);
                    }
                    Ok((out, sub_shape))
                }
            }
            ImageSliceMode::ColWise => {
                if ndim != 2 {
                    bail!("Col-wise image extraction requires a 2D array (got {}D)", ndim);
                }
                let rows = tensor.shape[0];
                let cols = tensor.shape[1];
                if index >= cols {
                    bail!("Column index {} out of bounds (total {})", index, cols);
                }
                let mut out = Vec::with_capacity(rows);
                for r in 0..rows {
                    out.push(nums[tensor.flat_index(&[r, index])]);
                }
                Ok((out, vec![rows]))
            }
            ImageSliceMode::BinaryColumn => {
                bail!("Binary column mode is only supported for tabular formats")
            }
        }
    }

    fn count_images(
        &self,
        node_path: &str,
        mode: ImageSliceMode,
        _column: Option<&str>,
    ) -> Result<usize> {
        let (_, shape, _, _) = self
            .entries
            .get(node_path)
            .with_context(|| format!("Array not found: {}", node_path))?;
        match mode {
            ImageSliceMode::RowWise | ImageSliceMode::BatchAxis => {
                Ok(shape.first().copied().unwrap_or(0))
            }
            ImageSliceMode::ColWise => Ok(shape.get(1).copied().unwrap_or(0)),
            ImageSliceMode::BinaryColumn => Ok(0),
        }
    }
}
