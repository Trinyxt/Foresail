mod agents;
mod extras;
mod files;
mod git;
mod import;
mod import_agy;
mod import_codex;
mod providers;
mod saved;
mod terminal;
mod updates;

use tauri::{Manager, RunEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(agents::Agents::default())
        .manage(terminal::Terminals::default())
        .invoke_handler(tauri::generate_handler![
            saved::load_state,
            saved::save_state,
            agents::find_commands,
            agents::agent_start,
            agents::agent_write,
            agents::agent_finish,
            agents::agent_stop,
            extras::claude_extras,
            files::save_upload,
            files::read_upload,
            files::remove_uploads,
            files::prune_uploads,
            git::git_repo,
            git::git_changes,
            git::git_worktree,
            import::folder_exists,
            import::import_sessions,
            import::import_session,
            import::import_export_list,
            import::import_export_read,
            git::chat_folder,
            git::chat_folder_tidy,
            git::git_commit,
            providers::provider_models,
            providers::provider_save,
            providers::provider_remove,
            terminal::shell_command,
            terminal::terminal_open,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_end,
            updates::newest_version,
        ])
        .build(tauri::generate_context!())
        .expect("error while building the app")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                app.state::<agents::Agents>().stop_all();
                app.state::<terminal::Terminals>().end_all();
            }
        });
}
