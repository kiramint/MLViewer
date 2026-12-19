use tauri::ipc::Response;
use tauri::State;

use crate::analytics::{
    compute_histogram, compute_line_chart, compute_topk, HistogramRequest, HistogramResponse,
    LineChartRequest, LineChartResponse, TopKRequest, TopKResponse,
};
use crate::engine::types::{
    ImageMetaResponse, ImageRenderRequest, OpenDatasetResponse, TableSliceResponse,
    TensorSliceRequest, TensorSliceResponse,
};
use crate::engine::SessionManager;
use crate::imaging::{inspect_image_meta, render_image_frame};

#[tauri::command]
pub fn open_dataset(
    state: State<'_, SessionManager>,
    path: String,
) -> Result<OpenDatasetResponse, String> {
    state.open_path(&path).map_err(|e| format!("{:#}", e))
}

#[tauri::command]
pub fn close_dataset(state: State<'_, SessionManager>, handle: String) -> Result<(), String> {
    state.close(&handle);
    Ok(())
}

#[tauri::command]
pub fn get_table_slice(
    state: State<'_, SessionManager>,
    handle: String,
    node_path: String,
    offset: usize,
    limit: usize,
) -> Result<TableSliceResponse, String> {
    let backend = state.get(&handle).map_err(|e| format!("{:#}", e))?;
    backend
        .read_table_slice(&node_path, offset, limit)
        .map_err(|e| format!("{:#}", e))
}

#[tauri::command]
pub fn get_tensor_slice(
    state: State<'_, SessionManager>,
    req: TensorSliceRequest,
) -> Result<TensorSliceResponse, String> {
    let backend = state.get(&req.handle).map_err(|e| format!("{:#}", e))?;
    backend
        .read_tensor_slice(&req)
        .map_err(|e| format!("{:#}", e))
}

#[tauri::command]
pub fn get_image_meta(
    state: State<'_, SessionManager>,
    handle: String,
    node_path: String,
) -> Result<ImageMetaResponse, String> {
    let backend = state.get(&handle).map_err(|e| format!("{:#}", e))?;
    inspect_image_meta(backend.as_ref(), &node_path).map_err(|e| format!("{:#}", e))
}

#[tauri::command]
pub fn count_images(
    state: State<'_, SessionManager>,
    handle: String,
    node_path: String,
    mode: crate::engine::types::ImageSliceMode,
    column: Option<String>,
) -> Result<usize, String> {
    let backend = state.get(&handle).map_err(|e| format!("{:#}", e))?;
    backend
        .count_images(&node_path, mode, column.as_deref())
        .map_err(|e| format!("{:#}", e))
}

#[tauri::command]
pub fn render_image(
    state: State<'_, SessionManager>,
    req: ImageRenderRequest,
    include_raw: bool,
) -> Result<Response, String> {
    let backend = state.get(&req.handle).map_err(|e| format!("{:#}", e))?;
    let bytes = render_image_frame(backend.as_ref(), &req, include_raw)
        .map_err(|e| format!("{:#}", e))?;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub fn get_line_chart(
    state: State<'_, SessionManager>,
    req: LineChartRequest,
) -> Result<LineChartResponse, String> {
    let backend = state.get(&req.handle).map_err(|e| format!("{:#}", e))?;
    compute_line_chart(backend.as_ref(), &req).map_err(|e| format!("{:#}", e))
}

#[tauri::command]
pub fn get_histogram(
    state: State<'_, SessionManager>,
    req: HistogramRequest,
) -> Result<HistogramResponse, String> {
    let backend = state.get(&req.handle).map_err(|e| format!("{:#}", e))?;
    compute_histogram(backend.as_ref(), &req).map_err(|e| format!("{:#}", e))
}

#[tauri::command]
pub fn get_topk(
    state: State<'_, SessionManager>,
    req: TopKRequest,
) -> Result<TopKResponse, String> {
    let backend = state.get(&req.handle).map_err(|e| format!("{:#}", e))?;
    compute_topk(backend.as_ref(), &req).map_err(|e| format!("{:#}", e))
}
