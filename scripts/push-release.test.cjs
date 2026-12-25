// git·gh를 실제로 부르지 않고 태그 푸시 조건만 확인한다.
const assert = require("node:assert/strict");
const test = require("node:test");
const { pushRelease } = require("./push-release.cjs");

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
