const fs = require("node:fs");
const path = require("node:path");
const { releaseCommandDeps, waitForWindowsCheck } = require("./push-release.cjs");

/** Ref와 체크아웃, 원격 태그가 모두 같은 릴리즈 커밋을 가리켜야 한다. */
const verifyReleaseRef = (version, env, deps) => {
  const tag = `v${version}`;
  const tagRef = `refs/tags/${tag}`;
  const isManualMain = env.GITHUB_EVENT_NAME === "workflow_dispatch" && env.GITHUB_REF === "refs/heads/main";
  if (env.GITHUB_REF !== tagRef && !isManualMain) {
    throw new Error(`Release ref ${env.GITHUB_REF} must match ${tagRef}, or be a manual run on main.`);
  }

  deps.run(process.execPath, [path.join(__dirname, "verify-release-version.cjs"), "--tag", tag]);
  const sha = deps.capture("git", ["rev-parse", "HEAD"]);

  // 주석 태그는 태그 객체 SHA와 태그가 가리키는 커밋 SHA를 모두 돌려준다.
  const peeledRef = `${tagRef}^{}`;
  const remoteRefs = new Map(
    deps.capture("git", ["ls-remote", "origin", tagRef, peeledRef])
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [object, ref] = line.split("\t");
        return [ref, object];
      }),
  );
  const tagObject = remoteRefs.get(tagRef);
  const tagCommit = remoteRefs.get(peeledRef) ?? tagObject;
  if (tagCommit !== sha) {
    throw new Error(`Remote tag ${tag} must already point to the workflow commit ${sha}.`);
  }
  const eventMatchesTagObject = env.GITHUB_REF === tagRef && tagObject === env.GITHUB_SHA;
  if (sha !== env.GITHUB_SHA && !eventMatchesTagObject) {
    throw new Error(`Checked-out commit ${sha} does not match the workflow commit ${env.GITHUB_SHA}.`);
  }

  return { tag, sha };
};

const verifyReleaseGate = async (version, env, deps) => {
  const ref = verifyReleaseRef(version, env, deps);
  await waitForWindowsCheck(ref.sha, deps);
  return ref;
};

module.exports = { verifyReleaseRef, verifyReleaseGate };

if (require.main === module) {
  const main = async () => {
    const { version } = require("../package.json");
    const waitForWindows = process.argv.includes("--wait-for-windows");
    const { tag } = waitForWindows
      ? await verifyReleaseGate(version, process.env, releaseCommandDeps)
      : verifyReleaseRef(version, process.env, releaseCommandDeps);
    if (waitForWindows && process.env.GITHUB_OUTPUT) {
      fs.appendFileSync(process.env.GITHUB_OUTPUT, `tag=${tag}\n`);
    }
  };
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
