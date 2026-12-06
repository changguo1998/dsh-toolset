/**
 * 三级读写删用例（`c-memory/src/store.ts`）。
 *
 * 判据（`c-memory/PLAN.md` 第 6 节第 1、6 条与 `TASKS.md` 第 4 项）：
 * - G / P / S 三级各写一条后读回，等级与内容逐条相等；同（等级, 分类, 键）覆盖写；
 * - 三级同（分类, 键）互不干扰；重开库集合读回（重启不丢）；
 * - 按键删 / 按分类删的计数正确，未创建的库读为空、删为 0 且不留新文件；
 * - 标签可选并原样带回；空等级 / 非法等级 / 空分类 / 空键 / 空正文抛明示例外；
 * - 缺 cPath 时 G 级可用、P 与 S 抛明示例外；会话兜底：唯一会话自动用，多会话不猜。
 *
 * 边界：用假 cPath 与临时目录里的真实库文件，不起宿主进程。
 */

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { StoreSet } from "../src/store.ts";
import type { MemoryEntry } from "../src/types.ts";
import { createWorld, withTempDir } from "./helpers.ts";

/** 条目取成可比对的四元组。 */
function shape(entry: MemoryEntry): readonly unknown[] {
  return [entry.level, entry.category, entry.key, entry.text];
}

test("G 级：写入后读回，重开库集合仍可读", async () => {
  await withTempDir(async (base) => {
    const world = createWorld(base, { sessions: {} });
    const written = await world.store.write({
      level: "G",
      category: "note",
      key: "k1",
      text: "全局约定",
    });
    assert.equal(written.level, "G");
    assert.equal(written.text, "全局约定");
    assert.ok(written.updatedAt > 0);
    assert.equal(existsSync(join(world.memoryRoot, "global.db")), true);

    const entries = await world.store.read(["G"]);
    assert.deepEqual(entries.map(shape), [["G", "note", "k1", "全局约定"]]);
    world.store.closeAll();

    const reopened = new StoreSet({
      root: world.memoryRoot,
      limit: 20,
      getCPath: () => world.cPath,
    });
    try {
      const again = await reopened.read(["G"]);
      assert.deepEqual(again.map(shape), [["G", "note", "k1", "全局约定"]]);
    } finally {
      reopened.closeAll();
    }
  });
});

test("三级各写一条：读回逐条相等且互不干扰", async () => {
  await withTempDir(async (base) => {
    const world = createWorld(base, {
      sessions: { s1: { cwd: join(base, "repo") } },
    });
    try {
      await world.store.write({
        level: "G",
        category: "风格",
        key: "k",
        text: "G 正文",
      });
      await world.store.write({
        level: "P",
        category: "风格",
        key: "k",
        text: "P 正文",
        sessionId: "s1",
      });
      await world.store.write({
        level: "S",
        category: "风格",
        key: "k",
        text: "S 正文",
        sessionId: "s1",
      });
      const entries = await world.store.read(["G", "P", "S"], undefined, "s1");
      assert.deepEqual(entries.map(shape), [
        ["G", "风格", "k", "G 正文"],
        ["P", "风格", "k", "P 正文"],
        ["S", "风格", "k", "S 正文"],
      ]);
      // 落点：P 在项目 cwd 下，S 在会话目录下
      assert.equal(
        existsSync(join(base, "repo", ".dsh", "memory", "project.db")),
        true,
      );
      assert.equal(
        existsSync(
          join(base, "sessions", "by-cwd", "s1", "c-memory", "session.db"),
        ),
        true,
      );
      assert.deepEqual(
        world.store.opened().map((item) => item.level),
        ["G", "P", "S"],
      );
    } finally {
      world.store.closeAll();
    }
  });
});

test("覆盖写：同（等级, 分类, 键）更新正文与更新时间", async () => {
  await withTempDir(async (base) => {
    const world = createWorld(base, { sessions: {} });
    try {
      const first = await world.store.write({
        level: "G",
        category: "c",
        key: "k",
        text: "第一版",
      });
      await new Promise((resolve) => setTimeout(resolve, 2));
      const second = await world.store.write({
        level: "G",
        category: "c",
        key: "k",
        text: "第二版",
      });
      assert.ok(second.updatedAt >= first.updatedAt);
      const entries = await world.store.read(["G"]);
      assert.equal(entries.length, 1, "覆盖写不应留下两条");
      assert.equal(entries[0]?.text, "第二版");
      assert.equal(entries[0]?.updatedAt, second.updatedAt);
    } finally {
      world.store.closeAll();
    }
  });
});

test("标签：可选、原样带回，空串标签被丢弃", async () => {
  await withTempDir(async (base) => {
    const world = createWorld(base, { sessions: {} });
    try {
      const tagged = await world.store.write({
        level: "G",
        category: "c",
        key: "tagged",
        text: "带标签",
        tags: ["部署", ""],
      });
      assert.deepEqual(tagged.tags, ["部署"]);
      const plain = await world.store.write({
        level: "G",
        category: "c",
        key: "plain",
        text: "无标签",
      });
      assert.equal("tags" in plain, false);
      const entries = await world.store.read(["G"], "c");
      const byKey = new Map(entries.map((entry) => [entry.key, entry]));
      assert.deepEqual(byKey.get("tagged")?.tags, ["部署"]);
      assert.equal(byKey.get("plain")?.tags, undefined);
    } finally {
      world.store.closeAll();
    }
  });
});

test("删除：按键删一条，缺键删整个分类，未创建的库记 0", async () => {
  await withTempDir(async (base) => {
    const world = createWorld(base, { sessions: {} });
    try {
      for (const key of ["a", "b"]) {
        await world.store.write({
          level: "G",
          category: "c1",
          key,
          text: `正文 ${key}`,
        });
      }
      await world.store.write({
        level: "G",
        category: "c2",
        key: "a",
        text: "另一分类",
      });
      assert.equal(
        await world.store.delete({ level: "G", category: "c1", key: "a" }),
        1,
      );
      // 读序按更新时间降序、同毫秒按分类升序；此处只断言集合（不依赖写入时刻）
      assert.deepEqual(
        (await world.store.read(["G"])).map(shape).sort(),
        [
          ["G", "c1", "b", "正文 b"],
          ["G", "c2", "a", "另一分类"],
        ].sort(),
      );
      assert.equal(await world.store.delete({ level: "G", category: "c1" }), 1);
      assert.equal((await world.store.read(["G"])).length, 1);
      // 删不存在的键 / 分类记 0
      assert.equal(
        await world.store.delete({ level: "G", category: "c1", key: "b" }),
        0,
      );
      // 未创建的库：删记 0，且不留新文件
      const path = join(world.memoryRoot, "global.db");
      assert.equal(existsSync(path), true);
      const empty = createWorld(join(base, "another"), { sessions: {} });
      assert.equal(await empty.store.delete({ level: "G", category: "c" }), 0);
      assert.equal(existsSync(join(empty.memoryRoot, "global.db")), false);
    } finally {
      world.store.closeAll();
    }
  });
});

test("读未创建的库：返回空数组，不留新文件", async () => {
  await withTempDir(async (base) => {
    const world = createWorld(base, {
      sessions: { s1: { cwd: join(base, "repo") } },
    });
    try {
      assert.deepEqual(
        await world.store.read(["G", "P", "S"], undefined, "s1"),
        [],
      );
      assert.equal(existsSync(join(world.memoryRoot, "global.db")), false);
      assert.equal(
        existsSync(join(base, "repo", ".dsh", "memory", "project.db")),
        false,
      );
      assert.equal(
        existsSync(join(base, "sessions", "by-cwd", "s1")),
        false,
        "读路径不应建会话目录",
      );
    } finally {
      world.store.closeAll();
    }
  });
});

test("失败语义：空等级 / 非法等级 / 空字段抛明示例外", async () => {
  await withTempDir(async (base) => {
    const world = createWorld(base, { sessions: {} });
    try {
      await assert.rejects(world.store.read([]), /等级列表不能为空/);
      await assert.rejects(
        world.store.read(["X" as "G"]),
        /等级只接受 G \/ P \/ S/,
      );
      await assert.rejects(
        world.store.write({ level: "G", category: "", key: "k", text: "t" }),
        /分类不能为空/,
      );
      await assert.rejects(
        world.store.write({ level: "G", category: "c", key: " ", text: "t" }),
        /键不能为空/,
      );
      await assert.rejects(
        world.store.write({ level: "G", category: "c", key: "k", text: "" }),
        /非空正文/,
      );
      await assert.rejects(
        world.store.delete({ level: "G", category: "" }),
        /分类不能为空/,
      );
    } finally {
      world.store.closeAll();
    }
  });
});

test("缺 cPath：G 级可写，P 与 S 抛明示例外", async () => {
  await withTempDir(async (base) => {
    const store = new StoreSet({
      root: join(base, "memory"),
      limit: 20,
      getCPath: () => undefined,
    });
    try {
      const entry = await store.write({
        level: "G",
        category: "c",
        key: "k",
        text: "G 照常",
      });
      assert.equal(entry.level, "G");
      await assert.rejects(
        store.write({
          level: "P",
          category: "c",
          key: "k",
          text: "P 不行",
          sessionId: "s1",
        }),
        /cPath 服务不可用/,
      );
      await assert.rejects(
        store.read(["S"], undefined, "s1"),
        /cPath 服务不可用/,
      );
    } finally {
      store.closeAll();
    }
  });
});

test("会话兜底：唯一已知会话自动用，多会话且未给时抛明示例外", async () => {
  await withTempDir(async (base) => {
    const world = createWorld(base, {
      sessions: {
        s1: { cwd: join(base, "repo") },
        s2: { cwd: join(base, "repo") },
      },
    });
    try {
      await assert.rejects(world.store.read(["S"]), /还没有已知会话/);
      // 显式用过一次 s1 之后，未给 sessionId 也能兜底
      await world.store.write({
        level: "S",
        category: "c",
        key: "k",
        text: "会话正文",
        sessionId: "s1",
      });
      const entries = await world.store.read(["S"]);
      assert.deepEqual(entries.map(shape), [["S", "c", "k", "会话正文"]]);
      // 再登记 s2 后不再唯一，未给 sessionId 一律抛错
      world.store.trackSession("s2");
      await assert.rejects(world.store.read(["S"]), /不猜目标会话/);
    } finally {
      world.store.closeAll();
    }
  });
});

test("closeAll：连接数归零，重开后可继续读写", async () => {
  await withTempDir(async (base) => {
    const world = createWorld(base, { sessions: {} });
    await world.store.write({ level: "G", category: "c", key: "k", text: "t" });
    assert.equal(world.store.openCount, 1);
    world.store.closeAll();
    assert.equal(world.store.openCount, 0);
    const entries = await world.store.read(["G"]);
    assert.equal(entries.length, 1);
  });
});
