use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

use crate::engine::DatasetBackend;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LineChartRequest {
    pub handle: String,
    pub node_path: String,
    /// Optional X-axis column (if None, uses 0..N index)
    pub x_column: Option<String>,
    /// One or more Y-axis columns (for Table); empty/ignored for 1D/ND Tensor
    #[serde(default)]
    pub y_columns: Vec<String>,
    #[serde(default = "default_max_points")]
    pub max_points: usize,
    /// Optional EMA smoothing factor in (0, 1); 0 disables smoothing
    #[serde(default)]
    pub ema_alpha: f64,
}

fn default_max_points() -> usize {
    4000
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LineSeries {
    pub name: String,
    /// Pairs of [x, y]
    pub points: Vec<[f64; 2]>,
    pub raw_count: usize,
    pub downsampled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LineChartResponse {
    pub x_label: String,
    pub series: Vec<LineSeries>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistogramRequest {
    pub handle: String,
    pub node_path: String,
    pub column: Option<String>,
    #[serde(default = "default_bins")]
    pub bins: usize,
    #[serde(default = "default_max_samples")]
    pub max_samples: usize,
}

fn default_bins() -> usize {
    40
}

fn default_max_samples() -> usize {
    500_000
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SummaryStats {
    pub total_count: usize,
    pub valid_count: usize,
    pub nan_count: usize,
    pub min: f64,
    pub max: f64,
    pub mean: f64,
    pub std: f64,
    pub p50: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistogramBin {
    pub start: f64,
    pub end: f64,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistogramResponse {
    pub label: String,
    pub bins: Vec<HistogramBin>,
    pub stats: SummaryStats,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TopKRequest {
    pub handle: String,
    pub node_path: String,
    pub column: Option<String>,
    #[serde(default = "default_k")]
    pub k: usize,
    /// "top" (most frequent) or "bottom" (least frequent)
    #[serde(default = "default_order")]
    pub order: String,
    #[serde(default = "default_true")]
    pub group_others: bool,
    #[serde(default = "default_max_samples")]
    pub max_samples: usize,
}

fn default_k() -> usize {
    20
}
fn default_order() -> String {
    "top".to_string()
}
fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TopKItem {
    pub label: String,
    pub count: usize,
    pub ratio: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TopKResponse {
    pub label: String,
    pub total_count: usize,
    pub unique_count: usize,
    pub null_count: usize,
    pub items: Vec<TopKItem>,
}

pub fn compute_line_chart(
    backend: &dyn DatasetBackend,
    req: &LineChartRequest,
) -> Result<LineChartResponse> {
    let max_read = 500_000usize;
    let x_vals_opt = if let Some(ref xc) = req.x_column {
        if !xc.is_empty() {
            Some(backend.read_numeric_series(&req.node_path, Some(xc), Some(max_read))?)
        } else {
            None
        }
    } else {
        None
    };

    let x_label = req
        .x_column
        .as_deref()
        .filter(|s| !s.is_empty())
        .unwrap_or("Index")
        .to_string();

    let targets: Vec<(String, Option<&str>)> = if req.y_columns.is_empty() {
        vec![(req.node_path.clone(), None)]
    } else {
        req.y_columns
            .iter()
            .map(|c| (c.clone(), Some(c.as_str())))
            .collect()
    };

    let max_points = req.max_points.clamp(64, 50_000);
    let mut series = Vec::with_capacity(targets.len());

    for (name, col_opt) in targets {
        let mut y_vals = backend.read_numeric_series(&req.node_path, col_opt, Some(max_read))?;
        let raw_count = y_vals.len();

        // Optional EMA smoothing
        if req.ema_alpha > 0.0 && req.ema_alpha < 1.0 && !y_vals.is_empty() {
            let alpha = req.ema_alpha;
            let mut acc = y_vals[0];
            for v in &mut y_vals {
                if v.is_finite() {
                    if !acc.is_finite() {
                        acc = *v;
                    } else {
                        acc = alpha * (*v) + (1.0 - alpha) * acc;
                    }
                    *v = acc;
                }
            }
        }

        let mut pairs: Vec<[f64; 2]> = Vec::with_capacity(raw_count);
        for (i, &y) in y_vals.iter().enumerate() {
            if !y.is_finite() {
                continue;
            }
            let x = x_vals_opt
                .as_ref()
                .and_then(|xs| xs.get(i).copied())
                .unwrap_or(i as f64);
            if x.is_finite() {
                pairs.push([x, y]);
            }
        }

        let downsampled = pairs.len() > max_points;
        let points = if downsampled {
            lttb_downsample(&pairs, max_points)
        } else {
            pairs
        };

        series.push(LineSeries {
            name,
            points,
            raw_count,
            downsampled,
        });
    }

    Ok(LineChartResponse { x_label, series })
}

/// Largest-Triangle-Three-Buckets (LTTB) downsampling preserving visual peaks and valleys.
fn lttb_downsample(data: &[[f64; 2]], threshold: usize) -> Vec<[f64; 2]> {
    let n = data.len();
    if threshold >= n || threshold <= 2 {
        return data.to_vec();
    }

    let mut sampled = Vec::with_capacity(threshold);
    sampled.push(data[0]);

    let every = (n - 2) as f64 / (threshold - 2) as f64;
    let mut a = 0usize;

    for i in 0..(threshold - 2) {
        let range_start = ((i as f64 + 1.0) * every).floor() as usize + 1;
        let range_end = (((i as f64 + 2.0) * every).floor() as usize + 1).min(n);

        // Average of next bucket
        let mut avg_x = 0.0;
        let mut avg_y = 0.0;
        let count = (range_end.saturating_sub(range_start)).max(1) as f64;
        for pt in &data[range_start..range_end] {
            avg_x += pt[0];
            avg_y += pt[1];
        }
        avg_x /= count;
        avg_y /= count;

        // Current bucket
        let cur_start = ((i as f64) * every).floor() as usize + 1;
        let cur_end = range_start.min(n);

        let ax = data[a][0];
        let ay = data[a][1];

        let mut max_area = -1.0f64;
        let mut next_a = cur_start.min(n - 1);

        for idx in cur_start..cur_end {
            let area = ((ax - avg_x) * (data[idx][1] - ay) - (ax - data[idx][0]) * (avg_y - ay)).abs();
            if area > max_area {
                max_area = area;
                next_a = idx;
            }
        }

        sampled.push(data[next_a]);
        a = next_a;
    }

    sampled.push(data[n - 1]);
    sampled
}

pub fn compute_histogram(
    backend: &dyn DatasetBackend,
    req: &HistogramRequest,
) -> Result<HistogramResponse> {
    let vals = backend.read_numeric_series(
        &req.node_path,
        req.column.as_deref(),
        Some(req.max_samples),
    )?;
    let total_count = vals.len();
    let mut finite: Vec<f64> = vals.into_iter().filter(|v| v.is_finite()).collect();
    let valid_count = finite.len();
    let nan_count = total_count - valid_count;

    if valid_count == 0 {
        bail!("No finite numeric values found for histogram");
    }

    finite.sort_by(|a, b| a.total_cmp(b));
    let min = finite[0];
    let max = finite[valid_count - 1];
    let p50 = finite[valid_count / 2];

    let sum: f64 = finite.iter().sum();
    let mean = sum / valid_count as f64;
    let var: f64 = finite
        .iter()
        .map(|&v| {
            let d = v - mean;
            d * d
        })
        .sum::<f64>()
        / valid_count as f64;
    let std = var.sqrt();

    let num_bins = req.bins.clamp(5, 256);
    let span = if (max - min).abs() < 1e-12 {
        1.0
    } else {
        max - min
    };
    let bin_width = span / num_bins as f64;
    let mut counts = vec![0usize; num_bins];

    for &v in &finite {
        let idx = (((v - min) / span) * num_bins as f64).floor() as isize;
        let clamped = idx.clamp(0, (num_bins - 1) as isize) as usize;
        counts[clamped] += 1;
    }

    let bins = counts
        .into_iter()
        .enumerate()
        .map(|(i, count)| HistogramBin {
            start: min + i as f64 * bin_width,
            end: min + (i + 1) as f64 * bin_width,
            count,
        })
        .collect();

    let label = req
        .column
        .clone()
        .unwrap_or_else(|| req.node_path.clone());

    Ok(HistogramResponse {
        label,
        bins,
        stats: SummaryStats {
            total_count,
            valid_count,
            nan_count,
            min,
            max,
            mean,
            std,
            p50,
        },
    })
}

pub fn compute_topk(backend: &dyn DatasetBackend, req: &TopKRequest) -> Result<TopKResponse> {
    let vals = backend.read_categorical_series(
        &req.node_path,
        req.column.as_deref(),
        Some(req.max_samples),
    )?;
    let total_count = vals.len();
    let mut null_count = 0usize;
    let mut freq: HashMap<String, usize> = HashMap::new();

    for opt in vals {
        match opt {
            Some(s) => *freq.entry(s).or_insert(0) += 1,
            None => null_count += 1,
        }
    }

    let unique_count = freq.len();
    let mut entries: Vec<(String, usize)> = freq.into_iter().collect();

    if req.order == "bottom" {
        entries.sort_by(|a, b| a.1.cmp(&b.1).then_with(|| a.0.cmp(&b.0)));
    } else {
        entries.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    }

    let k = req.k.clamp(1, 200);
    let denom = total_count.max(1) as f64;
    let mut items: Vec<TopKItem> = entries
        .iter()
        .take(k)
        .map(|(label, count)| TopKItem {
            label: label.clone(),
            count: *count,
            ratio: *count as f64 / denom,
        })
        .collect();

    if req.group_others && entries.len() > k {
        let other_count: usize = entries[k..].iter().map(|(_, c)| *c).sum();
        if other_count > 0 {
            items.push(TopKItem {
                label: format!("Others ({} unique)", entries.len() - k),
                count: other_count,
                ratio: other_count as f64 / denom,
            });
        }
    }

    let label = req
        .column
        .clone()
        .unwrap_or_else(|| req.node_path.clone());

    Ok(TopKResponse {
        label,
        total_count,
        unique_count,
        null_count,
        items,
    })
}
