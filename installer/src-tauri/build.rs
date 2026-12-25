use flate2::{Compression, write::DeflateEncoder};
use std::{env, fs, io::Write, path::Path};

fn main() {
    let payload = "payload/foresail.exe";
    println!("cargo:rerun-if-changed={payload}");
    println!("cargo:rerun-if-changed=../../src-tauri/tauri.conf.json");
    let app = fs::read(payload).expect("The app isn't here to pack yet. Run `npm run installer` from the main folder.");
    let out = Path::new(&env::var("OUT_DIR").unwrap()).join("app.deflate");
    let mut packed = DeflateEncoder::new(Vec::new(), Compression::best());
    packed.write_all(&app).unwrap();
    fs::write(out, packed.finish().unwrap()).unwrap();
    println!("cargo:rustc-env=APP_SIZE={}", app.len());
    let conf: serde_json::Value = serde_json::from_slice(&fs::read("../../src-tauri/tauri.conf.json").unwrap()).unwrap();
    println!("cargo:rustc-env=APP_VERSION={}", conf["version"].as_str().unwrap());
    tauri_build::build()
}
