# Storybook Canvas desktop shell (macOS, Tauri 2)

Built and signed only on the Mac (`machines/macbook-air` `access.sshAlias`),
never on OVH; installed manually.

```bash
cd desktop/src-tauri
cargo test                       # menu, deep-link, and navigation policy tests
APPLE_SIGNING_IDENTITY="Apple Development: …" cargo tauri build --bundles app
```

The bundle is `src-tauri/target/release/bundle/macos/Storybook Canvas.app`;
copy it to `/Applications` by hand. It registers `storybook-canvas://`
deep links (printed by `storybook-canvas open`).
