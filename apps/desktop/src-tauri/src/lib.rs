//! Horizon desktop shell.
//!
//! The whole app is the shared web UI. This shell adds what a browser can't:
//! - keeps running in the system tray when the window is closed, so reminders,
//!   voice and alarms keep firing (background throttling is disabled in
//!   tauri.conf.json so timers stay on time);
//! - native Windows notifications (tauri-plugin-notification);
//! - Ctrl+Alt+K from anywhere opens Quick add;
//! - an always-on-top mini countdown window;
//! - optional start with Windows (hidden in the tray);
//! - a single running instance.

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WindowEvent,
};

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn quick_add(app: &AppHandle) {
    show_main(app);
    let _ = app.emit_to("main", "hz-quick-add", ());
}

fn toggle_mini(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("mini") {
        if w.is_visible().unwrap_or(false) {
            let _ = w.hide();
        } else {
            let _ = w.show();
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut, ShortcutState};
        builder = builder
            // A second launch just brings the running window forward.
            .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
            .plugin(tauri_plugin_autostart::init(
                tauri_plugin_autostart::MacosLauncher::LaunchAgent,
                Some(vec!["--hidden"]),
            ))
            .plugin(
                tauri_plugin_global_shortcut::Builder::new()
                    .with_shortcuts([Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyK)])
                    .expect("valid shortcut")
                    .with_handler(|app, _shortcut, event| {
                        if event.state() == ShortcutState::Pressed {
                            quick_add(app);
                        }
                    })
                    .build(),
            );
    }

    builder
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let open = MenuItem::with_id(app, "show", "Open Horizon", true, None::<&str>)?;
            let quick = MenuItem::with_id(app, "quick", "Quick add  (Ctrl+Alt+K)", true, None::<&str>)?;
            let mini = MenuItem::with_id(app, "mini", "Show or hide mini countdown", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit = MenuItem::with_id(app, "quit", "Quit (reminders stop)", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quick, &mini, &sep, &quit])?;

            let mut tray = TrayIconBuilder::with_id("horizon")
                .tooltip("Horizon")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main(app),
                    "quick" => quick_add(app),
                    "mini" => toggle_mini(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        show_main(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;

            // Started with Windows: stay in the tray.
            if std::env::args().any(|a| a == "--hidden") {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.hide();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing a window hides it; the app keeps running in the tray.
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Horizon");
}
