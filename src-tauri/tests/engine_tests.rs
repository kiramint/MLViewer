use mlviewer_lib::analytics::{
    compute_histogram, compute_line_chart, compute_topk, HistogramRequest, LineChartRequest,
    TopKRequest,
};
use mlviewer_lib::engine::types::{
    ChannelLayout, Colormap, ImageRenderRequest, ImageSliceMode, MemoryOrder, NormalizeMode,
    TensorSliceRequest,
};
use mlviewer_lib::engine::SessionManager;
use mlviewer_lib::imaging::{inspect_image_meta, render_image_frame};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

fn temp_test_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("mlviewer_test_{}_{}", name, std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn test_csv_table_and_charts() {
    let dir = temp_test_dir("csv");
    let csv_path = dir.join("metrics.csv");
    let mut content = String::from("step,loss,label\n");
    let labels = ["cat", "dog", "bird", "car"];
    for i in 0..500 {
        content.push_str(&format!(
            "{},{:.4},{}\n",
            i,
            2.0 * (-0.01 * i as f64).exp(),
            labels[i % labels.len()]
        ));
    }
    fs::write(&csv_path, content).unwrap();

    let mgr = SessionManager::new();
    let opened = mgr.open_path(csv_path.to_str().unwrap()).unwrap();
    let backend = mgr.get(&opened.handle).unwrap();

    let slice = backend.read_table_slice("/", 10, 20).unwrap();
    assert_eq!(slice.total_rows, 500);
    assert_eq!(slice.rows.len(), 20);

    let line = compute_line_chart(
        backend.as_ref(),
        &LineChartRequest {
            handle: opened.handle.clone(),
            node_path: "/".into(),
            x_column: Some("step".into()),
            y_columns: vec!["loss".into()],
            max_points: 100,
            ema_alpha: 0.2,
        },
    )
    .unwrap();
    assert_eq!(line.series.len(), 1);
    assert_eq!(line.series[0].points.len(), 100);
    assert!(line.series[0].downsampled);

    let hist = compute_histogram(
        backend.as_ref(),
        &HistogramRequest {
            handle: opened.handle.clone(),
            node_path: "/".into(),
            column: Some("loss".into()),
            bins: 20,
            max_samples: 10_000,
        },
    )
    .unwrap();
    assert_eq!(hist.bins.len(), 20);
    assert_eq!(hist.stats.valid_count, 500);

    let topk = compute_topk(
        backend.as_ref(),
        &TopKRequest {
            handle: opened.handle.clone(),
            node_path: "/".into(),
            column: Some("label".into()),
            k: 3,
            order: "top".into(),
            group_others: true,
            max_samples: 10_000,
        },
    )
    .unwrap();
    assert_eq!(topk.unique_count, 4);
    assert_eq!(topk.items.len(), 4); // 3 top + 1 Others

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn test_hdf5_row_and_col_images() {
    let dir = temp_test_dir("hdf5");
    let h5_path = dir.join("imgs.h5");

    // Create HDF5 with row-wise (10, 64) = 10 images of 8x8, and col-wise (64, 12) = 12 images of 8x8
    {
        let file = hdf5_metno::File::create(&h5_path).unwrap();
        let row_data = ndarray::Array2::<f32>::from_shape_fn((10, 64), |(r, c)| (r * 64 + c) as f32);
        file.new_dataset_builder()
            .with_data(&row_data)
            .create("row_imgs")
            .unwrap();

        let col_data = ndarray::Array2::<f32>::from_shape_fn((64, 12), |(r, c)| (r + c * 64) as f32);
        file.new_dataset_builder()
            .with_data(&col_data)
            .create("col_imgs")
            .unwrap();
    }

    let mgr = SessionManager::new();
    let opened = mgr.open_path(h5_path.to_str().unwrap()).unwrap();
    let backend = mgr.get(&opened.handle).unwrap();

    // Row-wise auto-detection
    let row_meta = inspect_image_meta(backend.as_ref(), "/row_imgs").unwrap();
    assert_eq!(row_meta.suggested_mode, ImageSliceMode::RowWise);
    assert_eq!(row_meta.total_images, 10);
    assert_eq!(row_meta.suggested_width, Some(8));
    assert_eq!(row_meta.suggested_height, Some(8));

    // Col-wise auto-detection
    let col_meta = inspect_image_meta(backend.as_ref(), "/col_imgs").unwrap();
    assert_eq!(col_meta.suggested_mode, ImageSliceMode::ColWise);
    assert_eq!(col_meta.total_images, 12);
    assert_eq!(col_meta.suggested_width, Some(8));
    assert_eq!(col_meta.suggested_height, Some(8));

    // Render one col-wise image with raw float inspection
    let frame = render_image_frame(
        backend.as_ref(),
        &ImageRenderRequest {
            handle: opened.handle.clone(),
            node_path: "/col_imgs".into(),
            mode: ImageSliceMode::ColWise,
            index: 5,
            column: None,
            width: Some(8),
            height: Some(8),
            channels: Some(1),
            layout: ChannelLayout::Hwc,
            order: MemoryOrder::C,
            transpose: false,
            normalize: NormalizeMode::AutoMinMax,
            colormap: Colormap::Viridis,
        },
        true,
    )
    .unwrap();
    // Header (28) + RGBA (8*8*4=256) + raw f32 (8*8*4=256)
    assert_eq!(frame.len(), 28 + 256 + 256);

    // Slice tensor directly
    let tslice = backend
        .read_tensor_slice(&TensorSliceRequest {
            handle: opened.handle.clone(),
            node_path: "/row_imgs".into(),
            row_axis: 0,
            col_axis: Some(1),
            fixed_indices: BTreeMap::new(),
            row_offset: 2,
            row_limit: 4,
            col_offset: 0,
            col_limit: 8,
        })
        .unwrap();
    assert_eq!(tslice.values.len(), 4);
    assert_eq!(tslice.values[0].len(), 8);

    let _ = fs::remove_dir_all(&dir);
}
