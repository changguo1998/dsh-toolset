// TUI/src/app/adapter/host-policy.ts — 审批策略写路径与权限预设目录的结构面
//
// 两个宿主面：
//   - `ctx.get("approval")`：`setPolicy(agent, policy)`（`ask` / `never`），是 `approval/policy`
//     会话事件的产生源——写成功即回读状态字段（7b-1 已接 `approval-policy`）；
//   - `ctx.get("permissionPresets")`：`catalog()` 给可选预设（value/name/description），
//     `current(session)` 给当前值。写路径仍由宿主 `/permission <name>` 命令承担（本包只转发）。
// 形状见 `docs/host/DSH-CTX-API.md` §3 与 `packages/interaction/permission-presets/src/types.ts`。

/** 审批策略两态（宿主规范值）。 */
export type ApprovalPolicyValue = "ask" | "never";

/** `ctx.approval` 结构面（只取 setPolicy）。 */
interface ApprovalServiceFace {
  setPolicy?: (agent: unknown, policy: ApprovalPolicyValue) => unknown;
}

/**
 * 写审批策略：`ctx.approval.setPolicy(agent, policy)`。
 *
 * 服务未挂载 / 形状不符 / agent 缺失一律抛错（调用方提示「审批策略服务不可用」）；
 * 宿主写入失败原样抛出（提示里带原因）。
 */
export async function setApprovalPolicy(
  service: unknown,
  agent: unknown,
  policy: ApprovalPolicyValue,
): Promise<void> {
  if (service === null || typeof service !== "object") {
    throw new Error("审批策略服务不可用");
  }
  const face = service as ApprovalServiceFace;
  if (
    typeof face.setPolicy !== "function" ||
    agent === undefined ||
    agent === null
  ) {
    throw new Error("审批策略服务不可用");
  }
  await Promise.resolve(face.setPolicy(agent, policy));
}

/** 权限预设一项（状态面板的选项值 + 展示名 + 说明）。 */
export interface PermissionPresetOption {
  id: string;
  label?: string | undefined;
  desc?: string | undefined;
}

/** 权限预设目录读数。 */
export interface PermissionCatalogRead {
  /** 当前预设名（读不到为空串） */
  current: string;
  options: PermissionPresetOption[];
}

/** `ctx.permissionPresets` 结构面（catalog 是 rc 的正规读面，names/presets 作兜底）。 */
interface PermissionPresetsFace {
  catalog?: () => unknown;
  current?: (session: unknown) => unknown;
  names?: readonly unknown[];
  presets?: Record<string, { name?: unknown; description?: unknown }>;
}

/** 读当前预设：服务提供 `current(session)` 才读，任何异常都降级为空串。 */
function readCurrentPreset(
  face: PermissionPresetsFace,
  session: unknown,
): string {
  if (typeof face.current !== "function" || session === undefined) return "";
  try {
    const value = face.current(session);
    return typeof value === "string" ? value : "";
  } catch {
    return "";
  }
}

/** `catalog()` 回执 → 选项列表（形状不符回空数组）。 */
function optionsOfCatalog(raw: unknown): PermissionPresetOption[] {
  if (raw === null || typeof raw !== "object") return [];
  const list = (raw as { options?: unknown }).options;
  if (!Array.isArray(list)) return [];
  const out: PermissionPresetOption[] = [];
  for (const entry of list as unknown[]) {
    if (entry === null || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const value = record["value"];
    if (typeof value !== "string" || value === "") continue;
    out.push({
      id: value,
      ...(typeof record["name"] === "string" && record["name"] !== ""
        ? { label: record["name"] }
        : {}),
      ...(typeof record["description"] === "string" &&
      record["description"] !== ""
        ? { desc: record["description"] }
        : {}),
    });
  }
  return out;
}

/** `names` + `presets` 兜底读法（宿主旧版只暴露这两项时用）。 */
function optionsOfNames(face: PermissionPresetsFace): PermissionPresetOption[] {
  const names = face.names ?? [];
  const out: PermissionPresetOption[] = [];
  for (const entry of names) {
    if (typeof entry !== "string" || entry === "") continue;
    const spec = face.presets?.[entry];
    out.push({
      id: entry,
      ...(typeof spec?.name === "string" && spec.name !== ""
        ? { label: spec.name }
        : {}),
      ...(typeof spec?.description === "string" && spec.description !== ""
        ? { desc: spec.description }
        : {}),
    });
  }
  return out;
}

/**
 * 读权限预设目录：`catalog()` 优先，缺它退 `names` + `presets`；当前值用 `current(session)`。
 * 服务未挂载 → undefined（命令据此告警且不打开空面板）。
 */
export function readPermissionCatalog(
  service: unknown,
  session: unknown,
): PermissionCatalogRead | undefined {
  if (service === null || typeof service !== "object") return undefined;
  const face = service as PermissionPresetsFace;
  let options: PermissionPresetOption[] = [];
  if (typeof face.catalog === "function") {
    try {
      options = optionsOfCatalog(face.catalog());
    } catch {
      options = [];
    }
  }
  if (options.length === 0) options = optionsOfNames(face);
  if (options.length === 0) return undefined;
  return { current: readCurrentPreset(face, session), options };
}
