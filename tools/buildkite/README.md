# Buildkite PR checks

Use `deno run -A tools/buildkite/upload.ts` as the initial Buildkite command on
Linux. Run it from the repository root. Add `--print` to inspect the JSON
without uploading it. The generator reads `.github/workflows/ci.ts` and selects
PR commands only. Buildkite requires all jobs to pass. Each test job downloads
binaries from its own platform and profile.

Use disposable, isolated agents without secrets or access to trusted caches.
Only enable fork builds after review. The PR controls the pipeline and runs
privileged commands inside the VM. Use a fresh checkout with symlinks enabled
and automatic submodule checkout disabled.

Enable **Build the test merge commit** in the GitHub pipeline settings. Use
agents that validate the PR head on all queues. Fetch at least two levels of
history. The pipeline compares the merge result with its first parent. Jobs
reject a different revision. Enable draft-to-ready builds and forward GitHub
labels for `ci-draft`, `ci-full` and `ci-bench`. Leave automatic cancellation
off to preserve concurrent `ci-test-flaky` runs. This also keeps superseded
builds unless an external cancellation policy excludes that label.

Provide native queues named `linux-x86_64`, `linux-aarch64`, `macos-x86_64`,
`macos-aarch64`, `windows-x86_64` and `windows-aarch64`. Use
`linux-x86_64-large` for the two parallel Linux x86 release builds. The V8 build
supplies the test binaries. The QuickJS job builds and packages both runtimes
separately.

Match the runner images in `ci.ts`. Install Deno 2, Node 22, Python 3.11 and the
repository's Rust toolchain with rust-src. Use rustup 1.28.2 or a version with
the 1.29.0 regression fixed. Put Bash and `buildkite-agent` on PATH. On Windows,
provide Git Bash, PowerShell 7, MSVC and one Python installation. On Linux, use
Ubuntu 24.04 with passwordless sudo, Docker, mount and chroot support, and a
checkout under `/home` without spaces. Provide `vsock_loopback` on Linux ARM.
Install cargo-binstall and nightly-2025-11-12 on Linux x86.

Run `deno test -R --config tools/buildkite/deno.json tools/buildkite` to check
the matrix and packaging split.
