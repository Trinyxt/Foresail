// Without this, Windows opens a black console window next to the app.
#![windows_subsystem = "windows"]

fn main() {
    foresail_lib::run()
}
