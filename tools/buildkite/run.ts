// Copyright 2018-2026 the Deno authors. MIT license.

import { plan } from "./pipeline.ts";

// The sysroot and frame-pointer steps pass multiline Rust flags to later steps.
export function readEnv(text: string) {
  const lines = text.split(/\r?\n/);
  const env: Record<string, string> = {};
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]) continue;
    const entry = /^(\w+)(=|<<)(.*)$/.exec(lines[i]);
    if (!entry) throw new Error("Invalid environment entry");
    const [, name, delimiter, value] = entry;
    if (delimiter === "=") {
      env[name] = value;
    } else {
      const end = lines.indexOf(value, i + 1);
      if (end < 0) throw new Error(`Missing delimiter for ${name}`);
      env[name] = lines.slice(i + 1, end).join("\n");
      i = end;
    }
  }
  return env;
}

if (import.meta.main) {
  const head = await new Deno.Command("git", { args: ["rev-parse", "HEAD"] })
    .output();
  if (
    !head.success ||
    new TextDecoder().decode(head.stdout).trim() !==
      Deno.env.get("DENO_CI_REVISION")
  ) {
    throw new Error(
      "Checkout differs from the pipeline revision. Rebuild the PR.",
    );
  }
  const [key, ...flags] = Deno.args;
  const { scripts } = plan({
    full: flags.includes("--full"),
    bench: true,
    linuxImage: flags.includes("--linux-image"),
  });
  const script = scripts.get(key);
  if (!script) throw new Error(`Unknown step: ${key}`);
  const file = await Deno.makeTempFile();
  const env: Record<string, string> = {
    GITHUB_ENV: file,
    GITHUB_WORKSPACE: Deno.cwd(),
    GITHUB_REF: "refs/pull/buildkite/merge",
  };
  if (Deno.build.os === "darwin") {
    env.PATH = `${Deno.cwd()}/third_party/prebuilt/mac:${Deno.env.get("PATH")}`;
  }
  try {
    for (const step of script) {
      const local: Record<string, string> = {};
      for (const [name, value] of Object.entries(step.env ?? {})) {
        if (String(value).includes("${{ secrets.")) continue;
        local[name] = String(value).replace(
          "${{ github.workspace }}",
          Deno.cwd(),
        );
      }
      if (
        step.run.includes("${{") ||
        Object.values(local).some((v) => v.includes("${{"))
      ) {
        throw new Error(`Unresolved expression: ${step.name}`);
      }
      await Deno.stdout.write(new TextEncoder().encode(`--- ${step.name}\n`));
      const pwsh = step.shell === "pwsh";
      const result = await new Deno.Command(pwsh ? "pwsh" : "bash", {
        args: pwsh
          ? [
            "-NoProfile",
            "-Command",
            `$ErrorActionPreference='Stop'\n${step.run}\nexit $LASTEXITCODE`,
          ]
          : ["-eo", "pipefail", "-c", step.run],
        cwd: step["working-directory"],
        env: { ...env, ...local },
        stdout: "inherit",
        stderr: "inherit",
      }).output();
      if (!result.success) {
        throw new Error(`${step.name} failed (${result.code})`);
      }
      Object.assign(env, readEnv(await Deno.readTextFile(file)));
    }
  } finally {
    await Deno.remove(file);
  }
}
