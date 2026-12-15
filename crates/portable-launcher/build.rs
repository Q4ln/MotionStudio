fn main() {
    let icon = "../../src-tauri/icons/icon.ico";
    println!("cargo:rerun-if-changed={icon}");
    if std::env::var_os("CARGO_CFG_WINDOWS").is_some() {
        tauri_winres::WindowsResource::new()
            .set_icon(icon)
            .set("FileDescription", "Motion Studio")
            .set("ProductName", "Motion Studio")
            .compile()
            .expect("launcher icon");
    }
}
