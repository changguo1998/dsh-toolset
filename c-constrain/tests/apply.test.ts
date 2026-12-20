/**
 * 装配与卸载用例（TASKS 第 8 项 / PLAN 3.7）。
 *
 * 判据: `apply` 挂服务面（`provide` 优先, 极简 ctx 退回属性挂载并告警）、接线判别、返回幂等
 *   dispose; cBoundary 缺面或判别注册抛错时服务面照挂且 `register` 抛明确错误、装配期告警恰
 *   一次; 畸形 ctx 只告警; 参数错误不写规则表。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { JUDGE_UNAVAILABLE_MESSAGE } from "../src/boundary.ts";
import { apply, JUDGE_ID, name, provide } from "../src/index.ts";
import type { CConstrain } from "../src/index.ts";
import { FakeCtx, type FakeLoggerMode } from "./fake-ctx.ts";

/** 装配一个假 ctx（缺省各面齐全）。 */
function setup(options: ConstructorParameters<typeof FakeCtx>[0] = {}): {
  ctx: FakeCtx;
  service: CConstrain;
  dispose: () => void;
} {
  const ctx = new FakeCtx(options);
  const dispose = apply(ctx);
  const service = ctx.service() as unknown as CConstrain;
  return { ctx, service, dispose };
}

/** 捕获 `process.stderr.write` 输出（锁死告警是否写 stderr 与兜底行格式）。 */
function captureStderr(run: () => void): string {
  const chunks: string[] = [];
  const original = process.stderr.write;
  process.stderr.write = ((chunk: string | Uint8Array): boolean => {
    chunks.push(
      typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"),
    );
    return true;
  }) as typeof process.stderr.write;
  try {
    run();
  } finally {
    process.stderr.write = original;
  }
  return chunks.join("");
}

/** 缺 cBoundary 时的装配（装配期恰好触发一条告警）。 */
function setupWithoutBoundary(loggerMode?: FakeLoggerMode): {
  ctx: FakeCtx;
  service: CConstrain;
  dispose: () => void;
  stderr: string;
} {
  const ctx = new FakeCtx({
    withBoundary: false,
    ...(loggerMode === undefined ? {} : { loggerMode }),
  });
  let dispose = (): void => {};
  const stderr = captureStderr(() => {
    dispose = apply(ctx);
  });
  const service = ctx.service() as unknown as CConstrain;
  return { ctx, service, dispose, stderr };
}

test("bundle 条目名与服务面声明", () => {
  assert.equal(name, "c-constrain");
  assert.deepEqual(provide, ["cConstrain"]);
});

test("装配: 服务面挂到 ctx 且已注册判别者", () => {
  const { ctx, service } = setup();
  assert.equal(typeof service.register, "function");
  assert.equal(typeof service.list, "function");
  assert.equal(ctx.boundary?.registrations.length, 1);
  assert.equal(ctx.boundary?.registrations[0]?.id, JUDGE_ID);
  assert.deepEqual(ctx.logs, [], "各面齐全时无告警");
});

test("装配后登记即生效: 判别回调命中登记的提示", () => {
  const { ctx, service } = setup();
  service.register({ tools: ["read"], message: "禁止 read" });
  assert.deepEqual(ctx.boundary?.judge({ toolName: "read" }), {
    verdict: "deny",
    reason: "禁止 read",
  });
  assert.deepEqual(ctx.logs, [], "命中不记日志");
});

test("缺 cBoundary: 服务面照挂, register 抛明确错误, 告警恰一次", () => {
  const { ctx, service } = setup({ withBoundary: false });
  assert.equal(typeof service.register, "function");

  for (let i = 0; i < 3; i += 1) {
    assert.throws(
      () => service.register({ tools: ["read"], message: "禁止 read" }),
      (error: unknown) =>
        error instanceof Error && error.message === JUDGE_UNAVAILABLE_MESSAGE,
      "fail-closed: 不静默登记一张永不生效的规则",
    );
  }
  assert.deepEqual(service.list(), [], "抛错时不写规则表");
  assert.equal(ctx.logs.length, 1, "装配期只告警一次");
  assert.match(ctx.logs[0] ?? "", /cBoundary 判别面不可用/);
});

test("判别注册抛错: 服务面照挂, register 抛明确错误, 告警恰一次", () => {
  const ctx = new FakeCtx();
  if (ctx.boundary !== undefined) ctx.boundary.failRegister = true;
  const dispose = apply(ctx);
  const service = ctx.get("cConstrain") as unknown as CConstrain;

  assert.equal(ctx.logs.length, 1);
  assert.match(ctx.logs[0] ?? "", /判别注册失败/);
  assert.throws(
    () => service.register({ tools: ["read"], message: "禁止 read" }),
    (error: unknown) =>
      error instanceof Error && error.message === JUDGE_UNAVAILABLE_MESSAGE,
  );
  dispose();
});

test("无 provide 的极简 ctx: 服务面退回属性挂载并告警", () => {
  const { ctx, service } = setup({ withProvide: false });
  assert.equal(
    (ctx as unknown as Record<string, unknown>)["cConstrain"],
    service,
    "属性挂载可用",
  );
  assert.equal(ctx.logs.length, 1);
  assert.match(ctx.logs[0] ?? "", /ctx 无 provide/);
  service.register({ tools: ["read"], message: "禁止 read" });
  assert.equal(ctx.boundary?.registrations.length, 1, "判别接线仍成立");
});

test("畸形 ctx 只告警, dispose 可调用", () => {
  for (const bad of [null, undefined, 1, "ctx"]) {
    const dispose = apply(bad);
    assert.equal(typeof dispose, "function");
    dispose();
    dispose();
  }
});

test("dispose 幂等: 摘判别、清规则表、之后登记抛错", () => {
  const { ctx, service, dispose } = setup();
  service.register({ tools: ["read"], message: "禁止 read" });
  assert.equal(ctx.boundary?.registrations.length, 1);

  dispose();
  assert.equal(ctx.boundary?.registrations.length, 0, "判别已摘除");
  assert.equal(ctx.boundary?.judge({ toolName: "read" }), undefined);
  assert.deepEqual(service.list(), [], "规则表已清");

  dispose();
  assert.equal(ctx.boundary?.registrations.length, 0);

  assert.throws(
    () => service.register({ tools: ["read"], message: "禁止 read" }),
    (error: unknown) =>
      error instanceof Error && error.message === JUDGE_UNAVAILABLE_MESSAGE,
    "卸载后不再接受登记",
  );
});

test("参数错误抛 TypeError 且不写规则表", () => {
  const { service, ctx } = setup();
  const cases: readonly unknown[] = [
    { tools: [], message: "禁止" },
    { tools: ["  "], message: "禁止" },
    { tools: ["read", 1], message: "禁止" },
    { tools: ["read"], message: "" },
    { tools: ["read"], message: "  " },
    null,
  ];
  for (const input of cases) {
    assert.throws(
      () => service.register(input as never),
      TypeError,
      `应抛 TypeError: ${String(input)}`,
    );
  }
  assert.deepEqual(service.list(), []);
  assert.deepEqual(ctx.logs, [], "参数错误不告警（由调用方修正）");
});

test("名单项含大写字母: 登记期告警一次（按工具名去重）", () => {
  const { service, ctx } = setup();
  service.register({ tools: ["WebFetch"], message: "禁用 WebFetch" });
  service.register({ tools: ["WebFetch"], message: "再次禁用 WebFetch" });
  service.register({ tools: ["Bash"], message: "禁用 Bash" });

  assert.equal(ctx.logs.length, 2, "同一工具名只告警一次, 不同名各自一次");
  assert.match(ctx.logs[0] ?? "", /WebFetch/);
  assert.match(ctx.logs[1] ?? "", /Bash/);
  // 只告警不阻断, 也不折叠大小写
  assert.equal(ctx.boundary?.judge({ toolName: "WebFetch" })?.verdict, "deny");
  assert.equal(ctx.boundary?.judge({ toolName: "webfetch" }), undefined);
});

test("告警出口: 真宿主可调用 logger(scope).warn 优先, 不写 stderr", () => {
  const { ctx, dispose, stderr } = setupWithoutBoundary("callable");
  assert.deepEqual(ctx.loggerScopes, ["c-constrain"], "scope 用包名");
  assert.equal(ctx.logs.length, 1);
  assert.match(ctx.logs[0] ?? "", /^\[c-constrain\] cBoundary 判别面不可用/);
  assert.equal(
    ctx.logs[0]?.includes("[c-constrain] [c-constrain]"),
    false,
    "宿主 logger 下只保留一个 [c-constrain] 前缀",
  );
  assert.equal(stderr, "", "走宿主 logger 时不写 stderr");
  dispose();
});

test("告警出口: 可调用 logger 工厂抛错或返回无 warn 时回退函数对象 .warn", () => {
  for (const loggerMode of [
    "callable-factory-throws",
    "callable-empty-scoped",
  ] as const) {
    const { ctx, dispose, stderr } = setupWithoutBoundary(loggerMode);
    assert.equal(ctx.logs.length, 1, `${loggerMode}: 函数对象 .warn 收到告警`);
    assert.match(ctx.logs[0] ?? "", /^\[c-constrain\] cBoundary 判别面不可用/);
    assert.equal(stderr, "", `${loggerMode}: 不写 stderr`);
    dispose();
  }
});

test("告警出口: 对象形态 logger 兼容, 不写 stderr", () => {
  const { ctx, dispose, stderr } = setupWithoutBoundary();
  assert.equal(ctx.logs.length, 1);
  assert.match(ctx.logs[0] ?? "", /^\[c-constrain\] cBoundary 判别面不可用/);
  assert.equal(ctx.logs[0]?.includes("[c-constrain] [c-constrain]"), false);
  assert.equal(stderr, "", "对象形态 logger 生效时不写 stderr");
  dispose();
});

test("告警出口: 无 logger 回落 stderr, 保留 [c-constrain] 前缀与行格式", () => {
  const { ctx, dispose, stderr } = setupWithoutBoundary("none");
  assert.deepEqual(ctx.logs, []);
  assert.equal(
    stderr,
    "[c-constrain] warn: cBoundary 判别面不可用: 服务面照挂, 静态约束登记将一律抛错(fail-closed)\n",
  );
  dispose();
});

test("告警出口: logger.warn 抛错时回落 stderr", () => {
  const { ctx, dispose, stderr } = setupWithoutBoundary("throwing");
  assert.deepEqual(ctx.logs, []);
  assert.equal(
    stderr,
    "[c-constrain] warn: cBoundary 判别面不可用: 服务面照挂, 静态约束登记将一律抛错(fail-closed)\n",
  );
  dispose();
});
