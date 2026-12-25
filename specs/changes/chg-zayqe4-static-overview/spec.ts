import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-zayqe4",
  title: "Static overview, shared renders and fluent interaction",
  kind: "architecture",
  areas: ["host", "service", "shared", "cli", "tooling"],
  targets: [
    "specs/domains/canvas-rendering.md",
    "specs/domains/construct-canvas.md",
    "specs/domains/reviews.md",
    "specs/domains/avalonia-wasm.md",
    "specs/ui/host-experience.md",
  ],
  created: "2026-12-25T13:57:06.874Z",
  approved: {
    digest: "sha256:7b9b4d609f5f4e4a1470f5317f6489271cf10820313a974e890ace93a8667ae8",
    blob: "834965d2849a81ae0b067921a689c7ff07d4d299",
    at: "2026-12-25T14:04:03.934Z",
    by: "owner (chat go-ahead on 2026-12-25 for the proposed direction; digest stamped by planner)",
  },
});
