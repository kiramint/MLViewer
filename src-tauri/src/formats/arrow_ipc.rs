use anyhow::{bail, Context, Result};
use arrow::datatypes::SchemaRef;
use arrow::ipc::reader::{FileReader, StreamReader};
use arrow::record_batch::RecordBatch;
use std::collections::BTreeMap;
use std::fs::File;
use std::path::Path;

use crate::engine::types::{
    ColumnInfo, DataNode, DatasetFormat, ImageSliceMode, NodeKind, TableSliceResponse,
};
use crate::engine::DatasetBackend;
use crate::formats::arrow_common::{
    append_categorical_values, append_numeric_values, batch_rows_to_json,
    extract_binary_from_array, extract_numeric_list_from_array, schema_to_columns,
};

pub struct ArrowIpcDataset {
    schema: SchemaRef,
    columns: Vec<ColumnInfo>,
    batches: Vec<RecordBatch>,
    num_rows: usize,
    root: DataNode,
}

impl ArrowIpcDataset {
    pub fn open(path: &Path) -> Result<Self> {
        let (schema, batches, ipc_kind) = {
            let file = File::open(path).with_context(|| format!("Failed to open {}", path.display()))?;
            if let Ok(reader) = FileReader::try_new(file, None) {
                let schema = reader.schema();
                let mut batches = Vec::new();
                for b in reader {
                    batches.push(b?);
                }
                (schema, batches, "file")
            } else {
                let file2 = File::open(path)?;
                let reader = StreamReader::try_new(file2, None)
                    .with_context(|| format!("Invalid Arrow IPC file/stream: {}", path.display()))?;
                let schema = reader.schema();
                let mut batches = Vec::new();
                for b in reader {
                    batches.push(b?);
                }
                (schema, batches, "stream")
            }
        };

        let columns = schema_to_columns(&schema);
        let num_rows: usize = batches.iter().map(|b| b.num_rows()).sum();

        let mut attributes = BTreeMap::new();
        attributes.insert("ipc_format".into(), serde_json::json!(ipc_kind));
        attributes.insert("num_batches".into(), serde_json::json!(batches.len()));
        attributes.insert("num_rows".into(), serde_json::json!(num_rows));

        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("arrow")
            .to_string();

        let root = DataNode {
            id: "/".to_string(),
            name,
            path: "/".to_string(),
            kind: NodeKind::Table {
                num_rows,
                columns: columns.clone(),
            },
            attributes,
        };

        Ok(Self {
            schema,
            columns,
            batches,
            num_rows,
            root,
        })
    }

    fn locate_row(&self, row_index: usize) -> Result<(&RecordBatch, usize)> {
        let mut cursor = 0usize;
        for b in &self.batches {
            if row_index < cursor + b.num_rows() {
                return Ok((b, row_index - cursor));
            }
            cursor += b.num_rows();
        }
        bail!("Row index {} out of bounds (total {})", row_index, self.num_rows)
    }
}

impl DatasetBackend for ArrowIpcDataset {
    fn format(&self) -> DatasetFormat {
        DatasetFormat::Arrow
    }

    fn root(&self) -> &DataNode {
        &self.root
    }

    fn read_table_slice(
        &self,
        _node_path: &str,
        offset: usize,
        limit: usize,
    ) -> Result<TableSliceResponse> {
        if offset >= self.num_rows || limit == 0 {
            return Ok(TableSliceResponse {
                columns: self.columns.clone(),
                rows: vec![],
                total_rows: self.num_rows,
                offset,
            });
        }
        let mut rows = Vec::with_capacity(limit.min(self.num_rows - offset));
        let mut cursor = 0usize;
        for b in &self.batches {
            let b_len = b.num_rows();
            if cursor + b_len <= offset {
                cursor += b_len;
                continue;
            }
            let start = offset.saturating_sub(cursor);
            let remaining = limit - rows.len();
            let mut part = batch_rows_to_json(b, start, remaining);
            rows.append(&mut part);
            cursor += b_len;
            if rows.len() >= limit {
                break;
            }
        }
        Ok(TableSliceResponse {
            columns: self.columns.clone(),
            rows,
            total_rows: self.num_rows,
            offset,
        })
    }

    fn read_numeric_series(
        &self,
        _node_path: &str,
        column: Option<&str>,
        max_samples: Option<usize>,
    ) -> Result<Vec<f64>> {
        let col_name = column.context("Column name is required")?;
        let col_idx = self.schema.index_of(col_name)?;
        let limit = max_samples.unwrap_or(self.num_rows).min(self.num_rows);
        let mut out = Vec::with_capacity(limit.min(65536));
        for b in &self.batches {
            append_numeric_values(b.column(col_idx), &mut out, limit)?;
            if out.len() >= limit {
                break;
            }
        }
        Ok(out)
    }

    fn read_categorical_series(
        &self,
        _node_path: &str,
        column: Option<&str>,
        max_samples: Option<usize>,
    ) -> Result<Vec<Option<String>>> {
        let col_name = column.context("Column name is required")?;
        let col_idx = self.schema.index_of(col_name)?;
        let limit = max_samples.unwrap_or(self.num_rows).min(self.num_rows);
        let mut out = Vec::with_capacity(limit.min(65536));
        for b in &self.batches {
            append_categorical_values(b.column(col_idx), &mut out, limit)?;
            if out.len() >= limit {
                break;
            }
        }
        Ok(out)
    }

    fn read_image_bytes(
        &self,
        _node_path: &str,
        column: &str,
        row_index: usize,
    ) -> Result<Vec<u8>> {
        let col_idx = self.schema.index_of(column)?;
        let (batch, idx) = self.locate_row(row_index)?;
        extract_binary_from_array(batch.column(col_idx), idx)
    }

    fn read_image_f64(
        &self,
        _node_path: &str,
        _mode: ImageSliceMode,
        index: usize,
        column: Option<&str>,
    ) -> Result<(Vec<f64>, Vec<usize>)> {
        let col_name = column.context("Column name is required")?;
        let col_idx = self.schema.index_of(col_name)?;
        let (batch, idx) = self.locate_row(index)?;
        let vals = extract_numeric_list_from_array(batch.column(col_idx), idx)?;
        let len = vals.len();
        Ok((vals, vec![len]))
    }

    fn count_images(
        &self,
        _node_path: &str,
        _mode: ImageSliceMode,
        _column: Option<&str>,
    ) -> Result<usize> {
        Ok(self.num_rows)
    }
}
