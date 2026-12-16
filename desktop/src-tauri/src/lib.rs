//! Construct desktop shell (plan §9).
//!
//! - One window that loads only the Host origin; navigation anywhere else
//!   opens in the default browser.
//! - A custom menu without the browser-like defaults that would steal keys
//!   from the reviewed app (Close Window ⌘W, Reload ⌘R, history, zoom).
//!   It keeps the app menu (Quit) and the Edit menu (copy/paste).
//! - `construct://open?…` deep links map to Host URL parameters on the
//!   fixed origin; unknown parameters are dropped. Legacy
//!   `storybook-canvas://` links use the same mapping.
//! - No IPC capabilities for the remote origin; no notifications.

use tauri::menu::{Menu, MenuItemKind, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindowBuilder};
use url::Url;

pub const HOST_ORIGIN: &str = "https://construct.columbus.stormbird.xyz";
pub const DEEP_LINK_SCHEME: &str = "construct";
pub const LEGACY_DEEP_LINK_SCHEME: &str = "storybook-canvas";
/// Host view parameters a deep link may carry (see the Host's `viewState.ts`).
pub const ALLOWED_PARAMS: &[&str] = &["pub", "board", "story", "device", "o", "shell", "kb", "canvas", "frame"];
const MAIN: &str = "main";

fn opaque_id(value: &str, prefixes: &[&str]) -> bool {
    prefixes.iter().any(|prefix| {
        value.strip_prefix(*prefix).is_some_and(|digest|
            digest.len() == 64 && digest.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
    })
}

/// Map `construct://open?pub=…&board=…` to a Host URL on the fixed
/// origin, also accepting the legacy scheme. Returns `None` for any other
/// scheme, host, or action.
pub fn deep_link_to_host(link: &str) -> Option<Url> {
    let parsed = Url::parse(link).ok()?;
    if parsed.scheme() != DEEP_LINK_SCHEME && parsed.scheme() != LEGACY_DEEP_LINK_SCHEME {
        return None;
    }
    // `construct://open?…` parses with host "open"; accept the
    // `construct:open?…` form too.
    let action = parsed.host_str().unwrap_or_else(|| parsed.path().trim_matches('/'));
    if action != "open" {
        return None;
    }
    let mut host = Url::parse(HOST_ORIGIN).ok()?;
    host.set_path("/");
    {
        let mut q = host.query_pairs_mut();
        let canvases: Vec<_> = parsed.query_pairs().filter(|(k, _)| k.as_ref() == "canvas").collect();
        let valid_canvas = canvases.len() == 1 && opaque_id(&canvases[0].1, &["canvas:"]);
        let frames = parsed.query_pairs().filter(|(k, _)| k.as_ref() == "frame").count();
        for (k, v) in parsed.query_pairs() {
            let valid = match k.as_ref() {
                "canvas" => valid_canvas,
                "frame" => valid_canvas && frames == 1 && opaque_id(&v, &["frame:", "comparison:"]),
                _ => true,
            };
            if valid && ALLOWED_PARAMS.contains(&k.as_ref()) && v.len() <= 1024 {
                q.append_pair(&k, &v);
            }
        }
    }
    if host.query() == Some("") {
        host.set_query(None);
    }
    Some(host)
}

/// Navigation policy: stay on the exact Host origin (https, same host, default port).
pub fn is_host_origin(url: &Url) -> bool {
    let host = Url::parse(HOST_ORIGIN).expect("valid origin");
    url.scheme() == host.scheme() && url.host_str() == host.host_str() && url.port_or_known_default() == host.port_or_known_default()
}

/// The menu as data: `(submenu, [(item id, accelerator)])`. The real menu is
/// built from the same predefined items, and a test pins the accelerators.
pub fn menu_spec() -> Vec<(&'static str, Vec<(&'static str, Option<&'static str>)>)> {
    vec![
        (
            "Construct",
            vec![
                ("about", None),
                ("separator", None),
                ("services", None),
                ("separator", None),
                ("hide", Some("CmdOrCtrl+H")),
                ("hide_others", Some("CmdOrCtrl+Alt+H")),
                ("show_all", None),
                ("separator", None),
                ("quit", Some("CmdOrCtrl+Q")),
            ],
        ),
        (
            "Edit",
            vec![
                ("undo", Some("CmdOrCtrl+Z")),
                ("redo", Some("CmdOrCtrl+Shift+Z")),
                ("separator", None),
                ("cut", Some("CmdOrCtrl+X")),
                ("copy", Some("CmdOrCtrl+C")),
                ("paste", Some("CmdOrCtrl+V")),
                ("select_all", Some("CmdOrCtrl+A")),
            ],
        ),
    ]
}

fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let menu = Menu::new(app)?;
    for (title, items) in menu_spec() {
        let mut kinds: Vec<MenuItemKind<R>> = Vec::new();
        for (id, _) in items {
            let item = match id {
                "about" => PredefinedMenuItem::about(app, None, None)?,
                "separator" => PredefinedMenuItem::separator(app)?,
                "services" => PredefinedMenuItem::services(app, None)?,
                "hide" => PredefinedMenuItem::hide(app, None)?,
                "hide_others" => PredefinedMenuItem::hide_others(app, None)?,
                "show_all" => PredefinedMenuItem::show_all(app, None)?,
                "quit" => PredefinedMenuItem::quit(app, None)?,
                "undo" => PredefinedMenuItem::undo(app, None)?,
                "redo" => PredefinedMenuItem::redo(app, None)?,
                "cut" => PredefinedMenuItem::cut(app, None)?,
                "copy" => PredefinedMenuItem::copy(app, None)?,
                "paste" => PredefinedMenuItem::paste(app, None)?,
                "select_all" => PredefinedMenuItem::select_all(app, None)?,
                other => unreachable!("unknown menu item {other}"),
            };
            kinds.push(MenuItemKind::Predefined(item));
        }
        let refs: Vec<&dyn tauri::menu::IsMenuItem<R>> = kinds.iter().map(|k| k as &dyn tauri::menu::IsMenuItem<R>).collect();
        let sub = Submenu::with_items(app, title, true, &refs)?;
        menu.append(&sub)?;
    }
    Ok(menu)
}

fn open_in_main<R: Runtime>(app: &AppHandle<R>, url: Url) {
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.navigate(url);
        let _ = w.set_focus();
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .menu(|app| build_menu(app))
        .setup(|app| {
            let handle = app.handle().clone();
            let start = std::env::args()
                .find_map(|a| deep_link_to_host(&a))
                .unwrap_or_else(|| Url::parse(HOST_ORIGIN).expect("valid origin"));
            let opener = handle.clone();
            WebviewWindowBuilder::new(app, MAIN, WebviewUrl::External(start))
                .title("Construct")
                .inner_size(1600.0, 1000.0)
                .min_inner_size(900.0, 600.0)
                .on_navigation(move |url| {
                    if is_host_origin(url) {
                        return true;
                    }
                    if matches!(url.scheme(), "https" | "http" | "mailto") {
                        use tauri_plugin_opener::OpenerExt;
                        let _ = opener.opener().open_url(url.as_str(), None::<&str>);
                    }
                    false
                })
                .build()?;

            use tauri_plugin_deep_link::DeepLinkExt;
            let dl = handle.clone();
            app.deep_link().on_open_url(move |event| {
                if let Some(url) = event.urls().iter().find_map(|u| deep_link_to_host(u.as_str())) {
                    open_in_main(&dl, url);
                }
            });
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                if let Some(url) = urls.iter().find_map(|u| deep_link_to_host(u.as_str())) {
                    open_in_main(&handle, url);
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Construct");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn menu_has_no_key_stealing_shortcuts() {
        let forbidden = ["CmdOrCtrl+W", "CmdOrCtrl+R", "CmdOrCtrl+Shift+R", "CmdOrCtrl+[", "CmdOrCtrl+]", "CmdOrCtrl+Plus", "CmdOrCtrl+=", "CmdOrCtrl+-", "CmdOrCtrl+0", "CmdOrCtrl+M", "CmdOrCtrl+N", "CmdOrCtrl+T"];
        let spec = menu_spec();
        assert_eq!(spec[0].0, "Construct");
        let ids: Vec<&str> = spec.iter().flat_map(|(_, items)| items.iter().map(|(id, _)| *id)).collect();
        for banned in ["close_window", "reload", "back", "forward", "zoom_in", "zoom_out", "minimize", "fullscreen"] {
            assert!(!ids.contains(&banned), "menu must not contain {banned}");
        }
        for (_, items) in &spec {
            for (id, acc) in items {
                if let Some(acc) = acc {
                    assert!(!forbidden.contains(acc), "{id} binds forbidden {acc}");
                }
            }
        }
        assert!(ids.contains(&"quit") && ids.contains(&"copy") && ids.contains(&"paste"));
    }

    #[test]
    fn canvas_deep_links_accept_only_opaque_ids_on_fixed_host() {
        let canvas = format!("canvas:{}", "a".repeat(64));
        let frame = format!("comparison:{}", "b".repeat(64));
        for scheme in [DEEP_LINK_SCHEME, LEGACY_DEEP_LINK_SCHEME] {
            let link = format!("{scheme}://open?canvas={canvas}&frame={frame}&device=iphone18Pro&origin=https://example.test&path=/tmp/x");
            let mapped = deep_link_to_host(&link).unwrap();
            assert_eq!(mapped.origin().ascii_serialization(), HOST_ORIGIN);
            let params: std::collections::HashMap<_,_> = mapped.query_pairs().into_owned().collect();
            assert_eq!(params.get("canvas"), Some(&canvas));
            assert_eq!(params.get("frame"), Some(&frame));
            assert!(!params.contains_key("origin") && !params.contains_key("path"));
            let invalid = deep_link_to_host(&format!("{scheme}://open?canvas=/tmp/file&frame={frame}")).unwrap();
            assert!(invalid.query().is_none());
        }
    }

    #[test]
    fn deep_links_map_to_the_fixed_host_and_drop_unknown_params() {
        for scheme in ["construct", "storybook-canvas"] {
            let u = deep_link_to_host(&format!("{scheme}://open?pub=storybook-matrix-1-abc&board=matrix%3Asrc%2Fx.tsx&evil=1&story=a--b")).unwrap();
            assert_eq!(u.origin().ascii_serialization(), HOST_ORIGIN);
            assert_eq!(u.as_str(), "https://construct.columbus.stormbird.xyz/?pub=storybook-matrix-1-abc&board=matrix%3Asrc%2Fx.tsx&story=a--b");
            let legacy = deep_link_to_host(&format!("{scheme}://open?pub=storybook-cowboy-1-abc&board=cowboy%3Asrc%2Fx.tsx&evil=1&story=a--b")).unwrap();
            assert_eq!(legacy.as_str(), "https://construct.columbus.stormbird.xyz/?pub=storybook-cowboy-1-abc&board=cowboy%3Asrc%2Fx.tsx&story=a--b");
            assert!(deep_link_to_host(&format!("{scheme}://evil?pub=x")).is_none());
            assert_eq!(deep_link_to_host(&format!("{scheme}://open")).unwrap().as_str(), "https://construct.columbus.stormbird.xyz/");
            assert_eq!(deep_link_to_host(&format!("{scheme}:open?pub=x")).unwrap().as_str(), "https://construct.columbus.stormbird.xyz/?pub=x");
        }
        assert!(deep_link_to_host("https://evil.example/open?pub=x").is_none());
    }

    #[test]
    fn navigation_stays_on_the_host_origin() {
        assert!(is_host_origin(&Url::parse("https://construct.columbus.stormbird.xyz/?pub=x").unwrap()));
        assert!(!is_host_origin(&Url::parse("http://construct.columbus.stormbird.xyz/").unwrap()));
        assert!(!is_host_origin(&Url::parse("https://construct.columbus.stormbird.xyz:8443/").unwrap()));
        assert!(!is_host_origin(&Url::parse("https://storybook-x.columbus.stormbird.xyz/").unwrap()));
        assert!(!is_host_origin(&Url::parse("https://storybook-canvas.columbus.stormbird.xyz/").unwrap()));
        assert!(!is_host_origin(&Url::parse("https://construct.columbus.stormbird.xyz.evil.example/").unwrap()));
    }
}
