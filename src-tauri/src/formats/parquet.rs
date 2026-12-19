use anyhow::{bail, Context, Result};
use arrow::datatypes::SchemaRef;
use parquet::arrow::arrow_reader::ParquetRecordBatchReaderBuilder;
use parquet::arrow::ProjectionMask;
use std::collections::BTreeMap;
use std::fs::File;
use std::path::{Path, PathBuf};

use crate::engine::types::{
    ColumnInfo, DataNode, DatasetFormat, ImageSliceMode, NodeKind, TableSliceResponse,
};
use crate::engine::DatasetBackend;
use crate::formats::arrow_common::{
    append_categorical_values, append_numeric_values, batch_rows_to_json,
    extract_binary_from_array, extract_numeric_list_from_array, schema_to_columns,
};

pub struct ParquetDataset {
    path: PathBuf,
    schema: SchemaRef,
    columns: Vec<ColumnInfo>,
    num_rows: usize,
    row_group_offsets: Vec<(usize, usize)>, // (start_row, num_rows) per row group
    root: DataNode,
}

impl ParquetDataset {
    pub fn open(path: &Path) -> Result<Self> {
        let file = File::open(path).with_context(|| format!("Failed to open {}", path.display()))?;
        let builder = ParquetRecordBatchReaderBuilder::try_new(file)
            .with_context(|| format!("Invalid Parquet file: {}", path.display()))?;

        let metadata = builder.metadata().clone();
        let schema = builder.schema().clone();
        let columns = schema_to_columns(&schema);

        let mut row_group_offsets = Vec::with_capacity(metadata.num_row_groups());
        let mut cursor = 0usize;
        for rg in metadata.row_groups() {
            let n = rg.num_rows() as usize;
            row_group_offsets.push((cursor, n));
            cursor += n;
        }
        let num_rows = cursor;

        let mut attributes = BTreeMap::new();
        attributes.insert("num_row_groups".into(), serde_json::json!(metadata.num_row_groups()));
        attributes.insert("num_rows".into(), serde_json::json!(num_rows));
        attributes.insert("created_by".into(), serde_json::json!(metadata.file_metadata().created_by().unwrap_or("")));
        attributes.insert("version".into(), serde_json::json!(metadata.file_metadata().version()));

        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("table")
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
            path: path.to_path_buf(),
            schema,
            columns,
            num_rows,
            row_group_offsets,
            root,
        })
    }

    fn find_row_groups_for_range(&self, offset: usize, limit: usize) -> (Vec<usize>, usize) {
        let end = (offset + limit).min(self.num_rows);
        let mut rgs = Vec::new();
        let mut first_rg_start = 0usize;
        for (idx, &(rg_start, rg_len)) in self.row_group_offsets.iter().enumerate() {
            let rg_end = rg_start + rg_len;
            if rg_end > offset && rg_start < end {
                if rgs.is_empty() {
                    first_rg_start = rg_start;
                }
                rgs.push(idx);
            }
        }
        (rgs, offset.saturating_sub(first_rg_start))
    }
}

impl DatasetBackend for ParquetDataset {
    fn format(&self) -> DatasetFormat {
        DatasetFormat::Parquet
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

        let (rgs, local_skip) = self.find_row_groups_for_range(offset, limit);
        let file = File::open(&self.path)?;
        let reader = ParquetRecordBatchReaderBuilder::try_new(file)?
            .with_row_groups(rgs)
            .with_batch_size(limit.max(256))
            .build()?;

        let mut rows = Vec::with_capacity(limit.min(self.num_rows - offset));
        let mut skipped = 0usize;
        for batch_res in reader {
            let batch = batch_res?;
            let batch_len = batch.num_rows();
            if skipped + batch_len <= local_skip {
                skipped += batch_len;
                continue;
            }
            let start_in_batch = local_skip.saturating_sub(skipped);
            skipped += start_in_batch;
            let remaining = limit - rows.len();
            let mut batch_rows = batch_rows_to_json(&batch, start_in_batch, remaining);
            rows.append(&mut batch_rows);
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
        let col_name = column.context("Column name is required for Parquet numeric series")?;
        let col_idx = self.schema.index_of(col_name)?;
        let limit = max_samples.unwrap_or(self.num_rows).min(self.num_rows);

        let file = File::open(&self.path)?;
        let builder = ParquetRecordBatchReaderBuilder::try_new(file)?;
        let mask = ProjectionMask::roots(builder.parquet_schema(), [col_idx]);
        let reader = builder.with_projection(mask).with_batch_size(8192).build()?;

        let mut out = Vec::with_capacity(limit.min(65536));
        for batch_res in reader {
            let batch = batch_res?;
            append_numeric_values(batch.column(0), &mut out, limit)?;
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
        let col_name = column.context("Column name is required for Parquet categorical series")?;
        let col_idx = self.schema.index_of(col_name)?;
        let limit = max_samples.unwrap_or(self.num_rows).min(self.num_rows);

        let file = File::open(&self.path)?;
        let builder = ParquetRecordBatchReaderBuilder::try_new(file)?;
        let mask = ProjectionMask::roots(builder.parquet_schema(), [col_idx]);
        let reader = builder.with_projection(mask).with_batch_size(8192).build()?;

        let mut out = Vec::with_capacity(limit.min(65536));
        for batch_res in reader {
            let batch = batch_res?;
            append_categorical_values(batch.column(0), &mut out, limit)?;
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
        if row_index >= self.num_rows {
            bail!("Row index {} out of bounds (total {})", row_index, self.num_rows);
        }
        let col_idx = self.schema.index_of(column)?;
        let (rgs, local_skip) = self.find_row_groups_for_range(row_index, 1);

        let file = File::open(&self.path)?;
        let builder = ParquetRecordBatchReaderBuilder::try_new(file)?;
        let mask = ProjectionMask::roots(builder.parquet_schema(), [col_idx]);
        let reader = builder.with_row_groups(rgs).with_projection(mask).build()?;

        let mut skipped = 0usize;
        for batch_res in reader {
            let batch = batch_res?;
            if skipped + batch.num_rows() <= local_skip {
                skipped += batch.num_rows();
                continue;
            }
            let idx = local_skip - skipped;
            return extract_binary_from_array(batch.column(0), idx);
        }
        bail!("Row {} not found", row_index)
    }

    fn read_image_f64(
        &self,
        _node_path: &str,
        _mode: ImageSliceMode,
        index: usize,
        column: Option<&str>,
    ) -> Result<(Vec<f64>, Vec<usize>)> {
        let col_name = column.context("Column name is required for Parquet list image")?;
        if index >= self.num_rows {
            bail!("Row index {} out of bounds", index);
        }
        let col_idx = self.schema.index_of(col_name)?;
        let (rgs, local_skip) = self.find_row_groups_for_range(index, 1);

        let file = File::open(&self.path)?;
        let builder = ParquetRecordBatchReaderBuilder::try_new(file)?;
        let mask = ProjectionMask::roots(builder.parquet_schema(), [col_idx]);
        let reader = builder.with_row_groups(rgs).with_projection(mask).build()?;

        let mut skipped = 0usize;
        for batch_res in reader {
            let batch = batch_res?;
            if skipped + batch.num_rows() <= local_skip {
                skipped += batch.num_rows();
                continue;
            }
            let idx = local_skip - skipped;
            let vals = extract_numeric_list_from_array(batch.column(0), idx)?;
            let len = vals.len();
            return Ok((vals, vec![len]));
        }
        bail!("Row {} not found", index)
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
