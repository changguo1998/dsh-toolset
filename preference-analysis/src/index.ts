/**
 * preference-analysis 插件入口（DSH bundle 接入面）。
 *
 * 职责: 批次 7 只建骨架, 只声明 bundle 条目; 按 `PACKAGES.md` 第 20 节的完整目标态,
 *   实现期将订阅 `user/message`、在后台起一次性子代理分析偏好、结果落 c-memory 候选待审。
 * 边界: 本分支不订阅事件、不注册 `preference` 命令、不写任何记忆; 不 import 其它包源码。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.20。
 */

/** bundle 条目 id（与 cordis.patch.yml / profile 层一致）。 */
export const name = "preference-analysis";

/** 骨架期没有服务面与工具面；装配即登记条目，卸载幂等。 */
export function apply(_ctx: unknown): () => void {
  return (): void => {};
}
