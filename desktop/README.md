# Construct desktop shell (macOS, Tauri 2)

Built and signed only on the Mac (`machines/macbook-air` `access.sshAlias`),
never on OVH; installed manually.

```bash
cd desktop/src-tauri
cargo test                       # menu, deep-link, and navigation policy tests
APPLE_SIGNING_IDENTITY="Apple Development: …" cargo tauri build --bundles app
```

The bundle is `src-tauri/target/release/bundle/macos/Construct.app`;
copy it to `/Applications` by hand. It loads the fixed Host origin
`https://construct.columbus.stormbird.xyz` and registers `construct://`
deep links (printed by `construct open`) plus the legacy
`storybook-canvas://` scheme.
