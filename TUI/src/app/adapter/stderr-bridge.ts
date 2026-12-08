// TUI/src/app/adapter/stderr-bridge.ts — 运行期 stderr 桥（旧代 stderr-bridge.ts 原样移植）
//
// 把运行期的 `process.stderr.write` 文本按行转交回合区（外部日志行），避免裸写落在输入区
// 光标处——渲染器是增量重绘，输入区未被重写的行不会覆盖这些字节。
//
// 边界：
// - 安装前的写入照旧直写（启动诊断不受影响）；`restore` 后还原原始 write，缓冲残行透传；
// - 交付期间桥内再写 stderr（例如回合区渲染自身出错）直通原始 write，防递归；
// - 带回调的形态（`write(chunk, cb)` 与 `write(chunk, encoding, cb)`）照常接管，
//   交付后异步回调（Node 的 `console.*` 走的就是 `write(text, cb)`）；
// - 其余多参形态（如 `write(chunk, encoding)`）仍透传原始流；
// - 只接管 stderr；stdout 是渲染器通道，不动。

/** 外部日志行的 tone 子集（log 灰 / warn 黄 / error 红）。 */
export type ExternalLogTone = "log" | "warn" | "error";

/** 完整行交付口（App 侧入回合区）。 */
export type ExternalLogSink = (line: string, tone: ExternalLogTone) => void;

/** 最小 stderr 形态（测试可注入假流；缺省 `process.stderr`）。 */
export interface StderrLike {
  write(chunk: unknown, ...rest: unknown[]): unknown;
}

/** 桥还原句柄。 */
export interface StderrBridge {
  /** 还原原始 write；未成行的缓冲残行透传给原始 write（字节不丢）。 */
  restore(): void;
}

/** 文本 tone 判定：含 `error`/`fatal` → error；含 `warn(ing)`/`警告` → warn；其余 log。 */
export function externalLogTone(line: string): ExternalLogTone {
  if (/\b(error|fatal)\b/i.test(line)) return "error";
  if (/\bwarn(ing)?\b|警告/i.test(line)) return "warn";
  return "log";
}

/**
 * 纯噪声行判定：宿主 provider 插件在每次拉取模型目录成功后打一行 info
 * （`[llm-deepseek-api-key] model listing from <url> loaded N model(s), skipped M row(s)`），
 * 约每 10 分钟一条且会持续刷屏，按显示层丢弃；同一插件的失败行（含 `failed`）照常显示。
 */
export function isSuppressedHostLog(line: string): boolean {
  return /^\[llm-deepseek-api-key\] model listing from \S+ loaded \d+ model\(s\), skipped \d+ row\(s\)$/.test(
    line.trim(),
  );
}

/** 识别 Node 写流的回调形态：`write(chunk, cb)` 与 `write(chunk, encoding, cb)`。 */
function writeCallback(
  rest: unknown[],
): ((error?: unknown) => void) | undefined {
  const last = rest[rest.length - 1];
  if (typeof last !== "function") return undefined;
  const shapeOk =
    rest.length === 1 || (rest.length === 2 && typeof rest[0] === "string");
  return shapeOk ? (last as (error?: unknown) => void) : undefined;
}

/** 安装桥：替换 `target.write`，按 `\n` 分行把完整行交给 `sink`。 */
export function installStderrBridge(
  sink: ExternalLogSink,
  target: StderrLike = process.stderr,
): StderrBridge {
  const original = target.write.bind(target);
  let buffer = "";
  let delivering = false;
  const deliver = (text: string): void => {
    buffer += text;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (isSuppressedHostLog(line)) continue;
      delivering = true;
      try {
        sink(line, externalLogTone(line));
      } finally {
        delivering = false;
      }
    }
  };
  target.write = (chunk: unknown, ...rest: unknown[]): unknown => {
    const callback = writeCallback(rest);
    if (delivering || (rest.length > 0 && callback === undefined)) {
      return (original as (...args: unknown[]) => unknown)(chunk, ...rest);
    }
    if (callback === undefined) {
      deliver(String(chunk));
      return true;
    }
    try {
      deliver(String(chunk));
    } catch (error) {
      queueMicrotask(() => callback(error));
      return true;
    }
    queueMicrotask(() => callback());
    return true;
  };
  return {
    restore(): void {
      target.write = original as StderrLike["write"];
      const rest = buffer;
      buffer = "";
      if (rest !== "") (original as (chunk: unknown) => unknown)(rest);
    },
  };
}
