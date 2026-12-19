use anyhow::{bail, Context, Result};
use arrow::array::*;
use arrow::datatypes::{DataType, Schema};
use arrow::record_batch::RecordBatch;
use arrow::util::display::array_value_to_string;
use serde_json::Value;

use crate::engine::types::ColumnInfo;

pub fn is_numeric_arrow_type(dt: &DataType) -> bool {
    matches!(
        dt,
        DataType::Int8
            | DataType::Int16
            | DataType::Int32
            | DataType::Int64
            | DataType::UInt8
            | DataType::UInt16
            | DataType::UInt32
            | DataType::UInt64
            | DataType::Float16
            | DataType::Float32
            | DataType::Float64
    )
}

pub fn is_binary_or_image_arrow_type(dt: &DataType) -> bool {
    match dt {
        DataType::Binary | DataType::LargeBinary | DataType::FixedSizeBinary(_) => true,
        DataType::Struct(fields) => fields.iter().any(|f| {
            f.name() == "bytes"
                && matches!(
                    f.data_type(),
                    DataType::Binary | DataType::LargeBinary | DataType::FixedSizeBinary(_)
                )
        }),
        _ => false,
    }
}

pub fn schema_to_columns(schema: &Schema) -> Vec<ColumnInfo> {
    schema
        .fields()
        .iter()
        .map(|f| {
            let dt = f.data_type();
            ColumnInfo {
                name: f.name().clone(),
                dtype: format!("{}", dt),
                nullable: f.is_nullable(),
                is_numeric: is_numeric_arrow_type(dt),
                is_binary: is_binary_or_image_arrow_type(dt),
            }
        })
        .collect()
}

pub fn cell_to_json(array: &ArrayRef, row: usize) -> Value {
    if array.is_null(row) {
        return Value::Null;
    }
    match array.data_type() {
        DataType::Boolean => {
            let a = array.as_any().downcast_ref::<BooleanArray>().unwrap();
            Value::Bool(a.value(row))
        }
        DataType::Int8 => Value::from(array.as_any().downcast_ref::<Int8Array>().unwrap().value(row)),
        DataType::Int16 => Value::from(array.as_any().downcast_ref::<Int16Array>().unwrap().value(row)),
        DataType::Int32 => Value::from(array.as_any().downcast_ref::<Int32Array>().unwrap().value(row)),
        DataType::Int64 => Value::from(array.as_any().downcast_ref::<Int64Array>().unwrap().value(row)),
        DataType::UInt8 => Value::from(array.as_any().downcast_ref::<UInt8Array>().unwrap().value(row)),
        DataType::UInt16 => Value::from(array.as_any().downcast_ref::<UInt16Array>().unwrap().value(row)),
        DataType::UInt32 => Value::from(array.as_any().downcast_ref::<UInt32Array>().unwrap().value(row)),
        DataType::UInt64 => Value::from(array.as_any().downcast_ref::<UInt64Array>().unwrap().value(row)),
        DataType::Float16 => {
            let v = array.as_any().downcast_ref::<Float16Array>().unwrap().value(row).to_f64();
            serde_json::Number::from_f64(v).map(Value::Number).unwrap_or_else(|| Value::String(format!("{}", v)))
        }
        DataType::Float32 => {
            let v = array.as_any().downcast_ref::<Float32Array>().unwrap().value(row) as f64;
            serde_json::Number::from_f64(v).map(Value::Number).unwrap_or_else(|| Value::String(format!("{}", v)))
        }
        DataType::Float64 => {
            let v = array.as_any().downcast_ref::<Float64Array>().unwrap().value(row);
            serde_json::Number::from_f64(v).map(Value::Number).unwrap_or_else(|| Value::String(format!("{}", v)))
        }
        DataType::Binary => {
            let b = array.as_any().downcast_ref::<BinaryArray>().unwrap().value(row);
            Value::String(format!("<Binary {} B>", b.len()))
        }
        DataType::LargeBinary => {
            let b = array.as_any().downcast_ref::<LargeBinaryArray>().unwrap().value(row);
            Value::String(format!("<Binary {} B>", b.len()))
        }
        DataType::FixedSizeBinary(_) => {
            let b = array.as_any().downcast_ref::<FixedSizeBinaryArray>().unwrap().value(row);
            Value::String(format!("<Binary {} B>", b.len()))
        }
        DataType::Struct(_) if is_binary_or_image_arrow_type(array.data_type()) => {
            if let Ok(bytes) = extract_binary_from_array(array, row) {
                Value::String(format!("<Image {} B>", bytes.len()))
            } else {
                Value::String(array_value_to_string(array, row).unwrap_or_default())
            }
        }
        _ => {
            let s = array_value_to_string(array, row).unwrap_or_default();
            if s.len() > 256 {
                let truncated: String = s.chars().take(256).collect();
                Value::String(format!("{}…", truncated))
            } else {
                Value::String(s)
            }
        }
    }
}

pub fn batch_rows_to_json(batch: &RecordBatch, start_row: usize, count: usize) -> Vec<Vec<Value>> {
    let end = (start_row + count).min(batch.num_rows());
    let num_cols = batch.num_columns();
    let mut rows = Vec::with_capacity(end.saturating_sub(start_row));
    for r in start_row..end {
        let mut row_vals = Vec::with_capacity(num_cols);
        for c in 0..num_cols {
            row_vals.push(cell_to_json(batch.column(c), r));
        }
        rows.push(row_vals);
    }
    rows
}

pub fn append_numeric_values(array: &ArrayRef, out: &mut Vec<f64>, limit: usize) -> Result<()> {
    let n = array.len().min(limit.saturating_sub(out.len()));
    match array.data_type() {
        DataType::Int8 => {
            let a = array.as_any().downcast_ref::<Int8Array>().unwrap();
            for i in 0..n { out.push(if a.is_null(i) { f64::NAN } else { a.value(i) as f64 }); }
        }
        DataType::Int16 => {
            let a = array.as_any().downcast_ref::<Int16Array>().unwrap();
            for i in 0..n { out.push(if a.is_null(i) { f64::NAN } else { a.value(i) as f64 }); }
        }
        DataType::Int32 => {
            let a = array.as_any().downcast_ref::<Int32Array>().unwrap();
            for i in 0..n { out.push(if a.is_null(i) { f64::NAN } else { a.value(i) as f64 }); }
        }
        DataType::Int64 => {
            let a = array.as_any().downcast_ref::<Int64Array>().unwrap();
            for i in 0..n { out.push(if a.is_null(i) { f64::NAN } else { a.value(i) as f64 }); }
        }
        DataType::UInt8 => {
            let a = array.as_any().downcast_ref::<UInt8Array>().unwrap();
            for i in 0..n { out.push(if a.is_null(i) { f64::NAN } else { a.value(i) as f64 }); }
        }
        DataType::UInt16 => {
            let a = array.as_any().downcast_ref::<UInt16Array>().unwrap();
            for i in 0..n { out.push(if a.is_null(i) { f64::NAN } else { a.value(i) as f64 }); }
        }
        DataType::UInt32 => {
            let a = array.as_any().downcast_ref::<UInt32Array>().unwrap();
            for i in 0..n { out.push(if a.is_null(i) { f64::NAN } else { a.value(i) as f64 }); }
        }
        DataType::UInt64 => {
            let a = array.as_any().downcast_ref::<UInt64Array>().unwrap();
            for i in 0..n { out.push(if a.is_null(i) { f64::NAN } else { a.value(i) as f64 }); }
        }
        DataType::Float16 => {
            let a = array.as_any().downcast_ref::<Float16Array>().unwrap();
            for i in 0..n { out.push(if a.is_null(i) { f64::NAN } else { a.value(i).to_f64() }); }
        }
        DataType::Float32 => {
            let a = array.as_any().downcast_ref::<Float32Array>().unwrap();
            for i in 0..n { out.push(if a.is_null(i) { f64::NAN } else { a.value(i) as f64 }); }
        }
        DataType::Float64 => {
            let a = array.as_any().downcast_ref::<Float64Array>().unwrap();
            for i in 0..n { out.push(if a.is_null(i) { f64::NAN } else { a.value(i) }); }
        }
        other => bail!("Column type {} is not numeric", other),
    }
    Ok(())
}

pub fn append_categorical_values(
    array: &ArrayRef,
    out: &mut Vec<Option<String>>,
    limit: usize,
) -> Result<()> {
    let n = array.len().min(limit.saturating_sub(out.len()));
    for i in 0..n {
        if array.is_null(i) {
            out.push(None);
        } else {
            let s = array_value_to_string(array, i).unwrap_or_default();
            out.push(Some(s));
        }
    }
    Ok(())
}

pub fn extract_binary_from_array(array: &ArrayRef, row: usize) -> Result<Vec<u8>> {
    if row >= array.len() || array.is_null(row) {
        bail!("Row {} is null or out of bounds", row);
    }
    match array.data_type() {
        DataType::Binary => Ok(array.as_any().downcast_ref::<BinaryArray>().unwrap().value(row).to_vec()),
        DataType::LargeBinary => Ok(array.as_any().downcast_ref::<LargeBinaryArray>().unwrap().value(row).to_vec()),
        DataType::FixedSizeBinary(_) => Ok(array.as_any().downcast_ref::<FixedSizeBinaryArray>().unwrap().value(row).to_vec()),
        DataType::Struct(_) => {
            let s = array.as_any().downcast_ref::<StructArray>().unwrap();
            let bytes_col = s
                .column_by_name("bytes")
                .context("Struct column does not contain a 'bytes' field")?;
            extract_binary_from_array(bytes_col, row)
        }
        dt => bail!("Column type {} is not a binary/image column", dt),
    }
}

pub fn extract_numeric_list_from_array(array: &ArrayRef, row: usize) -> Result<Vec<f64>> {
    if row >= array.len() || array.is_null(row) {
        bail!("Row {} is null or out of bounds", row);
    }
    match array.data_type() {
        DataType::List(_) => {
            let list = array.as_any().downcast_ref::<ListArray>().unwrap();
            let values = list.value(row);
            let mut out = Vec::with_capacity(values.len());
            append_numeric_values(&values, &mut out, values.len())?;
            Ok(out)
        }
        DataType::LargeList(_) => {
            let list = array.as_any().downcast_ref::<LargeListArray>().unwrap();
            let values = list.value(row);
            let mut out = Vec::with_capacity(values.len());
            append_numeric_values(&values, &mut out, values.len())?;
            Ok(out)
        }
        DataType::FixedSizeList(_, _) => {
            let list = array.as_any().downcast_ref::<FixedSizeListArray>().unwrap();
            let values = list.value(row);
            let mut out = Vec::with_capacity(values.len());
            append_numeric_values(&values, &mut out, values.len())?;
            Ok(out)
        }
        dt => bail!("Column type {} is not a numeric list column", dt),
    }
}
