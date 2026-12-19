// TUI/tests/config-hot-update.test.ts — profile 配置热更新（`internal/update` 钩子分类与落地）
//
// 背景：宿主 profile 的 cordis.patch.yml 被改写时，cordis 默认重启本行 fiber = 卸载插件 →
// dispose → renderer.close → 进程退出。钩子对**任何**配置变更都否决重启（不调 next）；
// `theme` 就地生效，其余键提示需重启、会话保留；比较基准 accepted 自持（连续切回也生效）。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  makeConfigHotUpdateHandler,
  planConfigUpdate,
  stableJson,
  type LiveConfigPatch,
} from "../src/app/config-hot-update.ts";
import type { ThemeId } from "../src/renderer/theme.ts";

type Config = Record<string, unknown> & { theme?: ThemeId };

function harness(current: Config | undefined) {
  const applied: LiveConfigPatch[] = [];
  const notices: string[] = [];
  let nextCalls = 0;
  const handler = makeConfigHotUpdateHandler(current, {
    apply: (patch) => applied.push(patch),
    notice: (text) => notices.push(text),
  });
  return {
    run: (resolvedConfig: Config | undefined): unknown =>
      handler(resolvedConfig, () => {
        nextCalls++;
        return "restarted";
      }),
    applied,
    notices,
    nextCalls: () => nextCalls,
  };
}

test("只改 theme：就地切主题，不重建、无提示", () => {
  const h = harness({ theme: "dark", messageGutter: 6, cwd: "/w" });
  assert.equal(
    h.run({ theme: "light", messageGutter: 6, cwd: "/w" }),
    undefined,
  );
  assert.deepEqual(h.applied, [{ theme: "light" }]);
  assert.deepEqual(h.notices, []);
  assert.equal(h.nextCalls(), 0);
});

test("theme 非法值：按默认归一化（dark）", () => {
  const h = harness({ theme: "light" });
  h.run({ theme: "solarized" as ThemeId });
  assert.deepEqual(h.applied, [{ theme: "dark" }]);
});

test("连续切换：第二次切回启动值仍生效（accepted 基线自持）", () => {
  const h = harness({ theme: "dark" });
  h.run({ theme: "light" });
  h.run({ theme: "dark" });
  assert.deepEqual(h.applied, [{ theme: "light" }, { theme: "dark" }]);
  assert.deepEqual(h.notices, []);
  assert.equal(h.nextCalls(), 0);
});

test("只改非热应用键：不重建、提示需重启、会话保留", () => {
  const h = harness({ theme: "dark", messageGutter: 4 });
  assert.equal(h.run({ theme: "dark", messageGutter: 8 }), undefined);
  assert.deepEqual(h.applied, []);
  assert.equal(h.nextCalls(), 0);
  assert.equal(h.notices.length, 1);
  assert.match(h.notices[0]!, /messageGutter/);
  assert.match(h.notices[0]!, /重启/);
});

test("混合变更：theme 当次生效，其余键只提示", () => {
  const h = harness({ theme: "dark", messageGutter: 4, cwd: "/a" });
  h.run({ theme: "light", messageGutter: 8, cwd: "/a" });
  assert.deepEqual(h.applied, [{ theme: "light" }]);
  assert.equal(h.notices.length, 1);
  assert.match(h.notices[0]!, /messageGutter/);
  assert.doesNotMatch(h.notices[0]!, /theme/);
  assert.equal(h.nextCalls(), 0);
});

test("新增键 / 删除键：都只提示、不重建", () => {
  const added = harness({ theme: "dark" });
  added.run({ theme: "dark", model: "m" });
  assert.equal(added.nextCalls(), 0);
  assert.match(added.notices[0]!, /model/);
  const removed = harness({ theme: "dark", model: "m" });
  removed.run({ theme: "dark" });
  assert.equal(removed.nextCalls(), 0);
  assert.match(removed.notices[0]!, /model/);
});

test("无实质变更：无动作、无提示、不重建；next 为 undefined 只提示", () => {
  const h = harness({ theme: "dark", messageGutter: 4 });
  h.run({ theme: "dark", messageGutter: 4 });
  assert.deepEqual(h.applied, []);
  assert.deepEqual(h.notices, []);
  assert.equal(h.nextCalls(), 0);
  assert.equal(h.run(undefined), undefined);
  assert.equal(h.nextCalls(), 0);
  assert.equal(h.notices.length, 1);
});

test("stableJson 键序无关；planConfigUpdate 值类型差异判为重启键", () => {
  assert.equal(
    stableJson({ b: 1, a: { y: 2, x: 1 } }),
    stableJson({ a: { x: 1, y: 2 }, b: 1 }),
  );
  const plan = planConfigUpdate({ messageGutter: 4 }, { messageGutter: "4" });
  assert.deepEqual(plan.restartKeys, ["messageGutter"]);
  assert.deepEqual(plan.patch, {});
  assert.deepEqual(planConfigUpdate({ theme: "dark" }, { theme: "light" }), {
    patch: { theme: "light" },
    restartKeys: [],
  });
});

test("守成：任何分支都不调第二参 next（不调即否决重启）", () => {
  const h = harness({ theme: "dark", messageGutter: 4, cwd: "/a" });
  // 覆盖无变更、可热应用、需重启、混合、配置清空各分支
  assert.equal(
    h.run({ theme: "dark", messageGutter: 4, cwd: "/a" }),
    undefined,
  );
  assert.equal(
    h.run({ theme: "light", messageGutter: 4, cwd: "/a" }),
    undefined,
  );
  assert.equal(
    h.run({ theme: "light", messageGutter: 8, cwd: "/a" }),
    undefined,
  );
  assert.equal(h.run({ theme: "light", cwd: "/b" }), undefined);
  assert.equal(h.run(undefined), undefined);
  assert.equal(h.nextCalls(), 0, "next 回调零调用 = 否决重启");
});
