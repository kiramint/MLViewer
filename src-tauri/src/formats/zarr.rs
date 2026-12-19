use anyhow::{bail, Context, Result};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;
use zarrs::array::{Array, DataType};
use zarrs::array_subset::ArraySubset;
use zarrs::filesystem::FilesystemStore;
use zarrs::node::{Node, NodeMetadata};
use zarrs::storage::ReadableListableStorage;

use crate::engine::types::{
    DataNode, DatasetFormat, ImageSliceMode, NodeKind, TensorSliceRequest, TensorSliceResponse,
};
use crate::engine::DatasetBackend;

pub struct ZarrDataset {
    store: ReadableListableStorage,
    root: DataNode,
}

impl ZarrDataset {
    pub fn open(path: &Path) -> Result<Self> {
        let store: ReadableListableStorage = Arc::new(
            FilesystemStore::new(path)
                .with_context(|| format!("Failed to open Zarr store: {}", path.display()))?,
        );

        let root_node = Node::open(&store, "/")
            .with_context(|| format!("Failed to open Zarr root hierarchy at {}", path.display()))?;

        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("root.zarr")
            .to_string();

        let root = convert_zarr_node(&store, &root_node, Some(name))?;

        Ok(Self { store, root })
    }

    fn open_array(&self, node_path: &str) -> Result<Array<dyn zarrs::storage::ReadableListableStorageTraits>> {
        let p = if node_path.is_empty() { "/" } else { node_path };
        Array::open(self.store.clone(), p)
            .with_context(|| format!("Failed to open Zarr array at {}", p))
    }
}

fn convert_zarr_node(
    store: &ReadableListableStorage,
    node: &Node,
    override_name: Option<String>,
) -> Result<DataNode> {
    let path = node.path().as_str().to_string();
    let name = override_name.unwrap_or_else(|| {
        node.name()
            .as_str()
            .trim_start_matches('/')
            .to_string()
    });

    match node.metadata() {
        NodeMetadata::Group(_) => {
            let mut children = Vec::new();
            for child in node.children() {
                children.push(convert_zarr_node(store, child, None)?);
            }
            children.sort_by(|a, b| a.name.cmp(&b.name));

            let mut attributes = BTreeMap::new();
            if let Ok(group) = zarrs::group::Group::open(store.clone(), &path) {
                for (k, v) in group.attributes() {
                    attributes.insert(k.clone(), v.clone());
                }
            }

            Ok(DataNode {
                id: path.clone(),
                name,
                path,
                kind: NodeKind::Group { children },
                attributes,
            })
        }
        NodeMetadata::Array(_) => {
            let arr = Array::open(store.clone(), &path)
                .with_context(|| format!("Failed to inspect Zarr array {}", path))?;
            let shape: Vec<usize> = arr.shape().iter().map(|&d| d as usize).collect();
            let total_elements: usize = shape.iter().product::<usize>().max(1);
            let dtype = format!("{}", arr.data_type());
            let chunks = arr
                .chunk_grid_shape()
                .map(|_| {
                    arr.chunk_shape(&vec![0; shape.len()])
                        .ok()
                        .map(|cs| cs.iter().map(|c| c.get() as usize).collect::<Vec<_>>())
                })
                .flatten();

            let mut attributes = BTreeMap::new();
            for (k, v) in arr.attributes() {
                attributes.insert(k.clone(), v.clone());
            }

            Ok(DataNode {
                id: path.clone(),
                name,
                path,
                kind: NodeKind::Tensor {
                    shape,
                    dtype,
                    chunks,
                    total_elements,
                },
                attributes,
            })
        }
    }
}

fn read_zarr_subset_as_f64(
    arr: &Array<dyn zarrs::storage::ReadableListableStorageTraits>,
    subset: &ArraySubset,
) -> Result<Vec<f64>> {
    match arr.data_type() {
        DataType::Bool => Ok(arr.retrieve_array_subset_elements::<bool>(subset)?.into_iter().map(|v| if v { 1.0 } else { 0.0 }).collect()),
        DataType::Int8 => Ok(arr.retrieve_array_subset_elements::<i8>(subset)?.into_iter().map(|v| v as f64).collect()),
        DataType::Int16 => Ok(arr.retrieve_array_subset_elements::<i16>(subset)?.into_iter().map(|v| v as f64).collect()),
        DataType::Int32 => Ok(arr.retrieve_array_subset_elements::<i32>(subset)?.into_iter().map(|v| v as f64).collect()),
        DataType::Int64 => Ok(arr.retrieve_array_subset_elements::<i64>(subset)?.into_iter().map(|v| v as f64).collect()),
        DataType::UInt8 => Ok(arr.retrieve_array_subset_elements::<u8>(subset)?.into_iter().map(|v| v as f64).collect()),
        DataType::UInt16 => Ok(arr.retrieve_array_subset_elements::<u16>(subset)?.into_iter().map(|v| v as f64).collect()),
        DataType::UInt32 => Ok(arr.retrieve_array_subset_elements::<u32>(subset)?.into_iter().map(|v| v as f64).collect()),
        DataType::UInt64 => Ok(arr.retrieve_array_subset_elements::<u64>(subset)?.into_iter().map(|v| v as f64).collect()),
        DataType::Float16 => Ok(arr.retrieve_array_subset_elements::<half::f16>(subset)?.into_iter().map(|v| v.to_f64()).collect()),
        DataType::BFloat16 => Ok(arr.retrieve_array_subset_elements::<half::bf16>(subset)?.into_iter().map(|v| v.to_f64()).collect()),
        DataType::Float32 => Ok(arr.retrieve_array_subset_elements::<f32>(subset)?.into_iter().map(|v| v as f64).collect()),
        DataType::Float64 => Ok(arr.retrieve_array_subset_elements::<f64>(subset)?),
        dt => bail!("Unsupported Zarr numeric data type: {}", dt),
    }
}

impl DatasetBackend for ZarrDataset {
    fn format(&self) -> DatasetFormat {
        DatasetFormat::Zarr
    }

    fn root(&self) -> &DataNode {
        &self.root
    }

    fn read_tensor_slice(&self, req: &TensorSliceRequest) -> Result<TensorSliceResponse> {
        let arr = self.open_array(&req.node_path)?;
        let shape: Vec<usize> = arr.shape().iter().map(|&d| d as usize).collect();
        let ndim = shape.len();
        let dtype = format!("{}", arr.data_type());

        if ndim == 0 {
            let subset = ArraySubset::new_with_ranges(&[]);
            let vals = read_zarr_subset_as_f64(&arr, &subset)?;
            let v = vals.first().copied().unwrap_or(f64::NAN);
            let jv = serde_json::Number::from_f64(v)
                .map(Value::Number)
                .unwrap_or_else(|| Value::String(v.to_string()));
            return Ok(TensorSliceResponse {
                shape,
                dtype,
                row_count: 1,
                col_count: 1,
                row_offset: 0,
                col_offset: 0,
                values: vec![vec![jv]],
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

        let mut ranges = Vec::with_capacity(ndim);
        for ax in 0..ndim {
            if ax == row_axis {
                ranges.push(row_start as u64..row_end as u64);
            } else if Some(ax) == col_axis_opt {
                ranges.push(col_start as u64..col_end as u64);
            } else {
                let idx = req
                    .fixed_indices
                    .get(&ax)
                    .copied()
                    .unwrap_or(0)
                    .min(shape[ax].saturating_sub(1)) as u64;
                ranges.push(idx..idx + 1);
            }
        }
        let subset = ArraySubset::new_with_ranges(&ranges);
        let flat = read_zarr_subset_as_f64(&arr, &subset)?;
        let swapped = col_axis_opt.map(|ca| row_axis > ca).unwrap_or(false);

        let mut values = Vec::with_capacity(row_len);
        for r in 0..row_len {
            let mut row_vals = Vec::with_capacity(col_len);
            for c in 0..col_len {
                let idx = if swapped { c * row_len + r } else { r * col_len + c };
                let v = flat.get(idx).copied().unwrap_or(f64::NAN);
                let jv = if v.is_finite() {
                    serde_json::Number::from_f64(v)
                        .map(Value::Number)
                        .unwrap_or_else(|| Value::String(v.to_string()))
                } else {
                    Value::String(v.to_string())
                };
                row_vals.push(jv);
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
        let arr = self.open_array(node_path)?;
        let shape: Vec<u64> = arr.shape().to_vec();
        let total: u64 = shape.iter().product();
        let limit = max_samples.unwrap_or(200_000).min(total as usize) as u64;

        let ranges: Vec<std::ops::Range<u64>> = if shape.len() == 1 {
            vec![0..limit]
        } else {
            let inner: u64 = shape[1..].iter().product::<u64>().max(1);
            let rows_needed = ((limit + inner - 1) / inner).max(1).min(shape[0]);
            let mut r = vec![0..rows_needed];
            for &d in &shape[1..] {
                r.push(0..d);
            }
            r
        };
        let subset = ArraySubset::new_with_ranges(&ranges);
        let mut vals = read_zarr_subset_as_f64(&arr, &subset)?;
        vals.truncate(limit as usize);
        Ok(vals)
    }

    fn read_categorical_series(
        &self,
        node_path: &str,
        column: Option<&str>,
        max_samples: Option<usize>,
    ) -> Result<Vec<Option<String>>> {
        let nums = self.read_numeric_series(node_path, column, max_samples)?;
        Ok(nums
            .into_iter()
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
        let arr = self.open_array(node_path)?;
        let shape: Vec<usize> = arr.shape().iter().map(|&d| d as usize).collect();
        let ndim = shape.len();

        match mode {
            ImageSliceMode::RowWise | ImageSliceMode::BatchAxis => {
                if ndim < 2 {
                    bail!("Zarr array must be at least 2D for row/batch image extraction");
                }
                if index >= shape[0] {
                    bail!("Image index {} out of bounds (total {})", index, shape[0]);
                }
                let mut ranges = Vec::with_capacity(ndim);
                ranges.push(index as u64..index as u64 + 1);
                for &d in &shape[1..] {
                    ranges.push(0..d as u64);
                }
                let subset = ArraySubset::new_with_ranges(&ranges);
                let vals = read_zarr_subset_as_f64(&arr, &subset)?;
                Ok((vals, shape[1..].to_vec()))
            }
            ImageSliceMode::ColWise => {
                if ndim != 2 {
                    bail!("Col-wise image extraction requires a 2D Zarr array (got {}D)", ndim);
                }
                if index >= shape[1] {
                    bail!("Column index {} out of bounds (total {})", index, shape[1]);
                }
                let ranges = [0..shape[0] as u64, index as u64..index as u64 + 1];
                let subset = ArraySubset::new_with_ranges(&ranges);
                let vals = read_zarr_subset_as_f64(&arr, &subset)?;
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
        let arr = self.open_array(node_path)?;
        let shape = arr.shape();
        match mode {
            ImageSliceMode::RowWise | ImageSliceMode::BatchAxis => {
                Ok(shape.first().copied().unwrap_or(0) as usize)
            }
            ImageSliceMode::ColWise => Ok(shape.get(1).copied().unwrap_or(0) as usize),
            ImageSliceMode::BinaryColumn => Ok(0),
        }
    }
}
