use anyhow::{bail, Context, Result};
use hdf5_metno::types::{FloatSize, IntSize, TypeDescriptor};
use hdf5_metno::{Dataset, File, Group, Hyperslab, Selection, SliceOrIndex};
use parking_lot::Mutex;
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::Path;

use crate::engine::types::{
    DataNode, DatasetFormat, ImageSliceMode, NodeKind, TensorSliceRequest, TensorSliceResponse,
};
use crate::engine::DatasetBackend;

pub struct Hdf5Dataset {
    file: Mutex<File>,
    root: DataNode,
}

impl Hdf5Dataset {
    pub fn open(path: &Path) -> Result<Self> {
        let file = File::open(path)
            .with_context(|| format!("Failed to open HDF5 file: {}", path.display()))?;

        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("root.h5")
            .to_string();

        let root = build_group_node(&file, "/", &name)?;

        Ok(Self {
            file: Mutex::new(file),
            root,
        })
    }
}

fn read_attrs_group(group: &Group) -> BTreeMap<String, Value> {
    let mut map = BTreeMap::new();
    if let Ok(names) = group.attr_names() {
        for name in names {
            if let Ok(attr) = group.attr(&name) {
                map.insert(name, read_attr_value(&attr));
            }
        }
    }
    map
}

fn read_attrs_dataset(ds: &Dataset) -> BTreeMap<String, Value> {
    let mut map = BTreeMap::new();
    if let Ok(names) = ds.attr_names() {
        for name in names {
            if let Ok(attr) = ds.attr(&name) {
                map.insert(name, read_attr_value(&attr));
            }
        }
    }
    map
}

fn read_attr_value(attr: &hdf5_metno::Attribute) -> Value {
    if let Ok(s) = attr.read_scalar::<hdf5_metno::types::VarLenUnicode>() {
        return Value::String(s.as_str().to_string());
    }
    if let Ok(s) = attr.read_scalar::<hdf5_metno::types::VarLenAscii>() {
        return Value::String(s.as_str().to_string());
    }
    if let Ok(v) = attr.read_scalar::<f64>() {
        return serde_json::Number::from_f64(v)
            .map(Value::Number)
            .unwrap_or_else(|| Value::String(v.to_string()));
    }
    if let Ok(v) = attr.read_scalar::<i64>() {
        return Value::from(v);
    }
    if let Ok(v) = attr.read_1d::<f64>() {
        return Value::Array(
            v.iter()
                .take(32)
                .map(|&x| {
                    serde_json::Number::from_f64(x)
                        .map(Value::Number)
                        .unwrap_or(Value::Null)
                })
                .collect(),
        );
    }
    if let Ok(v) = attr.read_1d::<i64>() {
        return Value::Array(v.iter().take(32).map(|&x| Value::from(x)).collect());
    }
    Value::String(format!("{:?}", attr.dtype().ok()))
}

fn build_group_node(group: &Group, path: &str, name: &str) -> Result<DataNode> {
    let mut children = Vec::new();
    let member_names = group.member_names().unwrap_or_default();

    for member in member_names {
        let child_path = if path == "/" {
            format!("/{}", member)
        } else {
            format!("{}/{}", path, member)
        };

        if let Ok(sub_group) = group.group(&member) {
            children.push(build_group_node(&sub_group, &child_path, &member)?);
        } else if let Ok(ds) = group.dataset(&member) {
            let shape = ds.shape();
            let total_elements: usize = shape.iter().product::<usize>().max(1);
            let dtype = ds
                .dtype()
                .ok()
                .and_then(|d| d.to_descriptor().ok())
                .map(format_h5_dtype)
                .unwrap_or_else(|| "unknown".to_string());
            let chunks = ds.chunk();
            let attributes = read_attrs_dataset(&ds);

            children.push(DataNode {
                id: child_path.clone(),
                name: member,
                path: child_path,
                kind: NodeKind::Tensor {
                    shape,
                    dtype,
                    chunks,
                    total_elements,
                },
                attributes,
            });
        }
    }

    children.sort_by(|a, b| a.name.cmp(&b.name));

    Ok(DataNode {
        id: path.to_string(),
        name: name.to_string(),
        path: path.to_string(),
        kind: NodeKind::Group { children },
        attributes: read_attrs_group(group),
    })
}

fn format_h5_dtype(td: TypeDescriptor) -> String {
    match td {
        TypeDescriptor::Integer(IntSize::U1) => "int8".into(),
        TypeDescriptor::Integer(IntSize::U2) => "int16".into(),
        TypeDescriptor::Integer(IntSize::U4) => "int32".into(),
        TypeDescriptor::Integer(IntSize::U8) => "int64".into(),
        TypeDescriptor::Unsigned(IntSize::U1) => "uint8".into(),
        TypeDescriptor::Unsigned(IntSize::U2) => "uint16".into(),
        TypeDescriptor::Unsigned(IntSize::U4) => "uint32".into(),
        TypeDescriptor::Unsigned(IntSize::U8) => "uint64".into(),
        TypeDescriptor::Float(FloatSize::U4) => "float32".into(),
        TypeDescriptor::Float(FloatSize::U8) => "float64".into(),
        TypeDescriptor::Boolean => "bool".into(),
        TypeDescriptor::FixedAscii(n) => format!("ascii({})", n),
        TypeDescriptor::FixedUnicode(n) => format!("utf8({})", n),
        TypeDescriptor::VarLenAscii => "var_ascii".into(),
        TypeDescriptor::VarLenUnicode => "var_utf8".into(),
        other => format!("{:?}", other),
    }
}

fn selection_from_slices(slices: Vec<SliceOrIndex>) -> Selection {
    Selection::Hyperslab(Hyperslab::from(slices))
}

/// Read an arbitrary hyperslab selection from an HDF5 dataset as flat f64 values.
fn read_selection_as_f64(ds: &Dataset, selection: Selection) -> Result<Vec<f64>> {
    // hdf5_metno automatically converts any numeric HDF5 type (u8..u64, i8..i64, f32, f64) to f64 via H5Tconvert!
    let arr = ds
        .as_reader()
        .read_slice::<f64, _, ndarray::IxDyn>(selection)
        .with_context(|| "Failed to read numeric HDF5 hyperslab")?;
    Ok(arr.iter().copied().collect())
}

fn read_selection_as_strings(ds: &Dataset, selection: Selection) -> Result<Vec<String>> {
    if let Ok(arr) = ds
        .as_reader()
        .read_slice::<hdf5_metno::types::VarLenUnicode, _, ndarray::IxDyn>(selection.clone())
    {
        return Ok(arr.iter().map(|s| s.as_str().to_string()).collect());
    }
    if let Ok(arr) = ds
        .as_reader()
        .read_slice::<hdf5_metno::types::VarLenAscii, _, ndarray::IxDyn>(selection)
    {
        return Ok(arr.iter().map(|s| s.as_str().to_string()).collect());
    }
    bail!("Dataset is neither numeric nor variable-length string")
}

impl DatasetBackend for Hdf5Dataset {
    fn format(&self) -> DatasetFormat {
        DatasetFormat::Hdf5
    }

    fn root(&self) -> &DataNode {
        &self.root
    }

    fn read_tensor_slice(&self, req: &TensorSliceRequest) -> Result<TensorSliceResponse> {
        let file = self.file.lock();
        let ds = file
            .dataset(&req.node_path)
            .with_context(|| format!("HDF5 dataset not found: {}", req.node_path))?;
        let shape = ds.shape();
        let ndim = shape.len();
        let dtype = ds
            .dtype()
            .ok()
            .and_then(|d| d.to_descriptor().ok())
            .map(format_h5_dtype)
            .unwrap_or_else(|| "unknown".into());

        if ndim == 0 {
            let val = if let Ok(v) = ds.read_scalar::<f64>() {
                serde_json::Number::from_f64(v)
                    .map(Value::Number)
                    .unwrap_or_else(|| Value::String(v.to_string()))
            } else if let Ok(s) = ds.read_scalar::<hdf5_metno::types::VarLenUnicode>() {
                Value::String(s.as_str().to_string())
            } else {
                Value::Null
            };
            return Ok(TensorSliceResponse {
                shape,
                dtype,
                row_count: 1,
                col_count: 1,
                row_offset: 0,
                col_offset: 0,
                values: vec![vec![val]],
            });
        }

        let row_axis = req.row_axis.min(ndim - 1);
        let row_total = shape[row_axis];
        let row_start = req.row_offset.min(row_total);
        let row_end = (row_start + req.row_limit).min(row_total);
        let row_len = row_end.saturating_sub(row_start);

        let col_axis_opt = if ndim == 1 { None } else { req.col_axis.map(|a| a.min(ndim - 1)) };
        let (col_total, col_start, col_end, col_len) = if let Some(ca) = col_axis_opt {
            let ct = shape[ca];
            let cs = req.col_offset.min(ct);
            let ce = (cs + req.col_limit).min(ct);
            (ct, cs, ce, ce.saturating_sub(cs))
        } else {
            (1, 0, 1, 1)
        };

        if row_len == 0 || col_len == 0 {
            return Ok(TensorSliceResponse {
                shape,
                dtype,
                row_count: row_total,
                col_count: col_total,
                row_offset: row_start,
                col_offset: col_start,
                values: vec![],
            });
        }

        // Build hyperslab slice descriptor
        let mut slices: Vec<SliceOrIndex> = Vec::with_capacity(ndim);
        for ax in 0..ndim {
            if ax == row_axis {
                slices.push(SliceOrIndex::from(row_start..row_end));
            } else if Some(ax) == col_axis_opt {
                slices.push(SliceOrIndex::from(col_start..col_end));
            } else {
                let idx = req
                    .fixed_indices
                    .get(&ax)
                    .copied()
                    .unwrap_or(0)
                    .min(shape[ax].saturating_sub(1));
                slices.push(SliceOrIndex::from(idx));
            }
        }
        let selection = selection_from_slices(slices);

        // Note: if row_axis > col_axis, the returned 2D array has shape (col_len, row_len)
        let swapped = col_axis_opt.map(|ca| row_axis > ca).unwrap_or(false);

        let flat_json: Vec<Value> = if let Ok(nums) = read_selection_as_f64(&ds, selection.clone()) {
            nums.into_iter()
                .map(|v| {
                    if v.is_finite() {
                        serde_json::Number::from_f64(v)
                            .map(Value::Number)
                            .unwrap_or_else(|| Value::String(v.to_string()))
                    } else {
                        Value::String(v.to_string())
                    }
                })
                .collect()
        } else if let Ok(strs) = read_selection_as_strings(&ds, selection) {
            strs.into_iter().map(Value::String).collect()
        } else {
            bail!("Unsupported HDF5 dataset dtype: {}", dtype)
        };

        let mut values = Vec::with_capacity(row_len);
        for r in 0..row_len {
            let mut row_vals = Vec::with_capacity(col_len);
            for c in 0..col_len {
                let idx = if swapped { c * row_len + r } else { r * col_len + c };
                row_vals.push(flat_json.get(idx).cloned().unwrap_or(Value::Null));
            }
            values.push(row_vals);
        }

        Ok(TensorSliceResponse {
            shape,
            dtype,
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
        let file = self.file.lock();
        let ds = file
            .dataset(node_path)
            .with_context(|| format!("HDF5 dataset not found: {}", node_path))?;
        let shape = ds.shape();
        let total: usize = shape.iter().product();
        let limit = max_samples.unwrap_or(200_000).min(total);

        if shape.len() == 1 {
            let sel = selection_from_slices(vec![SliceOrIndex::from(0..limit)]);
            return read_selection_as_f64(&ds, sel);
        }

        // For N-D arrays, slice along axis 0 to stay within `limit` elements
        let inner: usize = shape[1..].iter().product::<usize>().max(1);
        let rows_needed = ((limit + inner - 1) / inner).max(1).min(shape[0]);
        let mut slices = vec![SliceOrIndex::from(0..rows_needed)];
        for &dim in &shape[1..] {
            slices.push(SliceOrIndex::from(0..dim));
        }
        let sel = selection_from_slices(slices);
        let mut vals = read_selection_as_f64(&ds, sel)?;
        vals.truncate(limit);
        Ok(vals)
    }

    fn read_categorical_series(
        &self,
        node_path: &str,
        _column: Option<&str>,
        max_samples: Option<usize>,
    ) -> Result<Vec<Option<String>>> {
        let file = self.file.lock();
        let ds = file
            .dataset(node_path)
            .with_context(|| format!("HDF5 dataset not found: {}", node_path))?;
        let shape = ds.shape();
        let total: usize = shape.iter().product();
        let limit = max_samples.unwrap_or(200_000).min(total);

        let sel = if shape.len() == 1 {
            selection_from_slices(vec![SliceOrIndex::from(0..limit)])
        } else {
            let inner: usize = shape[1..].iter().product::<usize>().max(1);
            let rows_needed = ((limit + inner - 1) / inner).max(1).min(shape[0]);
            let mut slices = vec![SliceOrIndex::from(0..rows_needed)];
            for &dim in &shape[1..] {
                slices.push(SliceOrIndex::from(0..dim));
            }
            selection_from_slices(slices)
        };

        if let Ok(strs) = read_selection_as_strings(&ds, sel.clone()) {
            return Ok(strs.into_iter().take(limit).map(Some).collect());
        }
        let nums = read_selection_as_f64(&ds, sel)?;
        Ok(nums
            .into_iter()
            .take(limit)
            .map(|v| {
                if v.fract() == 0.0 && v.is_finite() {
                    Some(format!("{}", v as i64))
                } else {
                    Some(format!("{:.4}", v))
                }
            })
            .collect())
    }

    fn read_image_f64(
        &self,
        node_path: &str,
        mode: ImageSliceMode,
        index: usize,
        _column: Option<&str>,
    ) -> Result<(Vec<f64>, Vec<usize>)> {
        let file = self.file.lock();
        let ds = file
            .dataset(node_path)
            .with_context(|| format!("HDF5 dataset not found: {}", node_path))?;
        let shape = ds.shape();
        let ndim = shape.len();

        match mode {
            ImageSliceMode::RowWise | ImageSliceMode::BatchAxis => {
                if ndim < 2 {
                    bail!("HDF5 dataset must be at least 2D for row/batch image extraction");
                }
                if index >= shape[0] {
                    bail!("Image index {} out of bounds (total {})", index, shape[0]);
                }
                let mut slices = Vec::with_capacity(ndim);
                slices.push(SliceOrIndex::from(index));
                for &dim in &shape[1..] {
                    slices.push(SliceOrIndex::from(0..dim));
                }
                let sel = selection_from_slices(slices);
                let vals = read_selection_as_f64(&ds, sel)?;
                Ok((vals, shape[1..].to_vec()))
            }
            ImageSliceMode::ColWise => {
                if ndim != 2 {
                    bail!("Col-wise image extraction requires a 2D HDF5 dataset (got {}D)", ndim);
                }
                if index >= shape[1] {
                    bail!("Column index {} out of bounds (total {})", index, shape[1]);
                }
                let slices = vec![
                    SliceOrIndex::from(0..shape[0]),
                    SliceOrIndex::from(index),
                ];
                let sel = selection_from_slices(slices);
                let vals = read_selection_as_f64(&ds, sel)?;
                Ok((vals, vec![shape[0]]))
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
        let file = self.file.lock();
        let ds = file
            .dataset(node_path)
            .with_context(|| format!("HDF5 dataset not found: {}", node_path))?;
        let shape = ds.shape();
        match mode {
            ImageSliceMode::RowWise | ImageSliceMode::BatchAxis => {
                Ok(shape.first().copied().unwrap_or(0))
            }
            ImageSliceMode::ColWise => Ok(shape.get(1).copied().unwrap_or(0)),
            ImageSliceMode::BinaryColumn => Ok(0),
        }
    }
}
