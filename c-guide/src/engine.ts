/**
 * c-guide 的判定主循环与服务面实现: 事件到规则的判定、去重、频控与投递串联。
 *
 * 职责: 实现 `cGuide.register` / `cGuide.list`, 装载配置段规则, 按节点取规则并逐条判定,
 * 命中后交投递段; 一处装配事件处理器、去重判定器与订阅装配。
 * 边界: 不订阅宿主事件(在 c-guide/src/subscribe.ts)、不抽文本(在 match.ts)、不投递(在 deliver.ts)。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1 的 c-guide 段与 5.11。
 */

import type { CascadeEventName, CCascade } from "@dsh-toolset/c-cascade";

import { DeliveryGate, sessionIdOf, turnOf } from "./dedupe.ts";
import { Deliverer } from "./deliver.ts";
import type { HostAgentsLike, MemoryFaceLike } from "./deliver.ts";
import { describeError, readService } from "./faces.ts";
import type { WarnOnce } from "./faces.ts";
import { payloadText, ruleMatches } from "./match.ts";
import { RuleTable } from "./rules.ts";
import { GuideSubscriptions } from "./subscribe.ts";
import { CONFIG_SOURCE, DEFAULT_SOURCE } from "./types.ts";
import type {
  CGuide,
  GuideHandle,
  GuideNode,
  GuideRuleInput,
  GuideRuleView,
  ResolvedGuideConfig,
} from "./types.ts";

/** 判定主循环的装配入参。 */
export interface EngineOptions {
  readonly ctx: unknown;
  readonly config: ResolvedGuideConfig;
  readonly warn: WarnOnce;
}

/** 服务面 + 判定主循环。 */
export class GuideEngine implements CGuide {
  readonly #table: RuleTable;
  readonly #gate = new DeliveryGate();
  readonly #deliverer: Deliverer;
  readonly #subscriptions: GuideSubscriptions;
  readonly #warn: WarnOnce;

  constructor(options: EngineOptions) {
    const { ctx, config, warn } = options;
    this.#warn = warn;
    this.#table = new RuleTable({ config, warn });
    const cascade = readService<CCascade>(ctx, "cCascade");
    const agents = readService<HostAgentsLike>(ctx, "agents");
    const memory = readService<MemoryFaceLike>(ctx, "cMemory");
    this.#deliverer = new Deliverer({
      agents,
      memory,
      textMaxChars: config.textMaxChars,
      warn,
    });
    this.#subscriptions = new GuideSubscriptions(
      cascade,
      (node, event, args) => this.#handle(node, event, args),
      warn,
      ctx,
    );
    // 缺面只告警一次, 服务面照常挂出(PLAN.md 第 5 节第 1 与第 2 条)
    if (cascade === undefined) {
      warn("cascade", 'ctx.get("cCascade") 不可用, 本包未订阅事件, 判定不生效');
    }
    if (agents === undefined) {
      warn("agents-missing", 'ctx.get("agents") 不可用, 一次性投递不可用');
    }
    if (memory === undefined) {
      warn("memory-missing", 'ctx.get("cMemory") 不可用, 保持位投递不可用');
    }
  }

  /** 登记一条规则; 非法规则抛 `GuideRuleError`。 */
  register(rule: GuideRuleInput): GuideHandle {
    return this.#register(rule, rule.source ?? DEFAULT_SOURCE);
  }

  /** 装载配置段规则: 来源固定写 `config`, 单条非法只告警并跳过。 */
  loadConfigRules(rules: readonly GuideRuleInput[]): void {
    for (const rule of rules) {
      try {
        this.#register(rule, CONFIG_SOURCE);
      } catch (error) {
        this.#warn(
          `config:${String(rule?.id)}`,
          `配置段规则未入表, 已跳过: ${describeError(error)}`,
        );
      }
    }
  }

  /** 只读列出已登记规则。 */
  list(): readonly GuideRuleView[] {
    return this.#table.list();
  }

  /** 当前规则条数(观测面, 用例用)。 */
  get size(): number {
    return this.#table.size;
  }

  /** 卸载: 摘订阅、清频控表与保持位(幂等)。 */
  dispose(): void {
    this.#subscriptions.dispose();
    this.#gate.clear();
    this.#deliverer.clear();
    this.#table.clear();
  }

  /** 登记实现: 落表 → 刷新订阅 → 回幂等句柄。 */
  #register(rule: GuideRuleInput, source: string): GuideHandle {
    const normalized = this.#table.register(rule, source);
    this.#subscriptions.refresh(this.#table.usedNodes());
    return {
      id: normalized.id,
      dispose: () => {
        this.#release(normalized.id);
      },
    };
  }

  /** 注销实现: 摘表 → 清该规则的频控记录与保持位条目 → 刷新订阅。 */
  #release(id: string): void {
    if (!this.#table.remove(id)) return;
    this.#gate.forget(id);
    this.#deliverer.release(id);
    this.#subscriptions.refresh(this.#table.usedNodes());
  }

  /** 判定主循环: 取会话 id 与回合号 → 抽文本 → 逐条规则判定与投递。 */
  #handle(
    node: GuideNode,
    event: CascadeEventName,
    args: readonly unknown[],
  ): void {
    const session = args[0];
    const payload = args.length > 1 ? args[1] : undefined;
    const data = payloadData(payload);
    const sessionId = sessionIdOf(session) ?? sessionIdOf(data);
    const turn = turnOf(data) ?? turnOf(payload);
    this.#gate.observeTurn(sessionId ?? "", turn);

    const text = payloadText(node, data);
    if (text === undefined) {
      this.#warn(
        `payload:${node}`,
        `节点 ${node} 在事件 ${event} 上取不到文本载荷, 本次不判定`,
      );
      return;
    }

    for (const rule of this.#table.rulesFor(node)) {
      try {
        if (node !== "boundary" && !ruleMatches(rule.match, text)) continue;
        if (!this.#gate.shouldDeliver(rule, sessionId ?? "")) continue;
        if (rule.delivery === "retain") {
          this.#deliverer.retain(rule.id, rule.text);
          continue;
        }
        this.#deliverer.deliverOnce({
          ruleId: rule.id,
          delivery: rule.delivery,
          text: rule.text,
          sessionId,
        });
      } catch (error) {
        // 一条规则抛错不影响同事件的其余规则(PLAN.md 第 2 节「订阅生命周期」第 3 条)
        this.#warn(
          `rule:${rule.id}`,
          `规则 ${rule.id} 判定或投递异常, 已隔离: ${describeError(error)}`,
        );
      }
    }
  }
}

/** 取会话事件载荷的主体: `session/event` 通知的 `data`, 否则载荷原样。 */
function payloadData(payload: unknown): unknown {
  if (payload === null || typeof payload !== "object") return payload;
  const record = payload as Record<string, unknown>;
  return record["data"] ?? record["payload"] ?? payload;
}
