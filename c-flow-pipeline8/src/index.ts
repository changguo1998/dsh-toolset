/**
 * c-flow-pipeline8 插件入口(DSH bundle 接入面)。
 *
 * 职责: 声明 bundle 条目, 经 `ctx.get("cFlow")` 的 `register` 注册八段固定模式 `pipeline8`
 *   (目标 / 调研 / 决策 / 规划 / 任务 / 执行 / 验收 / 收尾), 卸载动作挂到 `ctx.effect`。
 * 边界: 不 import c-flow 源码(一律结构类型); 不提供模型工具与 slash 命令; 不承担推进与验收;
 *   `cFlow` 缺面或登记抛错都只告警一次, 不掀翻宿主启动。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1(`cFlow.register`)与 5.17;
 *   功能边界见 `docs/new-generation/PACKAGES.md` 第 17 节。
 */

/** bundle 条目 id(与 cordis.patch.yml / profile 层一致)。 */
export const name = "c-flow-pipeline8";

/**
 * 依赖声明（cordis `inject` = 服务名数组, 全部就绪才激活）: 固定模式只在 `cFlow` 的
 * 模式表上登记, 缺面即无意义, 故声明式等它就绪。
 */
export const inject = ["cFlow"];

/** 模式名(经 `c_flow_decompose` 的 `mode` 参数选定)。 */
export const MODE_NAME = "pipeline8";

/** 模式说明(写入 `cFlow.register` 的 `description`)。 */
export const MODE_DESCRIPTION =
  "目标-调研-决策-规划-任务-执行-验收-收尾八段固定模式";

/** 模式声明的阶段项(与 `cFlow.register` 的 `stages` 项结构兼容)。 */
export interface ModeStageDecl {
  readonly name: string;
  readonly order: number;
  readonly readonly?: boolean | undefined;
  readonly gate?: string | undefined;
  readonly accept?: string | undefined;
  readonly note?: string | undefined;
}

/** `cFlow.register` 的入参(本包只给 `name` / `description` / `stages`)。 */
export interface ModeDeclaration {
  readonly name: string;
  readonly description?: string | undefined;
  readonly stages?: readonly ModeStageDecl[] | undefined;
}

/** `cFlow` 的结构面(只取 `register`; 与 `CFlow` 结构兼容)。 */
export interface FlowFace {
  register(mode: ModeDeclaration): unknown;
}

/**
 * 阶段表: 顺序即节点顺序; 前四段只读; `accept` 是 c-flow 起一次性子代理核验时用的判据文本;
 * `note` 是进入该阶段节点时随一次性提示下发的阶段文案(纯静态, 不做占位符替换)。
 */
export const STAGES: readonly ModeStageDecl[] = [
  {
    name: "目标",
    order: 1,
    readonly: true,
    accept: "目标与完成判据写清",
    note: "确定目标与完成判据：写清要达成什么、怎么判定完成。",
  },
  {
    name: "调研",
    order: 2,
    readonly: true,
    accept: "现状与可行方向汇总完成",
    note: "读现状与文档，汇总可行方向与约束。",
  },
  {
    name: "决策",
    order: 3,
    readonly: true,
    accept: "待定决策项已裁定",
    note: "列出待定项与备选，交用户裁定并写清结论。",
  },
  {
    name: "规划",
    order: 4,
    readonly: true,
    accept: "阶段与任务划分完成",
    note: "把已定决策补成整体方案与阶段顺序。",
  },
  {
    name: "任务",
    order: 5,
    readonly: false,
    accept: "任务清单拆到可机械验收",
    note: "把规划拆成可单独完成与机械验收的任务，各给验收命令。",
  },
  {
    name: "执行",
    order: 6,
    readonly: false,
    accept: "任务按清单逐个完成",
    note: "按任务清单逐项执行：改动、自检、跑验收命令。",
  },
  {
    name: "验收",
    order: 7,
    readonly: false,
    accept: "各任务验收命令通过",
    note: "逐项跑验收命令并复检判据，不过就回执行修。",
  },
  {
    name: "收尾",
    order: 8,
    readonly: false,
    accept: "文档同步与提交完成",
    note: "清理临时物、同步文档、按用户明确要求提交。",
  },
];

/** 空操作(缺面 / 登记失败时的卸载函数)。 */
const EMPTY = (): void => {};

/** 单次模式登记的簿记: 同一服务面上重复装配共用一个注销句柄。 */
interface Registration {
  readonly unregister: () => void;
  refs: number;
  disposed: boolean;
}

/** 同一 `cFlow` 服务面只登记一次; WeakMap 不阻留宿主对象。 */
const registrations = new WeakMap<object, Registration>();

/** 兜底告警出口: 写 stderr(宿主无 logger 时用)。 */
function stderrWarn(message: string): void {
  process.stderr.write(`[c-flow-pipeline8] warn: ${message}\n`);
}

/** 告警出口: 优先宿主 `ctx.logger(scope).info`, 否则写 stderr。 */
function pickWarn(ctx: unknown): (message: string) => void {
  if (ctx === null || typeof ctx !== "object") return stderrWarn;
  const loggerFactory = (ctx as Record<string, unknown>)["logger"];
  if (typeof loggerFactory !== "function") return stderrWarn;
  try {
    const logger = (loggerFactory as (scope: string) => unknown).call(
      ctx,
      "c-flow-pipeline8",
    );
    if (logger === null || typeof logger !== "object") return stderrWarn;
    const info = (logger as Record<string, unknown>)["info"];
    if (typeof info !== "function") return stderrWarn;
    return (message: string): void => {
      (info as (text: string) => void).call(logger, message);
    };
  } catch {
    return stderrWarn;
  }
}

/** 受保护读取 `cFlow` 服务面: 缺 `get`、抛错、空值或没有 `register` 都回 `undefined`。 */
function readFlowFace(ctx: unknown): FlowFace | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const get = (ctx as Record<string, unknown>)["get"];
  if (typeof get !== "function") return undefined;
  try {
    const value = (get as (service: string) => unknown).call(ctx, "cFlow");
    if (value === null || typeof value !== "object") return undefined;
    const face = value as Record<string, unknown>;
    return typeof face["register"] === "function"
      ? (value as FlowFace)
      : undefined;
  } catch {
    return undefined;
  }
}

/** 把 `register` 的返回值归一为幂等注销函数(非函数视为无需注销)。 */
function asUnregister(returned: unknown): () => void {
  if (typeof returned !== "function") return EMPTY;
  const unregister = returned as () => unknown;
  return (): void => {
    try {
      unregister();
    } catch {
      // 重复注销或 fiber 已失效: 不影响本包收尾
    }
  };
}

/** 把卸载动作登记到 `ctx.effect`(无 `effect` 或抛错时由调用方手调返回的 dispose)。 */
function attachEffect(ctx: unknown, dispose: () => void): void {
  if (ctx === null || typeof ctx !== "object") return;
  const effect = (ctx as Record<string, unknown>)["effect"];
  if (typeof effect !== "function") return;
  try {
    (effect as (execute: () => () => void) => unknown).call(
      ctx,
      (): (() => void) => dispose,
    );
  } catch {
    // 卸载钩子登记失败: 返回的 dispose 仍可用
  }
}

/** 造一份释放句柄: 引用计数归零才真正注销, 单份句柄重复调用幂等。 */
function makeRelease(face: object, record: Registration): () => void {
  let released = false;
  return (): void => {
    if (released) return;
    released = true;
    record.refs -= 1;
    if (record.refs > 0 || record.disposed) return;
    record.disposed = true;
    registrations.delete(face);
    record.unregister();
  };
}

/**
 * 挂载: 注册模式 `pipeline8`; 返回幂等卸载函数(有 `ctx.effect` 时同时挂到宿主纤维上)。
 *
 * 同一 `cFlow` 服务面重复装配只调用一次 `register`, 各次装配各持一个释放句柄:
 * 前者卸载后模式仍在, 最后一个句柄卸载才注销。`cFlow` 缺面只告警一次, 返回空卸载函数。
 */
export function apply(ctx: unknown): () => void {
  let warned = false;
  const warnOnce = (message: string): void => {
    if (warned) return;
    warned = true;
    pickWarn(ctx)(message);
  };
  const face = readFlowFace(ctx);
  if (face === undefined) {
    warnOnce(
      `cFlow 不可用, 模式 ${MODE_NAME} 未注册(阶段表留在本包, cFlow 就绪后重新装配即可)`,
    );
    return EMPTY;
  }
  const key: object = face;
  const existing = registrations.get(key);
  let release: () => void;
  if (existing !== undefined && !existing.disposed) {
    existing.refs += 1;
    release = makeRelease(key, existing);
  } else {
    let unregister: () => void;
    try {
      unregister = asUnregister(
        face.register({
          name: MODE_NAME,
          description: MODE_DESCRIPTION,
          stages: STAGES,
        }),
      );
    } catch (error) {
      warnOnce(`模式 ${MODE_NAME} 注册失败: ${String(error)}`);
      return EMPTY;
    }
    const record: Registration = { unregister, refs: 1, disposed: false };
    registrations.set(key, record);
    release = makeRelease(key, record);
  }
  attachEffect(ctx, release);
  return release;
}
