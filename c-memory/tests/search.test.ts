/**
 * 跨级检索用例（`c-memory/src/store.ts` 的 `search`）。
 *
 * 判据（`c-memory/PLAN.md` 第 6 节第 2 条与 `TASKS.md` 第 5 项）：
 * - 得分公式：键命中 3、分类命中 2、正文命中 1 加正文内出现次数；
 * - 排序：得分降序，同分按更新时间降序；等级 / 分类 / 条数限制生效；
 * - 跨级：同一关键词在 G / P / S 各一条，不给 levels 时三条都返回；
 * - 大小写不敏感；`%` / `_` 按字面匹配；空关键词与非法等级抛明示例外。
 *
 * 边界：临时目录里的真实库 + 假 cPath，不起宿主进程。
 */

import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import { StoreSet } from "../src/store.ts";
import type { MemoryEntry, SearchHit } from "../src/types.ts";
import { createWorld, withTempDir } from "./helpers.ts";
/** 同分条目按更新时间排序的写间隔（毫秒）。 */
const WRITE_GAP_MS = 5;

/** 等待一小段（让 `updatedAt` 不同）。 */
function gap(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, WRITE_GAP_MS));
}

/** 命中取成 `键:得分` 便于断言。 */
function scoreOf(hits: readonly SearchHit[], key: string): number | undefined {
  return hits.find((hit) => hit.key === key)?.score;
}

/** 命中取成 `等级` 列表。 */
function levelsOf(hits: readonly SearchHit[]): string[] {
  return hits.map((hit) => hit.level);
}

/** 条目正文短列。 */
function keyOf(entry: MemoryEntry): string {
  return entry.key;
}

test("得分公式：键 3 / 分类 2 / 正文 1 + 出现次数", async () => {
  await withTempDir(async (base) => {
    const world = createWorld(base, { sessions: {} });
    try {
      const rows: ReadonlyArray<{
        category: string;
        key: string;
        text: string;
      }> = [
        { category: "alpha-cat", key: "k-cat", text: "无" },
        { category: "c", key: "alpha-key", text: "无" },
        { category: "c", key: "k-text", text: "alpha alpha" },
        { category: "c", key: "alpha-both", text: "alpha" },
        { category: "c", key: "k-none", text: "没有该词" },
      ];
      for (const row of rows) {
        await world.store.write({ level: "G", ...row });
        // 间隔写入，让同分条目的更新时间可区分（排序确定性）
        await gap();
      }
      const hits = await world.store.search("alpha", { levels: ["G"] });
      // 得分：alpha-both 5 > k-text 3（较新）> alpha-key 3（较早）> k-cat 2
      assert.deepEqual(hits.map(keyOf), [
        "alpha-both",
        "k-text",
        "alpha-key",
        "k-cat",
      ]);
      assert.equal(scoreOf(hits, "alpha-both"), 5, "键 3 + 正文 1+1");
      assert.equal(scoreOf(hits, "alpha-key"), 3);
      assert.equal(scoreOf(hits, "k-text"), 3, "正文 1 + 出现 2 次");
      assert.equal(scoreOf(hits, "k-cat"), 2);
      assert.equal(scoreOf(hits, "k-none"), undefined);
    } finally {
      world.store.closeAll();
    }
  });
});

test("同分排序：按更新时间降序", async () => {
  await withTempDir(async (base) => {
    const world = createWorld(base, { sessions: {} });
    try {
      await world.store.write({
        level: "G",
        category: "c",
        key: "older",
        text: "alpha",
      });
      await gap();
      await world.store.write({
        level: "G",
        category: "c",
        key: "newer",
        text: "alpha",
      });
      const hits = await world.store.search("alpha", { levels: ["G"] });
      assert.deepEqual(
        hits.map(keyOf),
        ["newer", "older"],
        "同为 2 分时应新的在前",
      );
    } finally {
      world.store.closeAll();
    }
  });
});

test("跨级检索：G / P / S 各一条，不给 levels 时三条都返回", async () => {
  await withTempDir(async (base) => {
    const world = createWorld(base, {
      sessions: { s1: { cwd: join(base, "repo") } },
    });
    try {
      await world.store.write({
        level: "G",
        category: "c",
        key: "kw-global",
        text: "x",
      });
      await gap();
      await world.store.write({
        level: "P",
        category: "c",
        key: "kw-project",
        text: "x",
        sessionId: "s1",
      });
      await gap();
      await world.store.write({
        level: "S",
        category: "c",
        key: "kw-session",
        text: "x",
        sessionId: "s1",
      });
      const hits = await world.store.search("kw-", { sessionId: "s1" });
      assert.deepEqual(levelsOf(hits), ["S", "P", "G"]);
      assert.deepEqual(
        hits.map((hit) => hit.score),
        [3, 3, 3],
      );
    } finally {
      world.store.closeAll();
    }
  });
});

test("限定：levels / category / limit", async () => {
  await withTempDir(async (base) => {
    const world = createWorld(base, {
      sessions: { s1: { cwd: join(base, "repo") } },
    });
    try {
      await world.store.write({
        level: "G",
        category: "风格",
        key: "alpha-g",
        text: "x",
      });
      await gap();
      await world.store.write({
        level: "G",
        category: "事实",
        key: "alpha-g2",
        text: "x",
      });
      await gap();
      await world.store.write({
        level: "P",
        category: "风格",
        key: "alpha-p",
        text: "x",
        sessionId: "s1",
      });
      const onlyG = await world.store.search("alpha", { levels: ["G"] });
      assert.deepEqual(levelsOf(onlyG), ["G", "G"]);
      const onlyCategory = await world.store.search("alpha", {
        levels: ["G", "P"],
        category: "风格",
        sessionId: "s1",
      });
      assert.deepEqual(
        onlyCategory.map((hit) => hit.key),
        ["alpha-p", "alpha-g"],
      );
      const limited = await world.store.search("alpha", {
        levels: ["G", "P"],
        limit: 1,
        sessionId: "s1",
      });
      assert.equal(limited.length, 1);
      const configured = createWorld(join(base, "limited"), { sessions: {} });
      for (const key of ["alpha-1", "alpha-2", "alpha-3"]) {
        await configured.store.write({
          level: "G",
          category: "c",
          key,
          text: "x",
        });
      }
      // 配置 `limit` 作为检索缺省上限
      const viaConfig = new StoreSet({
        root: configured.memoryRoot,
        limit: 2,
        getCPath: () => configured.cPath,
      });
      try {
        assert.equal(
          (await viaConfig.search("alpha", { levels: ["G"] })).length,
          2,
        );
      } finally {
        viaConfig.closeAll();
        configured.store.closeAll();
      }
    } finally {
      world.store.closeAll();
    }
  });
});

test("大小写不敏感：小写词命中大写正文", async () => {
  await withTempDir(async (base) => {
    const world = createWorld(base, { sessions: {} });
    try {
      await world.store.write({
        level: "G",
        category: "c",
        key: "k",
        text: "ALPHA in caps",
      });
      const hits = await world.store.search("alpha", { levels: ["G"] });
      assert.equal(hits.length, 1);
      assert.equal(hits[0]?.score, 2);
    } finally {
      world.store.closeAll();
    }
  });
});

test("LIKE 特殊字符按字面匹配（% 与 _）", async () => {
  await withTempDir(async (base) => {
    const world = createWorld(base, { sessions: {} });
    try {
      await world.store.write({
        level: "G",
        category: "c",
        key: "percent",
        text: "进度 100% 完成",
      });
      await world.store.write({
        level: "G",
        category: "c",
        key: "plain",
        text: "进度 1000 完成",
      });
      await world.store.write({
        level: "G",
        category: "c",
        key: "under",
        text: "snake_case 命名",
      });
      const percent = await world.store.search("100%", { levels: ["G"] });
      assert.deepEqual(
        percent.map((hit) => hit.key),
        ["percent"],
      );
      const underscore = await world.store.search("snake_case", {
        levels: ["G"],
      });
      assert.deepEqual(
        underscore.map((hit) => hit.key),
        ["under"],
      );
    } finally {
      world.store.closeAll();
    }
  });
});

test("失败语义：空关键词、非法等级抛明示例外", async () => {
  await withTempDir(async (base) => {
    const world = createWorld(base, { sessions: {} });
    try {
      await assert.rejects(world.store.search(""), /关键词不能为空/);
      await assert.rejects(world.store.search("   "), /关键词不能为空/);
      await assert.rejects(
        world.store.search("alpha", { levels: [] }),
        /等级列表不能为空/,
      );
      await assert.rejects(
        world.store.search("alpha", { levels: ["X" as "G"] }),
        /等级只接受 G \/ P \/ S/,
      );
    } finally {
      world.store.closeAll();
    }
  });
});

test("库未创建：检索返回空数组且不留新文件", async () => {
  await withTempDir(async (base) => {
    const world = createWorld(base, {
      sessions: { s1: { cwd: join(base, "repo") } },
    });
    try {
      assert.deepEqual(
        await world.store.search("alpha", { sessionId: "s1" }),
        [],
      );
      assert.equal(world.store.opened().length, 0);
    } finally {
      world.store.closeAll();
    }
  });
});
