const { execFileSync } = require("node:child_process");
const path = require("node:path");

const WORKFLOW = "ci-cross-platform.yml";
const WINDOWS_JOB_PREFIX = "rust (windows";
const POLL_INTERVAL_MS = 30_000;
// 러너 대기까지 포함한 상한. 넘기면 태그를 올리지 않고 끝낸다.
const TIMEOUT_MS = 60 * 60_000;

const run = (command, args) => {
  execFileSync(command, args, { stdio: "inherit" });
};

const capture = (command, args) =>
  execFileSync(command, args, { encoding: "utf8" }).trim();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 해당 커밋의 Windows 검사가 성공할 때까지 기다린다.
 * 실패·취소·시간 초과면 예외를 던진다.
 */
const waitForWindowsCheck = async (sha, deps) => {
  const deadline = deps.now() + TIMEOUT_MS;

  while (deps.now() < deadline) {
    const [latest] = JSON.parse(
      deps.capture("gh", [
        "run", "list", "--workflow", WORKFLOW, "--branch", "main", "--commit", sha,
        "--event", "push", "--limit", "1", "--json", "databaseId",
      ]),
    );

    if (latest) {
      const { jobs } = JSON.parse(
        deps.capture("gh", ["run", "view", String(latest.databaseId), "--json", "jobs"]),
      );
      const job = jobs.find(({ name }) => name.startsWith(WINDOWS_JOB_PREFIX));

      if (job?.status === "completed") {
        if (job.conclusion === "success") return;
        throw new Error(
          `Windows check ended with "${job.conclusion}" (run ${latest.databaseId}).`,
        );
      }
    }

    deps.log(`Waiting for the Windows check of ${sha.slice(0, 7)}...`);
    await deps.sleep(POLL_INTERVAL_MS);
  }

  throw new Error("Timed out waiting for the Windows check.");
};

/** main을 올리고 Windows 검사를 통과한 뒤에만 릴리즈 태그를 올린다. */
const pushRelease = async (releaseTag, deps) => {
  deps.run(process.execPath, [
    path.join(__dirname, "verify-release-version.cjs"), "--tag", releaseTag,
  ]);

  const tagCommit = deps.capture("git", ["rev-list", "-n", "1", releaseTag]);
  const mainCommit = deps.capture("git", ["rev-parse", "main"]);
  // 검사는 푸시한 main의 끝 커밋에서만 돌기 때문에 두 커밋이 같아야 한다.
  if (tagCommit !== mainCommit) {
    throw new Error(`${releaseTag} does not point at the tip of main.`);
  }

  deps.run("git", ["push", "origin", "main"]);
  await waitForWindowsCheck(tagCommit, deps);
  deps.run("git", ["push", "origin", releaseTag]);
};

const releaseCommandDeps = { run, capture, sleep, now: Date.now, log: console.log };

module.exports = { pushRelease, releaseCommandDeps, waitForWindowsCheck };

if (require.main === module) {
  const { version } = require("../package.json");
  pushRelease(`v${version}`, releaseCommandDeps).catch(
    (error) => {
      console.error(error.message);
      process.exit(1);
    },
  );
}
