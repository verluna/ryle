use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HostRuntimeInfo {
    platform: &'static str,
    arch: &'static str,
    transport_mode: &'static str,
    shell_version: &'static str,
}

#[tauri::command]
fn get_host_runtime_info() -> HostRuntimeInfo {
    HostRuntimeInfo {
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        transport_mode: "local-uds-ready",
        shell_version: env!("CARGO_PKG_VERSION"),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_host_runtime_info])
        .run(tauri::generate_context!())
        .expect("error while running Ryle desktop application");
}
