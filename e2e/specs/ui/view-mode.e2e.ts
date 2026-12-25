import { $, browser } from "@wdio/globals";
import { Key } from "webdriverio";
import { goHome, repeatUntil, selectEntry } from "../../helpers/navigation";

// 상세 보기에서만 왼쪽 패널의 크기 열 머리글이 나타난다.
const leftPanelIsDetailed = () =>
  $('[aria-label="left file panel"] [aria-label="Resize Size Column"]').isExisting();

describe("Cmd+F1 / Cmd+F2 보기 전환", () => {
  it("활성 패널의 보기가 간단 ↔ 상세로 바뀐다", async () => {
    const panel = await goHome(0);
    await selectEntry(panel, "alpha.txt");

    await repeatUntil(
      () => browser.keys([Key.Command, Key.F2]),
      leftPanelIsDetailed,
      "왼쪽 패널의 초기 상세 보기를 설정하지 못했습니다",
    );

    await repeatUntil(
      () => browser.keys([Key.Command, Key.F1]),
      async () => !(await leftPanelIsDetailed()),
      "Cmd+F1로 활성 패널이 간단 보기로 바뀌지 않았습니다",
    );

    await repeatUntil(
      () => browser.keys([Key.Command, Key.F2]),
      leftPanelIsDetailed,
      "Cmd+F2로 활성 패널이 상세 보기로 돌아오지 않았습니다",
    );
  });
});
