use anyhow::{bail, Context, Result};
use byteorder::{LittleEndian, WriteBytesExt};

use crate::engine::find_node;
use crate::engine::types::{
    ChannelLayout, Colormap, ImageMetaResponse, ImageRenderRequest, ImageSliceMode, MemoryOrder,
    NodeKind, NormalizeMode,
};
use crate::engine::DatasetBackend;

/// Inspect a node and suggest sensible default image extraction settings.
pub fn inspect_image_meta(backend: &dyn DatasetBackend, node_path: &str) -> Result<ImageMetaResponse> {
    let node = find_node(backend.root(), node_path)
        .with_context(|| format!("Node not found: {}", node_path))?;

    match &node.kind {
        NodeKind::Table { num_rows, columns } => {
            let binary_cols: Vec<String> = columns
                .iter()
                .filter(|c| c.is_binary)
                .map(|c| c.name.clone())
                .collect();
            Ok(ImageMetaResponse {
                total_images: *num_rows,
                suggested_mode: if !binary_cols.is_empty() {
                    ImageSliceMode::BinaryColumn
                } else {
                    ImageSliceMode::RowWise
                },
                suggested_width: None,
                suggested_height: None,
                suggested_channels: 3,
                suggested_layout: ChannelLayout::Hwc,
                available_binary_columns: binary_cols,
                shape: None,
            })
        }
        NodeKind::Tensor { shape, .. } => {
            let ndim = shape.len();
            if ndim == 2 {
                let (r, c) = (shape[0], shape[1]);
                let row_guess = infer_hwc_from_flat(c);
                let col_guess = infer_hwc_from_flat(r);

                // Heuristic: if columns don't factor cleanly into an image but rows do, suggest ColWise!
                let (mode, total, (h, w, ch)) = match (row_guess, col_guess) {
                    (Some(g), None) => (ImageSliceMode::RowWise, r, g),
                    (None, Some(g)) => (ImageSliceMode::ColWise, c, g),
                    (Some(g), Some(_)) => (ImageSliceMode::RowWise, r, g),
                    (None, None) => {
                        let side = (c as f64).sqrt().floor().max(1.0) as usize;
                        (ImageSliceMode::RowWise, r, (side, (c + side - 1) / side, 1))
                    }
                };
                Ok(ImageMetaResponse {
                    total_images: total,
                    suggested_mode: mode,
                    suggested_width: Some(w),
                    suggested_height: Some(h),
                    suggested_channels: ch,
                    suggested_layout: ChannelLayout::Hwc,
                    available_binary_columns: vec![],
                    shape: Some(shape.clone()),
                })
            } else if ndim == 3 {
                let (n, d1, d2) = (shape[0], shape[1], shape[2]);
                Ok(ImageMetaResponse {
                    total_images: n,
                    suggested_mode: ImageSliceMode::BatchAxis,
                    suggested_width: Some(d2),
                    suggested_height: Some(d1),
                    suggested_channels: 1,
                    suggested_layout: ChannelLayout::Hwc,
                    available_binary_columns: vec![],
                    shape: Some(shape.clone()),
                })
            } else if ndim == 4 {
                let (n, d1, d2, d3) = (shape[0], shape[1], shape[2], shape[3]);
                if matches!(d1, 1 | 3 | 4) && !matches!(d3, 1 | 3 | 4) {
                    Ok(ImageMetaResponse {
                        total_images: n,
                        suggested_mode: ImageSliceMode::BatchAxis,
                        suggested_width: Some(d3),
                        suggested_height: Some(d2),
                        suggested_channels: d1,
                        suggested_layout: ChannelLayout::Chw,
                        available_binary_columns: vec![],
                        shape: Some(shape.clone()),
                    })
                } else {
                    Ok(ImageMetaResponse {
                        total_images: n,
                        suggested_mode: ImageSliceMode::BatchAxis,
                        suggested_width: Some(d2),
                        suggested_height: Some(d1),
                        suggested_channels: d3,
                        suggested_layout: ChannelLayout::Hwc,
                        available_binary_columns: vec![],
                        shape: Some(shape.clone()),
                    })
                }
            } else {
                Ok(ImageMetaResponse {
                    total_images: 0,
                    suggested_mode: ImageSliceMode::RowWise,
                    suggested_width: None,
                    suggested_height: None,
                    suggested_channels: 1,
                    suggested_layout: ChannelLayout::Hwc,
                    available_binary_columns: vec![],
                    shape: Some(shape.clone()),
                })
            }
        }
        NodeKind::Group { .. } => Ok(ImageMetaResponse {
            total_images: 0,
            suggested_mode: ImageSliceMode::RowWise,
            suggested_width: None,
            suggested_height: None,
            suggested_channels: 1,
            suggested_layout: ChannelLayout::Hwc,
            available_binary_columns: vec![],
            shape: None,
        }),
    }
}

/// Try to infer (H, W, C) from a flattened pixel vector length (e.g. 784 -> 28x28x1, 3072 -> 32x32x3).
fn infer_hwc_from_flat(len: usize) -> Option<(usize, usize, usize)> {
    if len < 16 {
        return None;
    }
    for ch in [1usize, 3, 4] {
        if len % ch == 0 {
            let pixels = len / ch;
            let side = (pixels as f64).sqrt().round() as usize;
            if side >= 4 && side * side == pixels {
                return Some((side, side, ch));
            }
        }
    }
    None
}

/// Render an image into a binary buffer:
/// [0..4] width u32
/// [4..8] height u32
/// [8..12] channels u32
/// [12..20] raw_min f64
/// [20..28] raw_max f64
/// [28 .. 28 + W*H*4] RGBA u8 pixels
/// [optional] W*H*channels f32 raw values if `include_raw` is true
pub fn render_image_frame(
    backend: &dyn DatasetBackend,
    req: &ImageRenderRequest,
    include_raw: bool,
) -> Result<Vec<u8>> {
    if req.mode == ImageSliceMode::BinaryColumn {
        let col = req
            .column
            .as_deref()
            .context("Column name is required for binary image column mode")?;
        let bytes = backend.read_image_bytes(&req.node_path, col, req.index)?;
        let img = image::load_from_memory(&bytes)
            .with_context(|| format!("Failed to decode encoded image at row {}", req.index))?;
        let rgba = img.to_rgba8();
        let (w, h) = rgba.dimensions();
        let raw_rgba = rgba.into_raw();

        let extra = if include_raw { (w * h * 4) as usize * 4 } else { 0 };
        let mut buf = Vec::with_capacity(28 + raw_rgba.len() + extra);
        buf.write_u32::<LittleEndian>(w)?;
        buf.write_u32::<LittleEndian>(h)?;
        buf.write_u32::<LittleEndian>(4)?;
        buf.write_f64::<LittleEndian>(0.0)?;
        buf.write_f64::<LittleEndian>(255.0)?;
        buf.extend_from_slice(&raw_rgba);
        if include_raw {
            for &b in &raw_rgba {
                buf.write_f32::<LittleEndian>(b as f32)?;
            }
        }
        return Ok(buf);
    }

    let (vals, natural_shape) =
        backend.read_image_f64(&req.node_path, req.mode, req.index, req.column.as_deref())?;
    let total = vals.len();
    if total == 0 {
        bail!("Empty image slice at index {}", req.index);
    }

    // Determine (H, W, C)
    let (mut h, mut w, ch) = resolve_dimensions(&natural_shape, total, req);
    let expected = h * w * ch;
    if expected == 0 {
        bail!("Invalid image dimensions: {}x{}x{}", w, h, ch);
    }

    // Build HWC buffer in f64 (applying C/F order, CHW/HWC layout, and optional transpose)
    let mut hwc = vec![0.0f64; h * w * ch];
    for y in 0..h {
        for x in 0..w {
            for c in 0..ch {
                let src_idx = match (req.layout, req.order) {
                    (ChannelLayout::Hwc, MemoryOrder::C) => (y * w + x) * ch + c,
                    (ChannelLayout::Chw, MemoryOrder::C) => (c * h + y) * w + x,
                    (ChannelLayout::Hwc, MemoryOrder::F) => (c * w + x) * h + y,
                    (ChannelLayout::Chw, MemoryOrder::F) => (x * h + y) * ch + c,
                };
                let val = vals.get(src_idx).copied().unwrap_or(0.0);
                hwc[(y * w + x) * ch + c] = val;
            }
        }
    }

    if req.transpose {
        let mut transposed = vec![0.0f64; h * w * ch];
        for y in 0..h {
            for x in 0..w {
                for c in 0..ch {
                    transposed[(x * h + y) * ch + c] = hwc[(y * w + x) * ch + c];
                }
            }
        }
        hwc = transposed;
        std::mem::swap(&mut h, &mut w);
    }

    // Compute raw min/max and normalization range
    let (raw_min, raw_max, norm_lo, norm_hi) = compute_norm_bounds(&hwc, req.normalize);
    let span = (norm_hi - norm_lo).max(1e-12);

    let pixel_count = w * h;
    let mut rgba = vec![255u8; pixel_count * 4];
    for i in 0..pixel_count {
        match ch {
            1 => {
                let v = hwc[i];
                let t = if v.is_finite() {
                    ((v - norm_lo) / span).clamp(0.0, 1.0)
                } else {
                    0.0
                };
                let [r, g, b] = apply_colormap(req.colormap, t);
                rgba[i * 4] = r;
                rgba[i * 4 + 1] = g;
                rgba[i * 4 + 2] = b;
                rgba[i * 4 + 3] = 255;
            }
            3 => {
                for c in 0..3 {
                    let v = hwc[i * 3 + c];
                    let t = if v.is_finite() {
                        ((v - norm_lo) / span).clamp(0.0, 1.0)
                    } else {
                        0.0
                    };
                    rgba[i * 4 + c] = (t * 255.0).round() as u8;
                }
                rgba[i * 4 + 3] = 255;
            }
            4 => {
                for c in 0..4 {
                    let v = hwc[i * 4 + c];
                    let t = if v.is_finite() {
                        ((v - norm_lo) / span).clamp(0.0, 1.0)
                    } else {
                        0.0
                    };
                    rgba[i * 4 + c] = (t * 255.0).round() as u8;
                }
            }
            _ => {
                // Multi-channel (>4): visualize first channel with colormap
                let v = hwc[i * ch];
                let t = if v.is_finite() {
                    ((v - norm_lo) / span).clamp(0.0, 1.0)
                } else {
                    0.0
                };
                let [r, g, b] = apply_colormap(req.colormap, t);
                rgba[i * 4] = r;
                rgba[i * 4 + 1] = g;
                rgba[i * 4 + 2] = b;
                rgba[i * 4 + 3] = 255;
            }
        }
    }

    let extra = if include_raw { hwc.len() * 4 } else { 0 };
    let mut buf = Vec::with_capacity(28 + rgba.len() + extra);
    buf.write_u32::<LittleEndian>(w as u32)?;
    buf.write_u32::<LittleEndian>(h as u32)?;
    buf.write_u32::<LittleEndian>(ch as u32)?;
    buf.write_f64::<LittleEndian>(raw_min)?;
    buf.write_f64::<LittleEndian>(raw_max)?;
    buf.extend_from_slice(&rgba);
    if include_raw {
        for &v in &hwc {
            buf.write_f32::<LittleEndian>(v as f32)?;
        }
    }

    Ok(buf)
}

fn resolve_dimensions(
    natural_shape: &[usize],
    total: usize,
    req: &ImageRenderRequest,
) -> (usize, usize, usize) {
    if let (Some(w), Some(h)) = (req.width, req.height) {
        let ch = req.channels.unwrap_or(1).max(1);
        return (h.max(1), w.max(1), ch);
    }
    if natural_shape.len() == 2 {
        return (natural_shape[0], natural_shape[1], 1);
    }
    if natural_shape.len() == 3 {
        if req.layout == ChannelLayout::Chw {
            return (natural_shape[1], natural_shape[2], natural_shape[0]);
        } else {
            return (natural_shape[0], natural_shape[1], natural_shape[2]);
        }
    }
    let ch = req.channels.unwrap_or_else(|| {
        infer_hwc_from_flat(total).map(|(_, _, c)| c).unwrap_or(1)
    });
    let pixels = (total / ch.max(1)).max(1);
    let side = (pixels as f64).sqrt().floor().max(1.0) as usize;
    let w = req.width.unwrap_or(side);
    let h = req.height.unwrap_or(((pixels + w - 1) / w).max(1));
    (h, w, ch.max(1))
}

fn compute_norm_bounds(values: &[f64], mode: NormalizeMode) -> (f64, f64, f64, f64) {
    let mut raw_min = f64::INFINITY;
    let mut raw_max = f64::NEG_INFINITY;
    for &v in values {
        if v.is_finite() {
            if v < raw_min {
                raw_min = v;
            }
            if v > raw_max {
                raw_max = v;
            }
        }
    }
    if !raw_min.is_finite() {
        raw_min = 0.0;
        raw_max = 1.0;
    }

    match mode {
        NormalizeMode::Raw255 => (raw_min, raw_max, 0.0, 255.0),
        NormalizeMode::Float01 => (raw_min, raw_max, 0.0, 1.0),
        NormalizeMode::AutoMinMax => (raw_min, raw_max, raw_min, raw_max),
        NormalizeMode::Percentile => {
            let mut finite: Vec<f64> = values.iter().copied().filter(|v| v.is_finite()).collect();
            if finite.is_empty() {
                return (0.0, 1.0, 0.0, 1.0);
            }
            finite.sort_by(|a, b| a.total_cmp(b));
            let p01 = finite[(finite.len() as f64 * 0.01) as usize];
            let p99 = finite[((finite.len() as f64 * 0.99) as usize).min(finite.len() - 1)];
            (raw_min, raw_max, p01, p99)
        }
    }
}

fn lerp_lut(stops: &[[u8; 3]], t: f64) -> [u8; 3] {
    let t = t.clamp(0.0, 1.0);
    let max_idx = stops.len() - 1;
    let scaled = t * max_idx as f64;
    let i0 = (scaled.floor() as usize).min(max_idx);
    let i1 = (i0 + 1).min(max_idx);
    let frac = scaled - i0 as f64;
    let c0 = stops[i0];
    let c1 = stops[i1];
    [
        (c0[0] as f64 + (c1[0] as f64 - c0[0] as f64) * frac).round() as u8,
        (c0[1] as f64 + (c1[1] as f64 - c0[1] as f64) * frac).round() as u8,
        (c0[2] as f64 + (c1[2] as f64 - c0[2] as f64) * frac).round() as u8,
    ]
}

fn apply_colormap(cmap: Colormap, t: f64) -> [u8; 3] {
    match cmap {
        Colormap::Gray => {
            let g = (t.clamp(0.0, 1.0) * 255.0).round() as u8;
            [g, g, g]
        }
        Colormap::Viridis => lerp_lut(
            &[
                [68, 1, 84],
                [72, 40, 120],
                [62, 74, 137],
                [49, 104, 142],
                [38, 130, 142],
                [31, 158, 137],
                [53, 183, 121],
                [109, 205, 89],
                [180, 222, 44],
                [253, 231, 37],
            ],
            t,
        ),
        Colormap::Magma => lerp_lut(
            &[
                [0, 0, 4],
                [28, 16, 68],
                [79, 18, 123],
                [129, 37, 129],
                [181, 54, 122],
                [229, 80, 100],
                [251, 135, 97],
                [254, 194, 135],
                [252, 253, 191],
            ],
            t,
        ),
        Colormap::Plasma => lerp_lut(
            &[
                [13, 8, 135],
                [75, 3, 161],
                [125, 3, 168],
                [168, 34, 150],
                [203, 70, 121],
                [229, 107, 93],
                [248, 148, 65],
                [253, 195, 40],
                [240, 249, 33],
            ],
            t,
        ),
        Colormap::Turbo => lerp_lut(
            &[
                [48, 18, 59],
                [67, 79, 191],
                [42, 145, 238],
                [27, 202, 194],
                [90, 239, 126],
                [180, 245, 66],
                [245, 202, 49],
                [249, 122, 34],
                [210, 49, 19],
                [122, 4, 3],
            ],
            t,
        ),
        Colormap::Jet => lerp_lut(
            &[
                [0, 0, 131],
                [0, 60, 170],
                [5, 255, 255],
                [255, 255, 0],
                [250, 0, 0],
                [128, 0, 0],
            ],
            t,
        ),
    }
}
