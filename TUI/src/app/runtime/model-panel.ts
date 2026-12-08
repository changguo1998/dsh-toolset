// TUI/src/app/runtime/model-panel.ts — 模型选择面板（三列 provider / model / effort）
//
// 打开：读宿主模型目录（`llm` + `Agent.model.current()`）→ 构面板初始态 → 异步补思考等级列；
// 目录读不到（服务未挂载 / 无模型）只告警不开空面板。
// 键位：`↑/↓` 移焦点、`←/→` 或 `Tab` 切列、`空格` 预选（星号）、`Enter` 提交、`Esc` 两段语义
// （先清本列筛选词，再按一次才关面板）；可打印字符与 `Backspace` 编辑**当前焦点列**的筛选词
// （effort 列不筛）。可见列表与排序复用 `app/picker-filter.ts`（渲染、reducer、提交取值为同一来源）。
// 提交走宿主 `Agent.model.select({provider, model, reasoningEffort?})`，成功后回显状态行与 notice。

import type { KeyEvent } from "../../renderer/index.ts";
import type {
  ModelCatalog,
  ModelReasoning,
  ModelSelection,
} from "../adapter/types/model.ts";
import { thinkingSuffix } from "../adapter/host-model.ts";
import type { NoticeTone } from "../adapter/types.ts";
import { modelLabel } from "../layout/status-line.ts";
import {
  pickerFilterColumn,
  pickerFilterInput,
  pickerFilterText,
  pickerFocusedValues,
} from "../picker-filter.ts";
import type { AppState, PickerState } from "../state.ts";
import type { StateAction } from "../state.ts";

/** 面板初始构建结果：`ok: false` = 无可用模型（调用方告警后不打开）。 */
export type PickerInit = { ok: false } | { ok: true; picker: PickerState };

/**
 * 由模型目录构建选择面板初始状态（纯函数）：
 * provider 列去重（当前 provider 恒首位，可能不在目录里）、每 provider 的模型列去重
 * （当前模型恒首位）、model 列初始 = 首位 provider 的模型列表；初始选中 = 当前生效值
 * （打开面板直接 Enter 不改模型）。
 */
export function buildPickerInit(catalog: ModelCatalog): PickerInit {
  const current = catalog.current;
  const providers: string[] = [];
  const pushProvider = (provider: string | undefined): void => {
    if (
      provider !== undefined &&
      provider !== "" &&
      !providers.includes(provider)
    ) {
      providers.push(provider);
    }
  };
  pushProvider(current?.provider);
  for (const entry of catalog.providers) pushProvider(entry.provider);
  for (const entry of catalog.models) pushProvider(entry.provider);

  const providerModels: Record<string, string[]> = {};
  const pushModel = (
    provider: string | undefined,
    id: string | undefined,
  ): void => {
    if (
      provider === undefined ||
      provider === "" ||
      id === undefined ||
      id === ""
    ) {
      return;
    }
    const list = providerModels[provider] ?? (providerModels[provider] = []);
    if (!list.includes(id)) list.push(id);
  };
  pushModel(current?.provider, current?.model);
  for (const entry of catalog.models) pushModel(entry.provider, entry.id);

  const first = providers[0];
  const models = first === undefined ? [] : (providerModels[first] ?? []);
  if (models.length === 0) return { ok: false };
  return {
    ok: true,
    picker: {
      providers,
      providerIndex: 0,
      providerModels,
      models,
      modelIndex: 0,
      efforts: [],
      effortIndex: 0,
      phase: 0,
      selectedProvider: current?.provider,
      selectedModel: current?.model,
      selectedEffort: current?.reasoningEffort,
      ...(current === undefined ||
      current.provider === undefined ||
      current.model === undefined
        ? {}
        : {
            current: {
              provider: current.provider,
              model: current.model,
              ...(current.reasoningEffort === undefined
                ? {}
                : { reasoningEffort: current.reasoningEffort }),
            },
          }),
    },
  };
}

/**
 * 思考等级加载后的预设高亮索引：当前生效模型自带等级时预设同等级，否则按 provider 默认
 * 等级（`defaultEffort`）预设，两者皆无取第一项——面板高亮与实际生效值一致。
 */
export function pickerEffortIndex(
  picker: PickerState,
  model: string,
  provider: string | undefined,
  efforts: { id: string; name: string }[] | undefined,
  defaultEffort?: string | undefined,
): number {
  const onCurrent =
    picker.current !== undefined &&
    picker.current.model === model &&
    picker.current.provider === (provider ?? "");
  const want =
    onCurrent && picker.current?.reasoningEffort !== undefined
      ? picker.current.reasoningEffort
      : defaultEffort;
  const index =
    want === undefined ? -1 : (efforts?.findIndex((e) => e.id === want) ?? -1);
  return index >= 0 ? index : 0;
}

/**
 * 解析面板各列选中值（星号所指，回退**焦点行**，按可见列表取下标）为待应用的 ModelSelection；
 * provider/model 缺失回 undefined（只关面板不切换）；无等级可选时不带 `reasoningEffort`。
 */
export function resolvePickerSelection(
  picker: PickerState,
): ModelSelection | undefined {
  const focused = pickerFocusedValues(picker);
  const provider = picker.selectedProvider ?? focused.provider;
  const model = picker.selectedModel ?? focused.model;
  if (provider === undefined || model === undefined) return undefined;
  const effort = picker.selectedEffort
    ? picker.efforts.find((entry) => entry.id === picker.selectedEffort)
    : picker.efforts[picker.effortIndex];
  return {
    provider,
    model,
    ...(effort === undefined ? {} : { reasoningEffort: effort.id }),
  };
}

/** 模型切换决策：与当前完全相同 → `same`；否则给出待应用的 selection（沿用当前等级）。 */
export type ModelSwitchPlan =
  { same: true } | { same: false; selection: ModelSelection };

export function planModelSwitch(
  selection: ModelSelection,
  current: ModelSelection | undefined,
): ModelSwitchPlan {
  const effort = selection.reasoningEffort ?? current?.reasoningEffort;
  if (
    current !== undefined &&
    current.provider === selection.provider &&
    current.model === selection.model &&
    (current.reasoningEffort ?? "") === (effort ?? "")
  ) {
    return { same: true };
  }
  return {
    same: false,
    selection: {
      ...selection,
      ...(effort === undefined ? {} : { reasoningEffort: effort }),
    },
  };
}

/** 模型面板的副作用出口（App 注入）。 */
export interface ModelPanelHost {
  getState(): AppState;
  dispatch(action: StateAction): void;
  /** 读模型目录（`llm` + `Agent.model.current()`；不抛错） */
  readCatalog(): Promise<ModelCatalog>;
  /** 读精确路由的推理元数据（不抛错） */
  readReasoning(
    provider: string,
    model: string,
  ): Promise<ModelReasoning | undefined>;
  /** 宿主 `Agent.model.select`；不可用或写入失败抛错 */
  selectModel(selection: ModelSelection): void;
  /** 当前活跃会话 id（model-selection 落库 key） */
  sessionId(): string;
  notice(text: string, tone?: NoticeTone): void;
  warnOnce(key: string, message: string): void;
}

/**
 * 打开模型选择面板：目录为空（llm 未挂载 / 无 adapter）只告警一次，不开空面板。
 * @param phase 焦点列（`/provider` 0 / `/model` 1 / `/effort` 2）
 */
export async function openModelPicker(
  host: ModelPanelHost,
  phase: 0 | 1 | 2 = 1,
): Promise<void> {
  let catalog: ModelCatalog;
  try {
    catalog = await host.readCatalog();
  } catch {
    const message = "模型目录读取失败（llm 服务不可用），/model 面板未打开";
    host.warnOnce("model-catalog-failed", message);
    host.notice(message, "warn");
    return;
  }
  const init = buildPickerInit(catalog);
  if (!init.ok) {
    const message =
      "没有可用模型（llm 服务未挂载或没有 adapter 注册），/model 面板未打开";
    host.warnOnce("model-catalog-empty", message);
    host.notice(message, "warn");
    return;
  }
  host.dispatch({ type: "picker-open", picker: { ...init.picker, phase } });
  await reloadPickerEfforts(host);
}

/** 按选中（星号）模型异步加载思考等级列；面板关闭 / 选中变化时丢弃旧回执。 */
export async function reloadPickerEfforts(host: ModelPanelHost): Promise<void> {
  const picker = host.getState().picker;
  if (picker === null) return;
  const focused = pickerFocusedValues(picker);
  // 等级列表跟随星号（选中）模型，不随 > 焦点变化；未选中回退焦点行
  const model = picker.selectedModel ?? focused.model;
  const provider = picker.selectedProvider ?? focused.provider;
  if (model === undefined) return;
  const meta = await host.readReasoning(provider ?? "", model);
  const current = host.getState().picker;
  if (current === null) return;
  const currentFocused = pickerFocusedValues(current);
  if (
    (current.selectedModel ?? currentFocused.model) !== model ||
    (current.selectedProvider ?? currentFocused.provider) !== provider
  ) {
    return;
  }
  host.dispatch({
    type: "picker-efforts",
    efforts: meta?.efforts ?? [],
    effortIndex: pickerEffortIndex(
      current,
      model,
      provider,
      meta?.efforts,
      meta?.defaultEffort,
    ),
  });
}

/**
 * 提交面板：取各列选中值 → 关面板 → 宿主 `Agent.model.select` → 状态行取值与 notice 回显。
 * 与当前模型完全相同只提示 already on，不调宿主。
 */
export async function confirmModelPicker(host: ModelPanelHost): Promise<void> {
  const picker = host.getState().picker;
  if (picker === null) return;
  const selection = resolvePickerSelection(picker);
  host.dispatch({ type: "picker-close" });
  if (selection === undefined) return;
  const plan = planModelSwitch(selection, picker.current);
  if (plan.same) {
    host.notice(`already on current model ${modelLabel(selection)}`, "info");
    return;
  }
  try {
    host.selectModel(plan.selection);
  } catch (error) {
    host.notice(
      `模型切换失败：${String(error instanceof Error ? error.message : error)}`,
      "error",
    );
    return;
  }
  const reasoning = await host.readReasoning(
    plan.selection.provider,
    plan.selection.model,
  );
  const thinking = thinkingSuffix(reasoning, plan.selection.reasoningEffort);
  host.dispatch({
    type: "status",
    status: {
      model: modelLabel(plan.selection),
      modelThinking: thinking,
    },
  });
  host.dispatch({
    type: "model-selection",
    sessionId: host.sessionId(),
    provider: plan.selection.provider,
    model: plan.selection.model,
    ...(plan.selection.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: plan.selection.reasoningEffort }),
  });
  host.notice(`current model -> ${modelLabel(plan.selection)}`, "success");
}

/** 关闭面板：清空筛选态并复位输入模式（Esc 第二段 / 提交后的收尾）。 */
function closePicker(host: ModelPanelHost): void {
  host.dispatch({ type: "picker-close" });
  host.dispatch({ type: "input-mode", mode: "steer" });
}

/** 模型面板按键入口（面板打开时由 `runtime/keys.ts` 分派进来）。 */
export function handlePickerKey(key: KeyEvent, host: ModelPanelHost): void {
  const picker = host.getState().picker;
  if (picker === null) return;
  switch (key.name) {
    case "up":
      host.dispatch({ type: "picker-move", delta: -1 });
      return;
    case "down":
      host.dispatch({ type: "picker-move", delta: 1 });
      return;
    case " ":
    case "space": {
      const phase = picker.phase;
      host.dispatch({ type: "picker-select" });
      // provider / model 列星号移动后重载等级列表（effort 列选择不改列表）
      if (phase === 0 || phase === 1) void reloadPickerEfforts(host);
      return;
    }
    case "tab":
      host.dispatch({ type: "picker-tab" });
      return;
    case "left":
      host.dispatch({ type: "picker-phase", delta: -1 });
      return;
    case "right":
      host.dispatch({ type: "picker-phase", delta: 1 });
      return;
    case "enter":
      void confirmModelPicker(host);
      return;
    case "escape":
      // 两段语义：本列有筛选词只清词（再按一次才关面板）
      if (pickerFilterText(picker) !== "") {
        host.dispatch({ type: "picker-filter", text: "" });
        return;
      }
      closePicker(host);
      return;
    default: {
      // 可打印字符 / Backspace：编辑当前焦点列的筛选词（effort 列不筛，键被吞）
      if (pickerFilterColumn(picker.phase) === null) return;
      const text = pickerFilterInput(
        pickerFilterText(picker),
        key.name,
        key.ctrl,
      );
      if (text !== null) host.dispatch({ type: "picker-filter", text });
      return;
    }
  }
}
