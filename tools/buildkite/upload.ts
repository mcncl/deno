// Copyright 2018-2026 the Deno authors. MIT license.

import { plan } from "./pipeline.ts";

const labels =
  Deno.env.get("BUILDKITE_PULL_REQUEST_LABELS")?.toLowerCase().split(",") ?? [];
const draft = Deno.env.get("BUILDKITE_PULL_REQUEST_DRAFT") === "true";
const pr = Deno.env.get("BUILDKITE_PULL_REQUEST");

async function git(...args: string[]) {
  const result = await new Deno.Command("git", { args, stderr: "inherit" })
    .output();
  if (!result.success) throw new Error(`git ${args.join(" ")} failed`);
  return new TextDecoder().decode(result.stdout).trim();
}

async function changes() {
  if (!pr || pr === "false") return {};
  if (
    Deno.env.get("BUILDKITE_PULL_REQUEST_USING_MERGE_REFSPEC") !== "true" ||
    await git("rev-parse", "HEAD^2") !==
      Deno.env.get("BUILDKITE_PULL_REQUEST_HEAD_COMMIT")
  ) {
    throw new Error(
      "Enable Build the test merge commit and fetch both parents",
    );
  }
  if (
    draft && !labels.includes("ci-draft") &&
    !(await git("log", "-1", "--format=%s", "HEAD^2")).includes("[ci]")
  ) {
    Deno.exit(0);
  }
  const sha = await git("rev-parse", "HEAD^1");
  const file = await Deno.makeTempFile();
  try {
    for (const check of ["docs_only", "deno_core"]) {
      const result = await new Deno.Command(Deno.execPath(), {
        args: ["run", "-A", `tools/check_${check}_changes.js`, sha],
        env: { GITHUB_OUTPUT: file },
        stderr: "inherit",
      }).output();
      if (!result.success) throw new Error(`${check} check failed`);
    }
    const flags = (await Deno.readTextFile(file)).split(/\r?\n/);
    return {
      docs: flags.includes("docs_only=true"),
      core: !flags.includes("skip_deno_core_test=true"),
    };
  } finally {
    await Deno.remove(file);
  }
}

const { steps } = plan({
  ...await changes(),
  linuxImage: Deno.args.includes("--linux-image"),
  full: labels.includes("ci-full"),
  bench: labels.includes("ci-bench"),
});
const pipeline = JSON.stringify({
  env: { DENO_CI_REVISION: await git("rev-parse", "HEAD") },
  steps,
});
if (Deno.args.includes("--print")) {
  await Deno.stdout.write(new TextEncoder().encode(pipeline));
} else {
  const agent = new Deno.Command("buildkite-agent", {
    args: ["pipeline", "upload"],
    stdin: "piped",
  }).spawn();
  await new Blob([pipeline]).stream().pipeTo(agent.stdin);
  Deno.exit((await agent.status).code);
}
