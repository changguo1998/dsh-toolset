import assert from "node:assert/strict";
import test from "node:test";

import { Deliverer } from "../src/deliver.ts";
import { createWarnOnce } from "../src/faces.ts";
import { captureStderr, FakeMemory } from "./helpers.ts";

/** 造一个只管保持位的投递器。 */
function makeDeliverer(memory: unknown, textMaxChars = 200): Deliverer {
  return new Deliverer({
    agents: undefined,
    memory: memory as never,
    textMaxChars,
    warn: createWarnOnce(),
  });
}

test("retain 写本包赋值位: 归属 c-guide 与正文", () => {
  const memory = new FakeMemory();
  const deliverer = makeDeliverer(memory);
  deliverer.retain("r1", "保持这句话");
  assert.equal(memory.writes.length, 1);
  assert.equal(memory.writes[0]?.owner, "c-guide");
  assert.equal(memory.writes[0]?.text, "保持这句话");
});

test("多条 retain 规则按命中序用空行拼接", () => {
  const memory = new FakeMemory();
  const deliverer = makeDeliverer(memory);
  deliverer.retain("r1", "第一条");
  deliverer.retain("r2", "第二条");
  assert.equal(memory.lastText, "第一条\n\n第二条");
  assert.equal(deliverer.retainText, "第一条\n\n第二条");
});

test("同一规则再次命中不重复拼接", () => {
  const memory = new FakeMemory();
  const deliverer = makeDeliverer(memory);
  deliverer.retain("r1", "第一条");
  deliverer.retain("r1", "第一条");
  assert.equal(memory.lastText, "第一条");
});

test("规则注销后按剩余集合重算, 集合空时写空串撤销", () => {
  const memory = new FakeMemory();
  const deliverer = makeDeliverer(memory);
  deliverer.retain("r1", "第一条");
  deliverer.retain("r2", "第二条");
  deliverer.release("r1");
  assert.equal(memory.lastText, "第二条");
  deliverer.release("r2");
  assert.equal(memory.lastText, "");
  // 重复注销不再写(幂等)
  const writes = memory.writes.length;
  deliverer.release("r2");
  assert.equal(memory.writes.length, writes);
});

test("卸载撤销保持位且幂等", () => {
  const memory = new FakeMemory();
  const deliverer = makeDeliverer(memory);
  deliverer.retain("r1", "第一条");
  deliverer.clear();
  assert.equal(memory.lastText, "");
  const writes = memory.writes.length;
  deliverer.clear();
  assert.equal(memory.writes.length, writes);
});

test("整篇正文按 textMaxChars 截断", () => {
  const memory = new FakeMemory();
  const deliverer = makeDeliverer(memory, 6);
  deliverer.retain("r1", "一二三");
  deliverer.retain("r2", "四五六");
  assert.equal(memory.lastText, "一二三\n\n四");
});

test("cMemory 缺面只告警一次, 不抛错", () => {
  const capture = captureStderr();
  try {
    const deliverer = makeDeliverer(undefined);
    assert.doesNotThrow(() => {
      deliverer.retain("r1", "第一条");
      deliverer.retain("r2", "第二条");
    });
  } finally {
    capture.restore();
  }
  const text = capture.text();
  assert.ok(text.includes("保持位投递跳过"));
  assert.equal(text.split("保持位投递跳过").length - 1, 1);
});

test("memorize 抛错被隔离", () => {
  const memory = {
    memorize() {
      throw new Error("保持位已释放");
    },
  };
  const capture = captureStderr();
  try {
    const deliverer = makeDeliverer(memory);
    assert.doesNotThrow(() => deliverer.retain("r1", "第一条"));
  } finally {
    capture.restore();
  }
  assert.ok(capture.text().includes("写入失败, 已隔离"));
});
