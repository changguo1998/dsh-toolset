/**
 * 装配用例（`c-file/src/index.ts` 与 `c-file/src/tools.ts` 的登记面）。
 *
 * 判据: `apply` 登记三个工具（名称 / 说明 / 参数 schema / 执行回调齐全）, 返回值幂等;
 *   缺 `cTool` 只告警一次且仍返回可用卸载函数; 单条登记抛错只告警一次; 配置非法值各告警
 *   一次后按缺省运行。
 *
 * 边界: 全部用假 cTool / 假 cParse, 不起宿主、不读文件。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply, name } from "../src/index.ts";
import { captureStderr, FakeCtx, FakeParse, FakeToolFace } from "./face.ts";

/** 三个工具名（顺序固定）。 */
const TOOL_NAMES = [
  "c_file_structure",
  "c_file_search",
  "c_file_refs",
] as const;

test("bundle 条目名与无服务面", () => {
  assert.equal(name, "c-file");
});

test("apply 登记三个工具并给出参数 schema", () => {
  const face = new FakeToolFace();
  const dispose = apply(new FakeCtx({ cTool: face, cParse: new FakeParse() }));
  assert.deepEqual(
    face.registrations.map((item) => item.name),
    [...TOOL_NAMES],
  );
  for (const registration of face.registrations) {
    assert.equal(typeof registration.description, "string");
    assert.equal(registration.description.length > 0, true);
    assert.equal(typeof registration.shortDescription, "string");
    assert.equal(typeof registration.execute, "function");
    assert.equal(registration.initial, true, "三个文件工具登记声明为初始工具");
    const schema = registration.parameters as {
      type?: string;
      properties?: Record<string, unknown>;
      required?: readonly string[];
    };
    assert.equal(schema.type, "object");
    assert.ok(schema.properties);
  }
  const structure = face.get("c_file_structure")?.parameters as {
    required?: readonly string[];
    properties?: Record<string, unknown>;
  };
  assert.deepEqual(structure.required, ["path"]);
  assert.deepEqual(Object.keys(structure.properties ?? {}), ["path", "kind"]);
  const search = face.get("c_file_search")?.parameters as {
    required?: readonly string[];
    properties?: Record<string, unknown>;
  };
  assert.deepEqual(search.required, ["pattern"]);
  assert.equal(Object.keys(search.properties ?? {}).includes("kind"), true);
  const refs = face.get("c_file_refs")?.parameters as {
    required?: readonly string[];
    properties?: Record<string, unknown>;
  };
  assert.deepEqual(refs.required, []);
  assert.equal(Object.keys(refs.properties ?? {}).includes("transitive"), true);
  dispose();
});

test("卸载函数幂等: 只摘一次", () => {
  const face = new FakeToolFace();
  const dispose = apply(new FakeCtx({ cTool: face, cParse: new FakeParse() }));
  dispose();
  dispose();
  assert.deepEqual(face.disposed, [...TOOL_NAMES]);
  assert.equal(face.registrations.length, 0);
});

test("缺 cTool: 只告警一次且仍返回可用卸载函数", (t) => {
  const capture = captureStderr();
  t.after(() => capture.restore());
  const dispose = apply(new FakeCtx());
  assert.equal(typeof dispose, "function");
  assert.doesNotThrow(() => {
    dispose();
    dispose();
  });
  const warnings = capture.lines.filter((line) => line.includes("cTool"));
  assert.equal(warnings.length, 1);
});

test("单条登记抛错: 告警一次且不打断装配", (t) => {
  const capture = captureStderr();
  t.after(() => capture.restore());
  const face = new FakeToolFace();
  let calls = 0;
  face.register = (registration) => {
    calls += 1;
    if (calls === 2) throw new Error("fake: 第二条拒绝");
    face.registrations.push(registration);
    return {
      name: registration.name,
      dispose: (): void => {
        const index = face.registrations.indexOf(registration);
        if (index >= 0) face.registrations.splice(index, 1);
      },
    };
  };
  const dispose = apply(new FakeCtx({ cTool: face, cParse: new FakeParse() }));
  assert.equal(face.registrations.length, 2);
  const warnings = capture.lines.filter((line) => line.includes("登记失败"));
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0]?.includes("c_file_search"), true);
  dispose();
  assert.equal(face.registrations.length, 0);
});

test("配置非法值: 各告警一次并按缺省执行", (t) => {
  const capture = captureStderr();
  t.after(() => capture.restore());
  const face = new FakeToolFace();
  const badConfig = {
    ignoreDirs: ["ok", 3],
    maxFiles: -2,
    maxHits: "many",
  } as unknown as Parameters<typeof apply>[1];
  const dispose = apply(
    new FakeCtx({ cTool: face, cParse: new FakeParse() }),
    badConfig,
  );
  const notices = capture.lines.filter((line) => line.includes("回退"));
  assert.equal(notices.length, 3);
  assert.equal(
    notices.some((line) => line.includes("ignoreDirs")),
    true,
  );
  assert.equal(
    notices.some((line) => line.includes("maxFiles")),
    true,
  );
  assert.equal(
    notices.some((line) => line.includes("maxHits")),
    true,
  );
  assert.equal(face.registrations.length, 3);
  dispose();
});
