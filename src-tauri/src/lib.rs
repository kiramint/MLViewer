pub mod analytics;
pub mod commands;
pub mod engine;
pub mod formats;
pub mod imaging;

use crate::engine::SessionManager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(SessionManager::new())
        .invoke_handler(tauri::generate_handler![
            commands::open_dataset,
            commands::close_dataset,
            commands::get_table_slice,
            commands::get_tensor_slice,
            commands::get_image_meta,
            commands::count_images,
            commands::render_image,
            commands::get_line_chart,
            commands::get_histogram,
            commands::get_topk,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MLViewer application");
}
