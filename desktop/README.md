# Storybook Review desktop shell (macOS, Tauri 2)

Built and signed only on the Mac (`machines/macbook-air` `access.sshAlias`),
never on OVH; installed manually.

```bash
cd desktop/src-tauri
cargo test                       # menu, deep-link, and navigation policy tests
APPLE_SIGNING_IDENTITY="Apple Development: …" cargo tauri build --bundles app
```

The bundle is `src-tauri/target/release/bundle/macos/Storybook Review.app`;
copy it to `/Applications` by hand. It registers `storybook-review://`
deep links (printed by `storybook-review open`).
