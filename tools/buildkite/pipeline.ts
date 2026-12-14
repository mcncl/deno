// Copyright 2018-2026 the Deno authors. MIT license.

import { parse } from "@std/yaml";
import { generate } from "../../.github/workflows/ci.ts";

type Command = {
  name: string;
  run: string;
  shell?: string;
  env?: Record<string, string | number>;
  "working-directory"?: string;
};

type Shard = Record<
  "test_package" | "test_crate" | "shard_index" | "shard_total",
  string
>;

type Job<T = Shard> = {
  steps: Command[];
  strategy: { matrix: { include: T[] } };
  env?: Command["env"];
  "timeout-minutes": number;
};

const { jobs } = parse(generate()) as {
  jobs: Record<string, Job> & { lint: Job<{ os: string; arch: string }> };
};
const linux = "linux-x86_64";
const sysroot = "Set up incremental LTO and sysroot build";
const std = "Clone submodule ./tests/util/std";
const quick = "Check QuickJS backend (deno + denort)";

function command(job: Job<unknown>, name: string): Command {
  const step = job.steps.find((s) => s.name === name);
  if (!step?.run) throw new Error(`Missing CI command: ${name}`);
  return step;
}

// Keep the checkout-specific shims, mounts and linker flags from ci.ts.
function useInstalledSysroot(step: Command): Command {
  const start = step.run.indexOf("clang-22 -c -o /tmp/memfd_create_shim.o");
  const download = step.run.indexOf('echo "Decompressing sysroot..."');
  const mounts = step.run.indexOf("sudo mount --rbind /dev /sysroot/dev");
  if (
    start < 0 || download <= start || mounts <= download ||
    !step.run.includes("sysroot-20250207/")
  ) {
    throw new Error("Update the Linux build image for the new sysroot setup");
  }
  return {
    ...step,
    run: step.run.slice(start, download) + `case "$PWD" in
  /home/*) ;;
  *) mkdir -p "/sysroot$PWD"; mount --bind "$PWD" "/sysroot$PWD" ;;
esac
` + step.run.slice(mounts),
  };
}

// A fresh target directory needs neither backups nor restoration of V8 files.
function splitLinuxPackaging(step: Command) {
  const match = step.run.match(
    /^restore_v8_runtimes\(\) \{[\s\S]*?^(\(cd \.\.\/\.\. && cargo build .*quickjs\)[\s\S]*?)^restore_v8_runtimes\ntrap - EXIT$/m,
  );
  if (!match) throw new Error("Review the Linux QuickJS packaging split");
  return {
    v8: { ...step, run: step.run.replace(match[0], "") },
    quickjs: {
      name: "Package QuickJS",
      run: `mkdir -p target/release\ncd target/release\n${match[1]}`,
    },
  };
}

export function plan(
  {
    full = false,
    bench = false,
    core = true,
    docs = false,
    linuxImage = false,
  } = {},
) {
  const steps: {
    key: string;
    image?: string;
    depends_on?: string;
    agents: { queue: string };
    command: string;
    label: string;
    env?: Command["env"];
    artifact_paths?: string[];
    timeout_in_minutes: number;
  }[] = [];
  const scripts = new Map<string, Command[]>();
  function add(
    key: string,
    platform: string,
    job: Job<unknown>,
    commands: (string | Command)[],
    depends?: string,
    artifacts?: string[],
  ) {
    const script = commands.map((c) =>
      typeof c === "string" ? command(job, c) : c
    );
    if (platform === "macos-aarch64") {
      script.splice(1, 0, command(job, "Install macOS aarch64 lld"));
    }
    const image = linuxImage && platform === linux &&
      /^(build-|quickjs-|lint-)/.test(key);
    if (image) {
      const index = script.findIndex((step) => step.name === sysroot);
      if (index >= 0) script[index] = useInstalledSysroot(script[index]);
    }
    scripts.set(key, script);
    const heavy = platform === linux &&
      (key.startsWith("build-release-") || key.startsWith("quickjs-release-"));
    steps.push({
      key,
      label: key,
      image: image
        ? "${BUILDKITE_HOSTED_REGISTRY_URL?}/deno-build:1.95.0-llvm22-v1"
        : undefined,
      agents: { queue: heavy ? `${linux}-large` : platform },
      command: `deno run -A tools/buildkite/run.ts ${key}${
        full ? " --full" : ""
      }${image ? " --linux-image" : ""}`,
      env: job.env,
      depends_on: depends,
      artifact_paths: artifacts,
      timeout_in_minutes: job["timeout-minutes"],
    });
  }

  for (const { os, arch } of jobs.lint.strategy.matrix.include) {
    const platform = `${os}-${arch}`;
    add(`lint-${platform}`, platform, jobs.lint, [
      std,
      ...(os === "linux" ? ["test_format.js", "jsdoc_checker.js"] : []),
      "lint.js",
    ]);
  }
  if (!docs) {
    for (const [key, job] of Object.entries(jobs)) {
      const match = /^build-(debug|release)-(.*)$/.exec(key);
      if (!match) continue;
      const [, profile, platform] = match;
      const release = profile === "release";
      if (release && platform !== linux && !full) continue;
      const id = `${profile}-${platform}`;
      const windows = platform.startsWith("windows-");
      const useSysroot = job.steps.some((s) => s.name === sysroot);
      const setup = [std, ...(useSysroot ? [sysroot] : [])];
      const build = [...setup];
      const packaging: Command[] = [];
      const diagnostics: string[] = [];
      if (release) {
        build.push("Configure canary build");
        if (useSysroot) build.push("Configure frame-pointer panic traces");
        build.push("Build release");
        if (full && job.steps.some((s) => s.name === "Trace startup order")) {
          build.push(
            "Trace startup order",
            "Relink release deno with startup order",
            "Verify startup order",
          );
          diagnostics.push("target/release/startup-order-*.order*");
        }
        if (useSysroot) {
          build.push(
            "Check release snapshot flags",
            "Check eager bootstrap does not static-import node:",
          );
        }
        build.push("Generate symcache");
        if (useSysroot) {
          const { v8, quickjs } = splitLinuxPackaging(
            command(job, "Pre-release (linux)"),
          );
          packaging.push(v8);
          add(`quickjs-${id}`, platform, job, [
            ...setup,
            "Configure canary build",
            "Configure frame-pointer panic traces",
            quickjs,
          ]);
        } else if (windows) {
          build.push("Pre-release (windows)");
        } else {
          build.push("Install rust-codesign", "Pre-release (mac)");
        }
      } else {
        build.push("Build debug");
        if (job.steps.some((s) => s.name === quick)) {
          add(`quickjs-${id}`, platform, job, [...setup, quick]);
        }
      }
      const file = (bin: string) =>
        `target/${profile}/${bin}${windows ? ".exe" : ""}`;
      const binaries = ["deno", "denort", "test_server"];
      add(
        key,
        platform,
        job,
        [
          ...build,
          ...packaging,
          "Check deno binary",
          ...(useSysroot ? ["Check deno binary (in sysroot)"] : []),
        ],
        undefined,
        [...binaries.map(file), ...diagnostics],
      );

      const download = (...bins: string[]) => {
        return {
          name: "Download binaries",
          run: bins.map((bin) =>
            `buildkite-agent artifact download '${
              file(bin)
            }' . --step ${key}\ntest -s '${file(bin)}'${
              windows ? "" : `\nchmod +x '${file(bin)}'`
            }`
          ).join("\n"),
        };
      };
      const tests = jobs[`test-${id}`];
      for (const shard of tests.strategy.matrix.include) {
        const {
          test_crate: crate,
          test_package: pkg,
          shard_index: index,
          shard_total: total,
        } = shard;
        const jsr = crate === "integration" || crate === "specs";
        const test = command(tests, `Test (${profile})`);
        add(
          `test-${id}-${crate}-${index}`,
          platform,
          tests,
          [
            ...setup,
            ...(crate === "node_compat"
              ? ["Clone submodule ./tests/node_compat/runner/suite"]
              : []),
            download(
              ...(jsr
                ? binaries
                : crate === "node_compat"
                ? ["deno"]
                : ["deno", "test_server"]),
            ),
            ...(platform === "linux-aarch64"
              ? ["Load 'vsock_loopback; kernel module"]
              : []),
            ...(jsr ? ["Install jsr CLI"] : []),
            ...(crate === "specs" ? [`Build ffi (${profile})`] : []),
            {
              ...test,
              run: test.run.replace("${{ matrix.test_package }}", pkg).replace(
                "${{ matrix.test_crate }}",
                crate,
              ),
              env: {
                ...test.env,
                CI_SHARD_INDEX: index,
                CI_SHARD_TOTAL: total,
              },
            },
            "Ensure no git changes",
          ],
          key,
          [`target/test_results_${crate}.json`],
        );
      }
      const libs = jobs[`test-libs-${id}`];
      if (libs) {
        add(`test-libs-${id}`, platform, libs, [
          command(job, std),
          download("deno", "test_server"),
          "Test libs",
        ], key);
      }
      const wpt = jobs[`wpt-${id}`];
      if (wpt) {
        add(
          `wpt-${id}`,
          platform,
          wpt,
          [
            std,
            "Clone submodule ./tests/wpt/suite",
            download("deno"),
            "Configure hosts file for WPT",
            "Run web platform tests (release)",
          ],
          key,
          ["wpt.json", "wptreport.json"],
        );
        add(`autobahn-${id}`, platform, wpt, [
          std,
          download("deno"),
          "Autobahn testsuite",
        ], key);
      }
    }
    const libs = `build-libs-debug-${linux}`;
    add(libs, linux, jobs[libs], [
      "Install wasm target",
      "Cargo check (deno_resolver)",
      "Cargo check (deno_npm_installer)",
      "Cargo check (deno_config)",
    ]);
    const miri = jobs["deno-core-miri"];
    add("deno-core-miri", linux, miri, ["Cargo test (miri)"]);
    if (core) {
      add("deno-core-test", linux, jobs["deno-core-test"], [
        sysroot,
        "Install nextest",
        "Cargo nextest (release)",
        "Cargo nextest ops compile test runner (release)",
        "Cargo doc test",
        "Run examples (regression tests)",
      ]);
    }
    if (bench) {
      add("bench", linux, jobs.bench, [
        std,
        "Clone submodule ./tests/bench/testdata/lsp_benchdata",
        sysroot,
        "Install benchmark tools",
        "Build deno",
        "Run benchmarks",
      ]);
    }
  }
  return { steps, scripts };
}
