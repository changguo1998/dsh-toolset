/**
 * sessions 根归一与宿主服务守护读的用例（`c-path/src/root.ts`）。
 *
 * 判据：三条根路径（显式配置 / `DSH_HOME` / 回落 `~/.dsh`）、空串视为缺省、相对路径按进程 cwd
 * 绝对化；`readService` 对「有 `get` / `get` 抛错 / 只有直接属性 / ctx 非对象」四态都给出确定结果。
 *
 * 边界：用例改 `process.env.DSH_HOME` 后必还原（同文件内用例串行执行）。
 */

import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import { readService, resolveRoot } from "../src/root.ts";

/** 在临时 `DSH_HOME` 下跑一段断言，结束后还原原值（含原值不存在的情形）。 */
function withDshHome(value: string | undefined, run: () => void): void {
  const had = Object.prototype.hasOwnProperty.call(process.env, "DSH_HOME");
  const previous = process.env["DSH_HOME"];
  try {
    if (value === undefined) delete process.env["DSH_HOME"];
    else process.env["DSH_HOME"] = value;
    run();
  } finally {
    if (had) process.env["DSH_HOME"] = previous;
    else delete process.env["DSH_HOME"];
  }
}

test("resolveRoot：显式配置优先且绝对化", () => {
  withDshHome("/tmp/ignored-home", () => {
    assert.equal(resolveRoot("/srv/custom-sessions"), "/srv/custom-sessions");
    assert.equal(resolveRoot("rel/sessions"), resolve("rel/sessions"));
  });
});

test("resolveRoot：无配置时读 DSH_HOME/sessions", () => {
  withDshHome("/tmp/dsh-home", () => {
    assert.equal(resolveRoot(), "/tmp/dsh-home/sessions");
    assert.equal(resolveRoot(""), "/tmp/dsh-home/sessions");
  });
});

test("resolveRoot：DSH_HOME 为相对路径时按进程 cwd 绝对化", () => {
  withDshHome("rel-home", () => {
    assert.equal(resolveRoot(), resolve(join("rel-home", "sessions")));
  });
});

test("resolveRoot：无 DSH_HOME 时回落 ~/.dsh/sessions", () => {
  withDshHome(undefined, () => {
    assert.equal(resolveRoot(), resolve(join(homedir(), ".dsh", "sessions")));
  });
});

test("resolveRoot：DSH_HOME 为空串视为缺省", () => {
  withDshHome("", () => {
    assert.equal(resolveRoot(), resolve(join(homedir(), ".dsh", "sessions")));
  });
});

test("readService：经 ctx.get 取服务", () => {
  const service = { marker: 1 };
  const ctx = {
    get: (name: string) => (name === "demo" ? service : undefined),
  };
  assert.equal(readService(ctx, "demo"), service);
  assert.equal(readService(ctx, "absent"), undefined);
});

test("readService：get 抛错时退回直接属性读", () => {
  const service = { marker: 2 };
  const ctx = {
    get: () => {
      throw new Error("strict mode: service not injected");
    },
    demo: service,
  };
  assert.equal(readService(ctx, "demo"), service);
});

test("readService：ctx 非对象或为 null 时返回 undefined", () => {
  assert.equal(readService(null, "demo"), undefined);
  assert.equal(readService(undefined, "demo"), undefined);
  assert.equal(readService("not-an-object", "demo"), undefined);
});

test("readService：直接属性读也不可读时不抛错", () => {
  const ctx = new Proxy(
    {},
    {
      get: () => {
        throw new Error("blocked");
      },
    },
  );
  assert.equal(readService(ctx, "demo"), undefined);
});
