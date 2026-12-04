// Release builds are GUI apps; keep the console for debug diagnostics.
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

fn main() {
    something_to_tell_desktop_lib::run()
}
