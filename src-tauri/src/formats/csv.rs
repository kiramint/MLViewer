use anyhow::{Context, Result};
use arrow::csv::reader::Format;
use arrow::csv::ReaderBuilder;
use arrow::datatypes::SchemaRef;
use arrow::record_batch::RecordBatch;
use std::collections::BTreeMap;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::sync::Arc;

use crate::engine::types::{
    ColumnInfo, DataNode, DatasetFormat, ImageSliceMode, NodeKind, TableSliceResponse,
};
use crate::engine::DatasetBackend;
use crate::formats::arrow_common::{
    append_categorical_values, append_numeric_values, batch_rows_to_json, schema_to_columns,
};

pub struct CsvDataset {
    schema: SchemaRef,
    columns: Vec<ColumnInfo>,
    batches: Vec<RecordBatch>,
    num_rows: usize,
    root: DataNode,
}

impl CsvDataset {
    pub fn open(path: &Path) -> Result<Self> {
        let delimiter = detect_delimiter(path);
        let format = Format::default().with_header(true).with_delimiter(delimiter);

        let mut file = File::open(path).with_context(|| format!("Failed to open {}", path.display()))?;
        let (inferred_schema, _) = format
            .infer_schema(&mut file, Some(2000))
            .with_context(|| format!("Failed to infer CSV schema for {}", path.display()))?;
        let schema = Arc::new(inferred_schema);

        let file2 = File::open(path)?;
        let reader = ReaderBuilder::new(schema.clone())
            .with_format(format)
            .with_batch_size(4096)
            .build(file2)?;

        let mut batches = Vec::new();
        for b in reader {
            batches.push(b?);
        }

        let columns = schema_to_columns(&schema);
        let num_rows: usize = batches.iter().map(|b| b.num_rows()).sum();

        let mut attributes = BTreeMap::new();
        attributes.insert("delimiter".into(), serde_json::json!((delimiter as char).to_string()));
        attributes.insert("num_rows".into(), serde_json::json!(num_rows));

        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("csv")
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
}

fn detect_delimiter(path: &Path) -> u8 {
    if path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("tsv"))
        .unwrap_or(false)
    {
        return b'\t';
    }
    if let Ok(file) = File::open(path) {
        let mut reader = BufReader::new(file);
        let mut first_line = String::new();
        if reader.read_line(&mut first_line).is_ok() {
            let commas = first_line.matches(',').count();
            let tabs = first_line.matches('\t').count();
            let semis = first_line.matches(';').count();
            if tabs > commas && tabs >= semis {
                return b'\t';
            }
            if semis > commas && semis > tabs {
                return b';';
            }
        }
    }
    b','
}

impl DatasetBackend for CsvDataset {
    fn format(&self) -> DatasetFormat {
        DatasetFormat::Csv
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

    fn count_images(
        &self,
        _node_path: &str,
        _mode: ImageSliceMode,
        _column: Option<&str>,
    ) -> Result<usize> {
        Ok(0)
    }
}
