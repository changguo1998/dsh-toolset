/**
 * c-guide 插件入口(DSH bundle 接入面)。
 *
 * 职责: 声明 bundle 条目与服务面 `cGuide`, 装配服务面、配置段规则、`guide` 命令、cCascade 订阅
 * 与卸载钩子; 再导出公共类型面供消费方 `import type`。
 * 边界: 不 import 依赖包源码(一律 `ctx.get` 加结构类型), 装配期异常只告警, 不掀翻宿主启动;
 *   不新增服务方法、模型工具与 slash 命令。
 * 文件划分: 类型在 c-guide/src/types.ts, 规则表在 rules.ts, 匹配在 match.ts, 去重与频控在
 *   dedupe.ts, 投递在 deliver.ts, 订阅在 subscribe.ts, 命令在 command.ts, 主循环在 engine.ts。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1 / 5.0.3 / 5.11;
 *   功能边界见 `docs/new-generation/PACKAGES.md` 第 11 节。
 */

import { registerGuideCommand } from "./command.ts";
import { GuideEngine } from "./engine.ts";
import { createWarnOnce, describeError } from "./faces.ts";
import { resolveConfig } from "./types.ts";
import type { CGuide, GuideConfig } from "./types.ts";

export type {
  CGuide,
  GuideConfig,
  GuideDelivery,
  GuideHandle,
  GuideNode,
  GuideRuleInput,
  GuideRuleView,
  ResolvedGuideConfig,
} from "./types.ts";
export {
  CONFIG_SOURCE,
  DEFAULT_DELIVERY,
  DEFAULT_MAX_MATCHES,
  DEFAULT_MAX_RULES,
  DEFAULT_SOURCE,
  DEFAULT_TEXT_MAX_CHARS,
  DEFAULT_TIMES_PER_TURN,
  GUIDE_DELIVERIES,
  GUIDE_NODES,
  RETAIN_OWNER,
  resolveConfig,
} from "./types.ts";
export { GuideRuleError } from "./rules.ts";
export { NODE_EVENTS } from "./subscribe.ts";

/** bundle 条目 id(与 cordis.patch.yml / profile 层一致)。 */
export const name = "c-guide";

/** 服务面挂载声明: 其他包经 `ctx.get("cGuide")` 取用。 */
export const provide = ["cGuide"];

/**
 * 依赖声明（cordis `inject` = 服务名数组, 全部就绪才激活）: 投递两条路一条要 `agents`
 * （一次性投递）一条要 `cMemory`（保持位投递）, 规则来源是 `cCascade` 的回合通知,
 * `guide` 命令经 `cCommand` 登记; 四者都缺不得, 故声明式等待而不是装配期降级。
 */
export const inject = ["agents", "cCascade", "cMemory", "cCommand"];

/** 装配上下文里能用的宿主能力面(`ctx` 的结构化视图)。 */
interface PluginContextLike {
  provide?: (name: string, value: unknown) => unknown;
  effect?: (execute: () => () => void) => unknown;
}

/** 挂载: 服务面 + 配置规则 + `guide` 命令 + 订阅; 返回幂等卸载函数。 */
export function apply(ctx: unknown, config?: GuideConfig): () => void {
  const warn = createWarnOnce();
  if (ctx === null || typeof ctx !== "object") {
    process.stderr.write(
      "[c-guide] warn: ctx 无 provide, 服务面 cGuide 未注册\n",
    );
    return () => {};
  }
  const core = ctx as PluginContextLike;
  const record = ctx as Record<string, unknown>;
  const engine = new GuideEngine({
    ctx,
    config: resolveConfig(config),
    warn,
  });

  // 1) 服务面挂载: cordis `provide` 优先, 极简 ctx 退回直接属性挂载。
  if (typeof core.provide === "function") {
    try {
      core.provide.call(ctx, "cGuide", engine as CGuide);
    } catch (error) {
      warn("provide", `服务面注册失败: ${describeError(error)}`);
    }
  } else {
    try {
      record["cGuide"] = engine;
    } catch (error) {
      warn("provide", `服务面注册失败: ${describeError(error)}`);
    }
  }

  // 2) 配置段规则入表(来源固定 config), 随后按用到的节点装配订阅。
  engine.loadConfigRules(config?.rules ?? []);

  // 3) `guide` 命令登记(缺面只告警一次)。
  const stopCommand = registerGuideCommand({
    ctx,
    list: () => engine.list(),
    warn,
  });

  // 4) 卸载: 摘命令、摘订阅、清频控表与保持位; 重复调用幂等。
  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    try {
      stopCommand();
    } catch {
      /* 命令注销失败不影响其余清理 */
    }
    engine.dispose();
  };

  if (typeof core.effect === "function") {
    try {
      core.effect.call(ctx, () => () => dispose());
    } catch (error) {
      warn("effect", `卸载钩子登记失败: ${describeError(error)}`);
    }
  } else {
    warn("effect", "ctx.effect 不可用, 卸载钩子未登记");
  }
  return dispose;
}
