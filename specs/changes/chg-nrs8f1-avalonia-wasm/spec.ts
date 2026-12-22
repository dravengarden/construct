import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-nrs8f1",
  title: "Construct: Avalonia WebAssembly support and C# authoring guideline",
  kind: "architecture",
  areas: ["shared", "cli", "service", "host", "tooling", "packaging"],
  targets: [
    "specs/domains/avalonia-wasm.md",
    "specs/domains/construct-canvas.md",
    "specs/domains/reviews.md",
    "specs/ui/host-experience.md",
    "specs/architecture/review-system.md",
  ],
  created: "2026-12-22T13:43:58.047Z",
  refs: ["chg-r4vyjb"],
  approved: {
    digest: "sha256:2f628903f4b0784a626a0f4d6c220523286e1359c9e93907369ecb9edb679e0b",
    blob: "3a4c4e7ea6f95729f8fafa2037408632ce03f1b8",
    at: "2026-12-22T14:34:40.218Z",
    by: "owner (chat approval on 2026-12-22)",
  },
});
