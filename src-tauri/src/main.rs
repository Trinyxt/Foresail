// Without this, Windows opens a black console window next to the app.
#![windows_subsystem = "windows"]

fn main() {
    if let Some(code) = foresail_lib::answer_ssh() {
        std::process::exit(code);
    }
    if let Some(code) = foresail_lib::serve_tools() {
        std::process::exit(code);
    }
    if let Some(code) = foresail_lib::shorten_tools() {
        std::process::exit(code);
    }
    foresail_lib::run()
}
