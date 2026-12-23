# External adopter fixture

[consumer.node.case.ts](../consumer.node.case.ts) copies this project outside
the workspace, installs the packed tarballs over loopback HTTP, typechecks it,
builds its production bundle and runs the checker bin. `package.json` and the
lockfile are generated there, because tarball URLs and digests vary per run.
