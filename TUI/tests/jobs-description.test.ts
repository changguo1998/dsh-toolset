// TUI/tests/jobs-description.test.ts — bash 作业用工具参数里的 description 作为展示标签
//
// 宿主 `JobView` 无 description 字段（bash 作业的 label 就是命令原文），
// 故按「命令原文 → description」映射改写 label：状态列 Jobs 块与 `/jobs` 面板读同一字段。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyJobDescriptions,
  jobDescriptionOf,
} from "../src/app/adapter/host-jobs.ts";
import type { JobInfo } from "../src/app/adapter/types.ts";

const JOB: JobInfo = {
  id: "bash-1",
  kind: "bash",
  label: "ls -la",
  status: "running",
};

test("jobDescriptionOf：从 bash 参数取 [命令, description]", () => {
  assert.deepEqual(
    jobDescriptionOf('{"description":"列出当前目录","command":"ls -la"}'),
    ["ls -la", "列出当前目录"],
  );
  assert.equal(jobDescriptionOf("not json"), undefined);
  assert.equal(
    jobDescriptionOf('{"command":"ls"}'),
    undefined,
    "缺 description",
  );
  assert.equal(
    jobDescriptionOf('{"description":"  ","command":"ls"}'),
    undefined,
    "空 description 不记",
  );
  assert.equal(
    jobDescriptionOf('{"description":"x"}'),
    undefined,
    "缺 command",
  );
  assert.equal(jobDescriptionOf(undefined), undefined);
});

test("applyJobDescriptions：bash 作业换成 description，其它作业不动", () => {
  const map = new Map([["ls -la", "列出当前目录"]]);
  const [job] = applyJobDescriptions([JOB], map);
  assert.equal(job?.label, "列出当前目录");
  const [other] = applyJobDescriptions([{ ...JOB, kind: "subagent" }], map);
  assert.equal(other?.label, "ls -la", "非 bash 作业不改");
});

test("applyJobDescriptions：未命中或映射为空时原样返回", () => {
  assert.deepEqual(applyJobDescriptions([JOB], new Map()), [JOB]);
  assert.deepEqual(applyJobDescriptions([JOB], new Map([["rm -rf /", "x"]])), [
    JOB,
  ]);
});
