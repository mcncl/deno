// Copyright 2018-2026 the Deno authors. MIT license.

import assert from "node:assert/strict";
import { plan } from "./pipeline.ts";
import { readEnv } from "./run.ts";

Deno.test("the hosted image only replaces Linux AMD64 build setup", () => {
  const normal = plan({ full: true, bench: true });
  const hosted = plan({ full: true, bench: true, linuxImage: true });
  assert.deepEqual(
    hosted.steps.map((s) => s.key),
    normal.steps.map((s) => s.key),
  );
  assert(normal.steps.every((s) => !s.image));
  assert.deepEqual(
    hosted.steps.filter((s) => s.image).map((s) => s.key).sort(),
    [
      "build-debug-linux-x86_64",
      "build-libs-debug-linux-x86_64",
      "build-release-linux-x86_64",
      "lint-linux-x86_64",
      "quickjs-debug-linux-x86_64",
      "quickjs-release-linux-x86_64",
    ],
  );
  for (const step of hosted.steps) {
    const original = normal.scripts.get(step.key)!;
    const commands = hosted.scripts.get(step.key)!;
    assert.equal(step.command.includes("--linux-image"), Boolean(step.image));
    for (const [i, cmd] of commands.entries()) {
      if (
        step.image && cmd.name === "Set up incremental LTO and sysroot build"
      ) {
        assert(!cmd.run.includes("apt-get"));
        assert(!cmd.run.includes("wget"));
        assert(cmd.run.includes("tools/memfd_create_shim.c"));
        assert(cmd.run.includes("tools/glibc_math_shim.c"));
        assert(
          cmd.run.endsWith(
            original[i].run.slice(
              original[i].run.indexOf("sudo mount --rbind /dev"),
            ),
          ),
        );
      } else assert.deepEqual(cmd, original[i]);
    }
  }
});

Deno.test("PR shards use binaries from the matching build", () => {
  for (const full of [false, true]) {
    const { scripts, steps } = plan({ full });
    assert.equal(scripts.size, steps.length);
    for (const os of ["linux", "macos", "windows"]) {
      for (const arch of ["x86_64", "aarch64"]) {
        for (const profile of ["debug", "release"]) {
          const id = `${profile}-${os}-${arch}`;
          const build = `build-${id}`;
          const expected = full || profile === "debug" ||
            id === "release-linux-x86_64";
          assert.equal(scripts.has(build), expected, id);
          if (!expected) continue;
          const shards = steps.filter((step) =>
            step.key.startsWith(`test-${id}-`)
          );
          assert.equal(shards.length, 9);
          for (
            const [crate, total] of Object.entries({
              integration: 2,
              specs: 2,
              node_compat: 3,
              unit: 1,
              unit_node: 1,
            })
          ) {
            for (let i = 0; i < total; i++) {
              const key = `test-${id}-${crate}-${i}`;
              assert.equal(
                shards.find((s) => s.key === key)?.depends_on,
                build,
              );
              const script = scripts.get(key)!;
              assert(script.some((s) => s.run.includes(`--step ${build}`)));
              const test = script.at(-2)!;
              assert.equal(test.env?.CI_SHARD_INDEX, String(i));
              assert.equal(test.env?.CI_SHARD_TOTAL, String(total));
              assert(test.run.includes(`--test ${crate}`));
              assert.equal(
                test.run.includes("--release"),
                profile === "release",
              );
              assert.equal(script.at(-1)?.name, "Ensure no git changes");
            }
          }
        }
      }
    }
  }
});

Deno.test("Linux packaging keeps V8 checks and builds QuickJS independently", () => {
  const { steps, scripts } = plan({ core: false });
  const v8 = scripts.get("build-release-linux-x86_64")!.map((s) => s.run).join(
    "\n",
  );
  assert(v8.includes("strip --strip-debug --remove-section=.eh_frame"));
  assert(v8.includes("./deno types"));
  assert(!v8.includes("quickjs"));
  assert(!v8.includes("startup_order"));
  const quick = "quickjs-release-linux-x86_64";
  assert.equal(steps.find((s) => s.key === quick)?.depends_on, undefined);
  assert(
    scripts.get(quick)!.at(-1)!.run.includes(
      "-p denort -p denort_desktop --no-default-features --features quickjs",
    ),
  );
  assert(!scripts.has("deno-core-test"));
  assert(scripts.has("deno-core-miri"));
  assert(!scripts.has("bench"));
});

Deno.test("docs run only lint and full builds verify startup order", () => {
  const options = { full: true, bench: true };
  assert.deepEqual(
    [...plan({ ...options, docs: true }).scripts.keys()].sort(),
    ["lint-linux-x86_64", "lint-macos-aarch64", "lint-windows-x86_64"],
  );
  const { scripts } = plan(options);
  assert(scripts.has("bench"));
  assert(scripts.has("deno-core-test"));
  for (const platform of ["linux-x86_64", "linux-aarch64", "macos-aarch64"]) {
    assert(
      scripts.get(`build-release-${platform}`)!.some((s) =>
        s.name === "Verify startup order"
      ),
    );
  }
  for (const script of scripts.values()) {
    for (const step of script) {
      assert(!step.run.includes("${{"));
      assert(!step.run.includes("aws s3"));
    }
  }
});

Deno.test("later Rust flags override multiline sysroot flags", () => {
  assert.deepEqual(
    readEnv(
      "CC=clang-22\nRUSTFLAGS<<A\n-C x=y\nA\nRUSTFLAGS<<B\n-C x=y\n -C force-frame-pointers=yes\nB\n",
    ),
    { CC: "clang-22", RUSTFLAGS: "-C x=y\n -C force-frame-pointers=yes" },
  );
  assert.throws(() => readEnv("RUSTFLAGS<<A\n-C x=y"));
});
