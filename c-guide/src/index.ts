/**
 * c-guide 插件入口(DSH bundle 接入面)。
 *
 * 职责: 声明 bundle 条目与服务面 `cGuide`, 装配服务面、配置段规则、`guide` 命令、cCascade 订阅
 * 与卸载钩子; 再导出公共类型面供消费方 `import type`。
 * 边界: 不 import 依赖包源码(一律 `ctx.get` 加结构类型), 装配期异常只告警, 不掀翻宿主启动;
 *   不新增服务方法、模型工具与 slash 命令。
 * 文件划分: 类型在 c-guide/src/types.ts, 规则表在 rules.ts, 匹配在 match.ts, 去重与频控在
 *   dedupe.ts, 投递在 deliver.ts, 订阅在 subscribe.ts, 命令在 command.ts, 主循环在 engine.ts,
 *   术语检查在 term-check.ts。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1 / 5.0.3 / 5.11;
 *   功能边界见 `docs/new-generation/PACKAGES.md` 第 11 节。
 */

import type { CCascade } from "@dsh-toolset/c-cascade";

import { registerGuideCommand } from "./command.ts";
import { Deliverer } from "./deliver.ts";
import type { HostAgentsLike, MemoryFaceLike } from "./deliver.ts";
import { GuideEngine } from "./engine.ts";
import { createWarnOnce, describeError, readService } from "./faces.ts";
import {
  GLOSSARY_SECTION_NAME,
  GLOSSARY_SECTION_ORDER,
  renderGlossarySection,
  TERM_CHECK_RULE_ID,
  TermChecker,
} from "./term-check.ts";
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
  ResolvedTermCheckConfig,
  ResolvedGuideConfig,
  TermCheckConfig,
} from "./types.ts";
export {
  CONFIG_SOURCE,
  DEFAULT_DELIVERY,
  DEFAULT_MAX_MATCHES,
  DEFAULT_MAX_RULES,
  DEFAULT_SOURCE,
  DEFAULT_TERM_DEDUPE_IN_RECORD,
  DEFAULT_TERM_MAX_HITS,
  DEFAULT_TEXT_MAX_CHARS,
  DEFAULT_TIMES_PER_TURN,
  GUIDE_DELIVERIES,
  GUIDE_NODES,
  RETAIN_OWNER,
  resolveConfig,
  resolveTermCheckConfig,
} from "./types.ts";
export { GuideRuleError } from "./rules.ts";
export { NODE_EVENTS } from "./subscribe.ts";
export {
  GLOSSARY_SECTION_NAME,
  GLOSSARY_SECTION_ORDER,
  renderGlossarySection,
  TERM_CHECK_RULE_ID,
  TERM_FEEDBACK_SUMMARY,
} from "./term-check.ts";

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

/** 宿主 `systemPrompt` 面的结构视图（静态术语表段注册用）。 */
interface SystemPromptFace {
  section?(section: {
    readonly name: string;
    readonly order: number;
    readonly text: string;
    readonly interpolate?: boolean;
  }): () => void;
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
  const resolved = resolveConfig(config, (message) => warn(message, message));
  const engine = new GuideEngine({
    ctx,
    config: resolved,
    warn,
  });
  const deliverer = new Deliverer({
    agents: readService<HostAgentsLike>(ctx, "agents"),
    memory: readService<MemoryFaceLike>(ctx, "cMemory"),
    textMaxChars: resolved.textMaxChars,
    warn,
  });
  const termChecker = new TermChecker({
    config: resolved.termCheck,
    warn,
    onFeedback: (feedback) => {
      deliverer.deliverOnce({
        ruleId: TERM_CHECK_RULE_ID,
        delivery: "followup",
        text: feedback.text,
        sessionId: feedback.sessionId,
      });
    },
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

  // 4) 术语检查订阅: assistant/message 累积整回合正文, turn/end 结算; 命中经 Deliverer
  //    followup 注入（延后一拍，避开宿主 append 重入守卫）。
  const termStops: Array<() => void> = [];
  const cascade = readService<CCascade>(ctx, "cCascade");
  if (cascade === undefined || typeof cascade.subscribe !== "function") {
    warn("term-cascade", "cCascade 不可用，术语检查不生效");
  } else {
    try {
      termStops.push(
        cascade.subscribe(
          "assistant/message",
          "notify",
          (...args: unknown[]) => termChecker.observeAssistant(args),
          { ctx },
        ),
      );
    } catch (error) {
      warn(
        "term-subscribe",
        `术语检查订阅 assistant/message 失败：${describeError(error)}`,
      );
    }
    try {
      termStops.push(
        cascade.subscribe(
          "turn/end",
          "notify",
          (...args: unknown[]) => termChecker.settleTurn(args),
          { ctx },
        ),
      );
    } catch (error) {
      warn(
        "term-subscribe",
        `术语检查订阅 turn/end 失败：${describeError(error)}`,
      );
    }
  }

  // 5) 静态术语表段: 经宿主 systemPrompt.section 注册（缺面只告警一次，判定与注入照常）。
  const sectionStops: Array<() => void> = [];
  const systemPrompt = readService<SystemPromptFace>(ctx, "systemPrompt");
  if (
    systemPrompt === undefined ||
    typeof systemPrompt.section !== "function"
  ) {
    warn(
      "term-system-prompt",
      "systemPrompt 不可用，术语表静态段未注册（术语检查仍生效）",
    );
  } else {
    try {
      const stopSection = systemPrompt.section({
        name: GLOSSARY_SECTION_NAME,
        order: GLOSSARY_SECTION_ORDER,
        text: renderGlossarySection(),
        interpolate: false,
      });
      if (typeof stopSection === "function") sectionStops.push(stopSection);
    } catch (error) {
      warn(
        "term-glossary-section",
        `术语表静态段注册失败：${describeError(error)}`,
      );
    }
  }

  // 6) 卸载: 摘命令、摘订阅、摘静态段、清术语检查状态、清频控表与保持位; 重复调用幂等。
  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    try {
      stopCommand();
    } catch {
      /* 命令注销失败不影响其余清理 */
    }
    for (const stop of sectionStops.splice(0)) {
      try {
        stop();
      } catch {
        /* 静态段已随宿主释放或重复注销 */
      }
    }
    for (const stop of termStops.splice(0)) {
      try {
        stop();
      } catch {
        /* 订阅已随 ctx 释放或重复注销 */
      }
    }
    termChecker.dispose();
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
