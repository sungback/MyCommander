// git·gh를 실제로 부르지 않고 태그 푸시 조건만 확인한다.
const assert = require("node:assert/strict");
const test = require("node:test");
const { pushRelease } = require("./push-release.cjs");
const { verifyReleaseRef, verifyReleaseGate } = require("./verify-release-ref.cjs");

const createDeps = ({ jobs, tagCommit = "abc", mainCommit = "abc" }) => {
  const pushed = [];
  let time = 0;
  let views = 0;

  return {
    pushed,
    run: (command, args) => {
      if (command === "git") pushed.push(args.at(-1));
    },
    capture: (command, args) => {
      if (command === "git") return args[0] === "rev-list" ? tagCommit : mainCommit;
      if (args[1] === "list") return JSON.stringify(jobs.length ? [{ databaseId: 1 }] : []);
      const job = jobs[Math.min(views++, jobs.length - 1)];
      return JSON.stringify({ jobs: [{ name: "rust (windows-latest)", ...job }] });
    },
    sleep: async (ms) => {
      time += ms;
    },
    now: () => time,
    log: () => {},
  };
};

test("pushes the tag after the Windows check succeeds", async () => {
  const deps = createDeps({
    jobs: [{ status: "in_progress" }, { status: "completed", conclusion: "success" }],
  });
  await pushRelease("v1.0.0", deps);
  assert.deepEqual(deps.pushed, ["main", "v1.0.0"]);
});

test("keeps the tag local when the Windows check fails", async () => {
  const deps = createDeps({ jobs: [{ status: "completed", conclusion: "failure" }] });
  await assert.rejects(pushRelease("v1.0.0", deps), /failure/);
  assert.deepEqual(deps.pushed, ["main"]);
});

test("keeps the tag local when no run shows up in time", async () => {
  const deps = createDeps({ jobs: [] });
  await assert.rejects(pushRelease("v1.0.0", deps), /Timed out/);
  assert.deepEqual(deps.pushed, ["main"]);
});

test("pushes nothing when the tag is not the tip of main", async () => {
  const deps = createDeps({ jobs: [], tagCommit: "old" });
  await assert.rejects(pushRelease("v1.0.0", deps), /tip of main/);
  assert.deepEqual(deps.pushed, []);
});

const tagRef = "refs/tags/v1.0.0";
const releaseEnv = { GITHUB_EVENT_NAME: "push", GITHUB_REF: tagRef, GITHUB_SHA: "abc" };

const createReleaseDeps = ({ remoteTags = `abc\t${tagRef}`, windowsConclusion = "success" } = {}) => {
  const listRequests = [];
  const deps = createDeps({ jobs: [{ status: "completed", conclusion: windowsConclusion }] });
  const capture = deps.capture;
  deps.capture = (command, args) => {
    if (command === "git" && args[0] === "ls-remote") return remoteTags;
    if (command === "gh" && args[1] === "list") listRequests.push(args);
    return capture(command, args);
  };
  return { ...deps, listRequests };
};

test("rejects a mismatched trigger tag before checking Windows", async () => {
  const deps = createReleaseDeps();
  await assert.rejects(verifyReleaseGate("1.0.0", { ...releaseEnv, GITHUB_REF: "refs/tags/v0.0.0" }, deps), /must match/);
  assert.equal(deps.listRequests.length, 0);
});

test("requires an existing remote tag at the checkout for manual runs", () => {
  const manual = { ...releaseEnv, GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: "refs/heads/main" };
  for (const remoteTags of ["", `different\t${tagRef}`]) {
    assert.throws(() => verifyReleaseRef("1.0.0", manual, createReleaseDeps({ remoteTags })), /must already point/);
  }
  assert.deepEqual(verifyReleaseRef("1.0.0", manual, createReleaseDeps()), { tag: "v1.0.0", sha: "abc" });
  assert.throws(
    () => verifyReleaseRef("1.0.0", { ...manual, GITHUB_REF: "refs/heads/feature" }, createReleaseDeps()),
    /must match/,
  );
});

test("uses the peeled annotated-tag commit to scope the Windows gate to main", async () => {
  const deps = createReleaseDeps({ remoteTags: `tag-object\t${tagRef}\nabc\t${tagRef}^{}` });
  assert.deepEqual(
    await verifyReleaseGate("1.0.0", { ...releaseEnv, GITHUB_SHA: "tag-object" }, deps),
    { tag: "v1.0.0", sha: "abc" },
  );
  assert.deepEqual(deps.listRequests[0], [
    "run", "list", "--workflow", "ci-cross-platform.yml", "--branch", "main", "--commit", "abc",
    "--event", "push", "--limit", "1", "--json", "databaseId",
  ]);
});

test("rejects a moved tag even when the new commit has a passing Windows check", async () => {
  const deps = createReleaseDeps();
  await assert.rejects(verifyReleaseGate("1.0.0", { ...releaseEnv, GITHUB_SHA: "old" }, deps), /does not match/);
  assert.equal(deps.listRequests.length, 0);
});

test("rejects release creation if Windows failed on the correct commit", async () => {
  const deps = createReleaseDeps({ windowsConclusion: "failure" });
  await assert.rejects(verifyReleaseGate("1.0.0", releaseEnv, deps), /failure/);
});
