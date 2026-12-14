fn main() {
    let catalog = "../target/ms-plugins/catalog.json";
    println!("cargo:rerun-if-changed={catalog}");
    println!("cargo:rerun-if-changed=../src/plugins.json");
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    let center = "../target/ms-plugins/dualsense.msplugin";
    println!("cargo:rerun-if-changed={center}");
    // A bare cargo check can precede the frontend build. Distribution builds must include it.
    let bytes = std::fs::read(center).unwrap_or_else(|error| {
        if std::env::var("PROFILE").as_deref() == Ok("release") { panic!("Build plugins first: {error}"); }
        vec![]
    });
    std::fs::write(out.join("dualsense.msplugin"), bytes).unwrap();
    let data = std::fs::read_to_string(catalog).unwrap_or_else(|_| "{}".to_string());
    std::fs::write(out.join("plugin-catalog.json"), data).unwrap();
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        println!("cargo:rustc-link-arg=/DELAYLOAD:SDL3.dll");
    }
    tauri_build::build();
}
