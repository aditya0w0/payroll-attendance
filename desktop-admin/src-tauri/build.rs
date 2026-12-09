fn main() {
    #[cfg(target_os = "macos")]
    {
        println!("cargo:rerun-if-changed=src/macos_location.m");
        cc::Build::new()
            .file("src/macos_location.m")
            .flag("-fobjc-arc")
            .compile("airapay_macos_location");
        println!("cargo:rustc-link-lib=framework=CoreLocation");
        println!("cargo:rustc-link-lib=framework=Foundation");
    }

    tauri_build::build();
}
