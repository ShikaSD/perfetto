// Copyright (C) 2026 The Android Open Source Project
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//      http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

// ============================================================================
// Proto Enum & Raw SQL Row Models (matching compose_profiler_data.proto)
// ============================================================================

export type ComposePassKind =
  | 'COMPOSE_PASS_UNSPECIFIED'
  | 'COMPOSE_PASS_RECOMPOSE'
  | 'COMPOSE_PASS_PAUSABLE_RECOMPOSE'
  | 'COMPOSE_PASS_APPLY'
  | 'COMPOSE_PASS_APPLY_LATE'
  | 'COMPOSE_PASS_PAUSED_APPLY'
  | 'COMPOSE_PASS_RECORD_CHANGES'
  | 'COMPOSE_PASS_DEACTIVATE'
  | 'COMPOSE_PASS_MEASURE'
  | 'COMPOSE_PASS_LOOKAHEAD_MEASURE'
  | 'COMPOSE_PASS_LAYOUT'
  | 'COMPOSE_PASS_LOOKAHEAD_LAYOUT'
  | 'COMPOSE_PASS_LAYER_PARAMS'
  | 'COMPOSE_PASS_DRAW';

export type ComposeGroupStatus =
  | 'GROUP_STATUS_UNSPECIFIED'
  | 'GROUP_STATUS_RECOMPOSED'
  | 'GROUP_STATUS_RECOMPOSED_PROVIDERS'
  | 'GROUP_STATUS_INVALIDATED'
  | 'GROUP_STATUS_SKIPPED'
  | 'GROUP_STATUS_CONDITIONALLY_SKIPPED'
  | 'GROUP_STATUS_PAUSED'
  | 'GROUP_STATUS_ADDED';

export type ComposeApplyOpKind =
  | 'APPLY_OP_UNSPECIFIED'
  | 'APPLY_OP_INSERT_NODE'
  | 'APPLY_OP_ATTACH_NODE'
  | 'APPLY_OP_UPDATE_NODE'
  | 'APPLY_OP_REMOVE_NODE'
  | 'APPLY_OP_MOVE_NODE'
  | 'APPLY_OP_REUSE_NODE'
  | 'APPLY_OP_DEACTIVATE_GROUP'
  | 'APPLY_OP_REMOVE_GROUP'
  | 'APPLY_OP_INSERT_SLOTS'
  | 'APPLY_OP_MOVABLE_CONTENT'
  | 'APPLY_OP_END_SCOPE'
  | 'APPLY_OP_ON_END_CHANGES'
  | 'APPLY_OP_MODIFIER_SIDE_EFFECT'
  | 'APPLY_OP_ON_REMEMBERED'
  | 'APPLY_OP_ON_FORGOTTEN'
  | 'APPLY_OP_ON_ABANDONED'
  | 'APPLY_OP_SIDE_EFFECT'
  | 'APPLY_OP_FRAME_END_CALLBACK'
  | 'APPLY_OP_SLOT_WRITE'
  | 'APPLY_OP_APPLIER_NAV'
  | 'APPLY_OP_SLOT_NAV'
  | 'APPLY_OP_REMEMBER_QUEUE'
  | 'APPLY_OP_APPLY_CHANGELIST';

export type ComposeUiNodeStatus =
  | 'UI_NODE_STATUS_UNSPECIFIED'
  | 'UI_NODE_STATUS_EXECUTED'
  | 'UI_NODE_STATUS_INVALIDATED'
  | 'UI_NODE_STATUS_CACHED'
  | 'UI_NODE_STATUS_NEW_NODE';

export type ComposeUiSpanRole =
  | 'UI_ROLE_UNSPECIFIED'
  | 'UI_ROLE_LAYOUT_NODE'
  | 'UI_ROLE_MODIFIER_NODE'
  | 'UI_ROLE_MEASURE_POLICY'
  | 'UI_ROLE_ALIGNMENT_PLACEMENT'
  | 'UI_ROLE_INTRINSICS'
  | 'UI_ROLE_GRAPHICS_LAYER'
  | 'UI_ROLE_DRAW_CACHE_BUILD';

export type ComposeUiInvalidationCause =
  | 'UI_CAUSE_UNSPECIFIED'
  | 'UI_CAUSE_STATE_DIRECT'
  | 'UI_CAUSE_STATE_INDIRECT'
  | 'UI_CAUSE_STATE_OBSERVER_NODE'
  | 'UI_CAUSE_STATE_RULER'
  | 'UI_CAUSE_STATE_INTEROP_UPDATE'
  | 'UI_CAUSE_APPLY_NODE_STRUCTURAL'
  | 'UI_CAUSE_APPLY_MODIFIER'
  | 'UI_CAUSE_APPLY_MEASURE_POLICY'
  | 'UI_CAUSE_APPLY_LOCALS'
  | 'UI_CAUSE_WINDOW_CONSTRAINTS'
  | 'UI_CAUSE_FORCE_REMEASURE'
  | 'UI_CAUSE_INTEROP_VIEW'
  | 'UI_CAUSE_IMPERATIVE'
  | 'UI_CAUSE_PARENT_CONSTRAINTS'
  | 'UI_CAUSE_CHILD_RESIZED'
  | 'UI_CAUSE_ALIGNMENT_OR_INTRINSICS'
  | 'UI_CAUSE_POST_MEASURE'
  | 'UI_CAUSE_COORDINATES_OR_RULER'
  | 'UI_CAUSE_SHARED_LAYER'
  | 'UI_CAUSE_LAYER_RESIZED_OR_ORDER';

export type ComposeStateEventKind =
  | 'STATE_EVENT_UNSPECIFIED'
  | 'STATE_READ_COMPOSITION'
  | 'STATE_READ_UI_MEASURE'
  | 'STATE_READ_UI_LAYOUT'
  | 'STATE_READ_UI_DRAW'
  | 'STATE_READ_UI_LAYER_PARAMS'
  | 'STATE_READ_UI_OBSERVER_NODE'
  | 'STATE_READ_UI_RULER'
  | 'STATE_READ_UI_SEMANTICS'
  | 'STATE_WRITE'
  | 'DIRECT_SCOPE_INVALIDATION'
  | 'DIRECT_UI_INVALIDATION';

// ============================================================================
// Raw SQL Table Row Interfaces
// ============================================================================

export interface ComposePassRow {
  readonly sliceId: number;
  readonly trackId: number;
  readonly utid?: number;
  readonly upid: number;
  readonly ts: bigint;
  readonly dur: bigint;
  readonly name: string;
  readonly passId: bigint;
  readonly passKind: ComposePassKind;
  readonly hostId: number;
  readonly parentHostId?: number;
  readonly parentContextHash?: bigint;
  readonly recomposePassId?: bigint;
  readonly cancelled: boolean;
  readonly listenerOverheadNs: bigint;
  readonly pausedDurationNs?: bigint;
  readonly realDurationNs?: bigint;
  readonly realStartNs?: bigint;
  readonly activeStartNs?: bigint;
  readonly recomposedCount?: number;
  readonly skippedCount?: number;
  readonly addedCount?: number;
  readonly invalidatedCount?: number;
  readonly applyOpsCount?: number;
  readonly effectsDurNs?: bigint;
  readonly executedNodeCount?: number;
  readonly cachedNodeCount?: number;
  readonly atraceSliceId?: number;
  readonly atraceTrackId?: number;
  readonly atraceName?: string;
}

export interface SlotTreeEvent {
  readonly sliceId: number;
  readonly ts: bigint;
  readonly hostId: number;
  readonly parentHostId?: number;
  readonly parentContextHash?: bigint;
  readonly compositeKeyHash: bigint;
  readonly parentCompositeKeyHash: bigint;
  readonly compositeKeyHash32: number;
  readonly groupKey: number;
  readonly scopeId: number;
  readonly nodeId?: number;
  readonly displayName: string;
  readonly isFullSnapshotReset: boolean;
  readonly removedSubtree: boolean;
  readonly deactivatedSubtree: boolean;
  readonly hostDisposed: boolean;
  readonly replacedCompositeKeyHash?: bigint;
}

export interface SlotTreeNode {
  readonly hostId: number;
  readonly parentHostId?: number;
  readonly parentContextHash?: bigint;
  readonly compositeKeyHash: bigint;
  parentCompositeKeyHash: bigint;
  readonly compositeKeyHash32: number;
  readonly groupKey: number;
  readonly scopeId: number;
  readonly nodeId?: number;
  readonly displayName: string;
  readonly orderIndex: number;
}

export interface SlotTreeSnapshot {
  // hostId -> (compositeKeyHash.toString() -> SlotTreeNode)
  readonly hosts: Map<number, Map<string, SlotTreeNode>>;
  // hostId -> (parentCompositeKeyHash.toString() -> SlotTreeNode[])
  readonly childrenByHostParent: Map<number, Map<string, SlotTreeNode[]>>;
  // nodeId -> SlotTreeNode
  readonly byNodeId: Map<number, SlotTreeNode>;
  // compositeKeyHash32 -> SlotTreeNode[]
  readonly byHash32: Map<number, SlotTreeNode[]>;
}

export type ComposeClockState = 'Running' | 'Paused';

export interface ComposeClockStateSpan {
  readonly sliceId: number;
  readonly ts: bigint;
  readonly dur: bigint;
  readonly state: ComposeClockState;
  readonly trackName?: string;
}

export interface AlignedClockStateSpan {
  readonly sliceId: number;
  readonly startNs: bigint;
  readonly endNs: bigint;
  readonly durNs: bigint;
  readonly fullStartNs: bigint;
  readonly fullDurNs: bigint;
  readonly state: ComposeClockState;
}

export interface ComposeRecomposeSpanRow {
  readonly sliceId: number;
  readonly parentSliceId?: number;
  readonly ts: bigint;
  readonly dur: bigint;
  readonly name: string;
  readonly trackName?: string;
  readonly passId: bigint;
  readonly hostId: number;
  readonly compositeKeyHash: bigint;
  readonly parentCompositeKeyHash: bigint;
  readonly groupKey: number;
  readonly isGroupless: boolean;
  readonly status: ComposeGroupStatus;
  readonly overheadNs: bigint;
  readonly pausedDurationNs?: bigint;
  readonly realDurationNs?: bigint;
  readonly realStartNs?: bigint;
  readonly activeStartNs?: bigint;
  readonly dirty1: number;
  readonly dirty2: number;
  readonly invalidatingStateIds: number[];
  readonly incomingFlowSliceIds: number[];
}

export interface ComposeApplySpanRow {
  readonly sliceId: number;
  readonly parentSliceId?: number;
  readonly ts: bigint;
  readonly dur: bigint;
  readonly name: string;
  readonly trackName?: string;
  readonly passId: bigint;
  readonly recomposePassId?: bigint;
  readonly hostId: number;
  readonly kind: ComposeApplyOpKind;
  readonly compositeKeyHash: bigint;
  readonly nodeId?: number;
  readonly pausedDurationNs?: bigint;
  readonly realDurationNs?: bigint;
  readonly realStartNs?: bigint;
  readonly activeStartNs?: bigint;
  readonly launchedEffectSliceId?: number;
}

export interface ComposeUiSpanRow {
  readonly sliceId: number;
  readonly parentSliceId?: number;
  readonly ts: bigint;
  readonly dur: bigint;
  readonly name: string;
  readonly trackName?: string;
  readonly passId: bigint;
  readonly ownerId: number;
  readonly passKind: ComposePassKind;
  readonly role: ComposeUiSpanRole;
  readonly status: ComposeUiNodeStatus;
  readonly nodeId: number;
  readonly parentNodeId?: number;
  readonly semanticsId?: number;
  readonly compositeKeyHash32: number;
  readonly owningLayerNodeId?: number;
  readonly overheadNs: bigint;
  readonly pausedDurationNs?: bigint;
  readonly realDurationNs?: bigint;
  readonly realStartNs?: bigint;
  readonly activeStartNs?: bigint;
  readonly causes: ComposeUiInvalidationCause[];
  readonly invalidatingStateIds: number[];
  readonly incomingFlowSliceIds: number[];
}

export interface CallstackFrame {
  readonly index: number;
  readonly name: string;
  readonly sourceFile?: string;
  readonly lineNumber?: number;
}

export interface ComposeStateEventRow {
  readonly sliceId: number;
  readonly trackId: number;
  readonly ts: bigint;
  readonly name: string;
  readonly kind: ComposeStateEventKind;
  readonly passId?: bigint;
  readonly hostId: number;
  readonly stateId: number;
  readonly indirectStateId?: number;
  readonly stateDisplayName: string;
  readonly compositeKeyHash?: bigint;
  readonly nodeId?: number;
  readonly modifierOrPolicyName?: string;
  readonly listenerOverheadNs: bigint;
  readonly pausedDurationNs?: bigint;
  readonly outgoingFlowSliceIds: number[];
}

// ============================================================================
// Profiler View Models
// ============================================================================

export type ProfilerSubview =
  | 'recompose_stack'
  | 'invalidating_writes'
  | 'apply_effects'
  | 'ui_tree'
  | 'ui_requests';

export type FlameBadgeKind =
  | 'INVALIDATED'
  | 'SKIPPED'
  | 'PAUSED'
  | 'ADDED'
  | 'REMEASURE'
  | 'RELAYOUT'
  | 'REDRAW'
  | 'CACHED'
  | 'NEW NODE';

export interface ApplyCategorySummary {
  readonly category: ApplyOpCategory;
  readonly count: number;
  readonly totalDurNs: bigint;
  readonly pctOfPass: number;
  readonly items: ComposeApplySpanRow[];
}

export type ApplyOpCategory =
  | 'Node Insert/Attach'
  | 'Node Update'
  | 'Node Reuse/Remove/Move'
  | 'Slot Writes'
  | 'Slot Insert / Group / Movable'
  | 'Cursor Navigation'
  | 'Remember / Effect Queue'
  | 'onEndApplyChanges / Modifier.Node.sideEffect'
  | 'onRemembered'
  | 'onForgotten'
  | 'onAbandoned'
  | 'SideEffect'
  | 'Frame-End Callbacks';

export interface ProfilerTreeNode {
  readonly id: string;
  readonly sliceId?: number;
  readonly label: string;
  readonly sourceLocation?: string;
  readonly depth: number;
  readonly traceTs: bigint;
  readonly ts: bigint;
  readonly durNs: bigint;
  readonly realDurNs: bigint;
  readonly pausedDurNs: bigint;
  readonly activeDurNs: bigint;
  readonly overheadNs: bigint;
  readonly adjustedDurNs: bigint;
  readonly adjustedSelfDurNs: bigint;
  readonly hostId: number;
  readonly compositeKeyHash?: bigint;
  readonly nodeId?: number;
  readonly groupKey?: number;
  readonly isComposableFrame: boolean;
  readonly isSynthetic: boolean;
  readonly groupStatus?: ComposeGroupStatus;
  readonly uiStatus?: ComposeUiNodeStatus;
  readonly uiRole?: ComposeUiSpanRole;
  readonly applyKind?: ComposeApplyOpKind;
  readonly badge?: FlameBadgeKind;
  readonly dirty1?: number;
  readonly dirty2?: number;
  readonly causes?: ComposeUiInvalidationCause[];
  readonly invalidatingStateIds: number[];
  readonly incomingFlowSliceIds: number[];
  readonly launchedEffectSliceId?: number;
  readonly modifierOrPolicyName?: string;
  // Attributed Apply & Effects for Recompose nodes
  readonly selfApplyDurNs: bigint;
  readonly subtreeApplyDurNs: bigint;
  readonly applyOpsCount: number;
  readonly applyBreakdown: ApplyCategorySummary[];
  // Invalidating writes attribution state
  readonly ownerWriteKeys: Set<string>;
  readonly isInvalidationRoot: boolean;
  readonly isTerminationBoundary: boolean;
  // Cached amber ring grouping (for UI pass with Fill in composables)
  readonly cachedRingGroupId?: string;
  // Cross-pass link when an inner Compose pass executed inside this node's pass
  readonly nestedPass?: ComposePassRow;
  // Layout coordinates (normalized 0..1 on time axis)
  xStartNorm: number;
  xWidthNorm: number;
  readonly children: ProfilerTreeNode[];
  parent?: ProfilerTreeNode;
}

export interface InvalidationRegionSummary {
  readonly nodeId: string;
  readonly sliceId?: number;
  readonly label: string;
  readonly modifierOrPolicy?: string;
  readonly affectedCount: number;
}

export interface StateWriteAttribution {
  readonly writeKey: string;
  readonly stateId: number;
  readonly indirectStateId?: number;
  readonly stateDisplayName: string;
  readonly indirectStateName?: string;
  readonly color: string;
  readonly writeEvent?: ComposeStateEventRow;
  readonly readEvents: ComposeStateEventRow[];
  readonly regions: InvalidationRegionSummary[];
  readonly ownedNodeIds: Set<string>;
  readonly boundaryNodeIds: Set<string>;
}

export interface CachedRingBox {
  readonly id: string;
  readonly topDepth: number;
  readonly rowCount: number;
  readonly xStartNorm: number;
  readonly xWidthNorm: number;
}

export interface TraceDoFrameRow {
  readonly sliceId: number;
  readonly upid: number;
  readonly utid?: number;
  readonly ts: bigint;
  readonly dur: bigint;
  readonly name: string;
  readonly vsyncToken?: number;
  readonly actualDurNs?: bigint;
  readonly expectedDurNs?: bigint;
  readonly jankType?: string;
  readonly jankTag?: string;
}

export type ComposeFrameKind = 'frame' | 'out_of_frame';

export interface ComposePhaseSummary {
  readonly familyLabel: string;
  readonly passes: ReadonlyArray<ComposePassRow>;
  readonly activeDurNs: bigint;
  readonly realDurNs: bigint;
  readonly pausedDurNs: bigint;
}

export interface ComposeFrameGroup {
  readonly id: string;
  readonly upid: number;
  readonly kind: ComposeFrameKind;
  readonly frameNumber?: number;
  readonly overallIndex: number;
  readonly label: string;
  readonly vsyncToken?: number;
  readonly doFrameSliceId?: number;
  readonly doFrameTs?: bigint;
  readonly doFrameDurNs?: bigint;
  readonly expectedBudgetNs?: bigint;
  readonly actualFrameDurNs?: bigint;
  readonly jankType?: string;
  readonly jankTag?: string;
  readonly isAppJank: boolean;
  readonly isAnyJank: boolean;
  readonly ts: bigint;
  readonly endTs: bigint;
  readonly passes: ReadonlyArray<ComposePassRow>;
  readonly totalActiveDurNs: bigint;
  readonly totalRealDurNs: bigint;
  readonly totalPausedDurNs: bigint;
  readonly phaseSummaries: ReadonlyArray<ComposePhaseSummary>;
}

export interface ProfilerTreeResult {
  readonly roots: ProfilerTreeNode[];
  readonly allNodes: ProfilerTreeNode[];
  readonly nodeById: Map<string, ProfilerTreeNode>;
  readonly maxDepth: number;
  readonly boundsStartTs: bigint;
  readonly boundsDurNs: bigint;
  readonly traceToBoundsOffsetNs: bigint;
  readonly totalDurNs: bigint;
  readonly totalOverheadNs: bigint;
  readonly totalRealDurNs: bigint;
  readonly totalPausedDurNs: bigint;
  readonly totalActiveDurNs: bigint;
  readonly adjustedTotalDurNs: bigint;
  readonly writes: StateWriteAttribution[];
  readonly cachedRings: CachedRingBox[];
  readonly applyCategories: ApplyCategorySummary[];
  readonly stats: {
    readonly totalGroups: number;
    readonly recomposedCount: number;
    readonly skippedCount: number;
    readonly addedCount: number;
    readonly invalidatedCount: number;
    readonly pausedCount: number;
    readonly totalApplyDurNs: bigint;
    readonly totalUiNodes: number;
    readonly cachedUiNodes: number;
  };
}

// ============================================================================
// Constants & Enum Normalization
// ============================================================================

export const INTERNAL_RUNTIME_GROUP_KEYS = new Set<number>([
  100,
  125,
  -127,
  200,
  201,
  202,
  203,
  204,
  206,
  207,
  126665345, // 0x078cc281 (MovableContent)
  1000,
]);

export const FRAME_BUDGET_120HZ_NS = 8_333_333n;

const PASS_KIND_BY_NUM: ComposePassKind[] = [
  'COMPOSE_PASS_UNSPECIFIED',
  'COMPOSE_PASS_RECOMPOSE',
  'COMPOSE_PASS_PAUSABLE_RECOMPOSE',
  'COMPOSE_PASS_APPLY',
  'COMPOSE_PASS_APPLY_LATE',
  'COMPOSE_PASS_PAUSED_APPLY',
  'COMPOSE_PASS_RECORD_CHANGES',
  'COMPOSE_PASS_DEACTIVATE',
  'COMPOSE_PASS_MEASURE',
  'COMPOSE_PASS_LOOKAHEAD_MEASURE',
  'COMPOSE_PASS_LAYOUT',
  'COMPOSE_PASS_LOOKAHEAD_LAYOUT',
  'COMPOSE_PASS_LAYER_PARAMS',
  'COMPOSE_PASS_DRAW',
];

const GROUP_STATUS_BY_NUM: ComposeGroupStatus[] = [
  'GROUP_STATUS_UNSPECIFIED',
  'GROUP_STATUS_RECOMPOSED',
  'GROUP_STATUS_RECOMPOSED_PROVIDERS',
  'GROUP_STATUS_INVALIDATED',
  'GROUP_STATUS_SKIPPED',
  'GROUP_STATUS_CONDITIONALLY_SKIPPED',
  'GROUP_STATUS_PAUSED',
  'GROUP_STATUS_ADDED',
];

const APPLY_OP_BY_NUM: ComposeApplyOpKind[] = [
  'APPLY_OP_UNSPECIFIED',
  'APPLY_OP_INSERT_NODE',
  'APPLY_OP_ATTACH_NODE',
  'APPLY_OP_UPDATE_NODE',
  'APPLY_OP_REMOVE_NODE',
  'APPLY_OP_MOVE_NODE',
  'APPLY_OP_REUSE_NODE',
  'APPLY_OP_DEACTIVATE_GROUP',
  'APPLY_OP_REMOVE_GROUP',
  'APPLY_OP_INSERT_SLOTS',
  'APPLY_OP_MOVABLE_CONTENT',
  'APPLY_OP_END_SCOPE',
  'APPLY_OP_ON_END_CHANGES',
  'APPLY_OP_MODIFIER_SIDE_EFFECT',
  'APPLY_OP_ON_REMEMBERED',
  'APPLY_OP_ON_FORGOTTEN',
  'APPLY_OP_ON_ABANDONED',
  'APPLY_OP_SIDE_EFFECT',
  'APPLY_OP_FRAME_END_CALLBACK',
  'APPLY_OP_SLOT_WRITE',
  'APPLY_OP_APPLIER_NAV',
  'APPLY_OP_SLOT_NAV',
  'APPLY_OP_REMEMBER_QUEUE',
  'APPLY_OP_APPLY_CHANGELIST',
];

const UI_STATUS_BY_NUM: ComposeUiNodeStatus[] = [
  'UI_NODE_STATUS_UNSPECIFIED',
  'UI_NODE_STATUS_EXECUTED',
  'UI_NODE_STATUS_INVALIDATED',
  'UI_NODE_STATUS_CACHED',
  'UI_NODE_STATUS_NEW_NODE',
];

const UI_ROLE_BY_NUM: ComposeUiSpanRole[] = [
  'UI_ROLE_UNSPECIFIED',
  'UI_ROLE_LAYOUT_NODE',
  'UI_ROLE_MODIFIER_NODE',
  'UI_ROLE_MEASURE_POLICY',
  'UI_ROLE_ALIGNMENT_PLACEMENT',
  'UI_ROLE_INTRINSICS',
  'UI_ROLE_GRAPHICS_LAYER',
  'UI_ROLE_DRAW_CACHE_BUILD',
];

const UI_CAUSE_BY_NUM: ComposeUiInvalidationCause[] = [
  'UI_CAUSE_UNSPECIFIED',
  'UI_CAUSE_STATE_DIRECT',
  'UI_CAUSE_STATE_INDIRECT',
  'UI_CAUSE_STATE_OBSERVER_NODE',
  'UI_CAUSE_STATE_RULER',
  'UI_CAUSE_STATE_INTEROP_UPDATE',
  'UI_CAUSE_APPLY_NODE_STRUCTURAL',
  'UI_CAUSE_APPLY_MODIFIER',
  'UI_CAUSE_APPLY_MEASURE_POLICY',
  'UI_CAUSE_APPLY_LOCALS',
  'UI_CAUSE_WINDOW_CONSTRAINTS',
  'UI_CAUSE_FORCE_REMEASURE',
  'UI_CAUSE_INTEROP_VIEW',
  'UI_CAUSE_IMPERATIVE',
  'UI_CAUSE_PARENT_CONSTRAINTS',
  'UI_CAUSE_CHILD_RESIZED',
  'UI_CAUSE_ALIGNMENT_OR_INTRINSICS',
  'UI_CAUSE_POST_MEASURE',
  'UI_CAUSE_COORDINATES_OR_RULER',
  'UI_CAUSE_SHARED_LAYER',
  'UI_CAUSE_LAYER_RESIZED_OR_ORDER',
];

const STATE_EVENT_KIND_BY_NUM: ComposeStateEventKind[] = [
  'STATE_EVENT_UNSPECIFIED',
  'STATE_READ_COMPOSITION',
  'STATE_READ_UI_MEASURE',
  'STATE_READ_UI_LAYOUT',
  'STATE_READ_UI_DRAW',
  'STATE_READ_UI_LAYER_PARAMS',
  'STATE_READ_UI_OBSERVER_NODE',
  'STATE_READ_UI_RULER',
  'STATE_READ_UI_SEMANTICS',
  'STATE_WRITE',
  'DIRECT_SCOPE_INVALIDATION',
  'DIRECT_UI_INVALIDATION',
];

function normalizeEnum<T extends string>(
  raw: string | number | null | undefined,
  byNum: ReadonlyArray<T>,
  fallback: T,
): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw === 'number') {
    return byNum[raw] ?? fallback;
  }
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    return byNum[Number(trimmed)] ?? fallback;
  }
  return (trimmed as T) || fallback;
}

export function normalizePassKind(
  raw: string | number | null | undefined,
): ComposePassKind {
  return normalizeEnum(raw, PASS_KIND_BY_NUM, 'COMPOSE_PASS_UNSPECIFIED');
}

export function normalizeGroupStatus(
  raw: string | number | null | undefined,
): ComposeGroupStatus {
  return normalizeEnum(raw, GROUP_STATUS_BY_NUM, 'GROUP_STATUS_UNSPECIFIED');
}

export function normalizeApplyOpKind(
  raw: string | number | null | undefined,
): ComposeApplyOpKind {
  return normalizeEnum(raw, APPLY_OP_BY_NUM, 'APPLY_OP_UNSPECIFIED');
}

export function normalizeUiNodeStatus(
  raw: string | number | null | undefined,
): ComposeUiNodeStatus {
  return normalizeEnum(raw, UI_STATUS_BY_NUM, 'UI_NODE_STATUS_UNSPECIFIED');
}

export function normalizeUiSpanRole(
  raw: string | number | null | undefined,
): ComposeUiSpanRole {
  return normalizeEnum(raw, UI_ROLE_BY_NUM, 'UI_ROLE_UNSPECIFIED');
}

export function normalizeUiInvalidationCause(
  raw: string | number | null | undefined,
): ComposeUiInvalidationCause {
  return normalizeEnum(raw, UI_CAUSE_BY_NUM, 'UI_CAUSE_UNSPECIFIED');
}

export function normalizeStateEventKind(
  raw: string | number | null | undefined,
): ComposeStateEventKind {
  return normalizeEnum(raw, STATE_EVENT_KIND_BY_NUM, 'STATE_EVENT_UNSPECIFIED');
}

// ============================================================================
// Pass Classification & Display Formatting Helpers
// ============================================================================

export function isRecomposePass(kind: ComposePassKind): boolean {
  return (
    kind === 'COMPOSE_PASS_RECOMPOSE' ||
    kind === 'COMPOSE_PASS_PAUSABLE_RECOMPOSE'
  );
}

export function isApplyPass(kind: ComposePassKind): boolean {
  return (
    kind === 'COMPOSE_PASS_APPLY' ||
    kind === 'COMPOSE_PASS_APPLY_LATE' ||
    kind === 'COMPOSE_PASS_PAUSED_APPLY' ||
    kind === 'COMPOSE_PASS_RECORD_CHANGES' ||
    kind === 'COMPOSE_PASS_DEACTIVATE'
  );
}

export function isUiPass(kind: ComposePassKind): boolean {
  return (
    kind === 'COMPOSE_PASS_MEASURE' ||
    kind === 'COMPOSE_PASS_LOOKAHEAD_MEASURE' ||
    kind === 'COMPOSE_PASS_LAYOUT' ||
    kind === 'COMPOSE_PASS_LOOKAHEAD_LAYOUT' ||
    kind === 'COMPOSE_PASS_LAYER_PARAMS' ||
    kind === 'COMPOSE_PASS_DRAW'
  );
}

export function passKindFamilyLabel(kind: ComposePassKind): string {
  if (isRecomposePass(kind)) return 'Recompose';
  if (isApplyPass(kind)) return 'Apply';
  switch (kind) {
    case 'COMPOSE_PASS_MEASURE':
      return 'Measure';
    case 'COMPOSE_PASS_LOOKAHEAD_MEASURE':
      return 'Lookahead measure';
    case 'COMPOSE_PASS_LAYOUT':
      return 'Layout';
    case 'COMPOSE_PASS_LOOKAHEAD_LAYOUT':
      return 'Lookahead layout';
    case 'COMPOSE_PASS_LAYER_PARAMS':
      return 'Layer params';
    case 'COMPOSE_PASS_DRAW':
      return 'Draw';
    default:
      return 'Compose';
  }
}

export function uiSubtabLabels(kind: ComposePassKind): {
  treeLabel: string;
  requestsLabel: string;
  rootBadge: FlameBadgeKind;
} {
  switch (kind) {
    case 'COMPOSE_PASS_DRAW':
      return {
        treeLabel: 'Draw tree',
        requestsLabel: 'Redraw requests',
        rootBadge: 'REDRAW',
      };
    case 'COMPOSE_PASS_LAYOUT':
    case 'COMPOSE_PASS_LOOKAHEAD_LAYOUT':
      return {
        treeLabel: 'Layout tree',
        requestsLabel: 'Relayout requests',
        rootBadge: 'RELAYOUT',
      };
    case 'COMPOSE_PASS_LAYER_PARAMS':
      return {
        treeLabel: 'Layer tree',
        requestsLabel: 'Layer requests',
        rootBadge: 'RELAYOUT',
      };
    case 'COMPOSE_PASS_MEASURE':
    case 'COMPOSE_PASS_LOOKAHEAD_MEASURE':
    default:
      return {
        treeLabel: 'Measure tree',
        requestsLabel: 'Remeasure requests',
        rootBadge: 'REMEASURE',
      };
  }
}

export const ATRACE_PRIORITY_BY_PASS_KIND: Record<
  ComposePassKind,
  ReadonlyArray<string>
> = {
  COMPOSE_PASS_UNSPECIFIED: [],
  COMPOSE_PASS_RECOMPOSE: [
    'Compose:recompose',
    'Recomposer:recompose',
    'AndroidOwner:outOfFrameExecutor',
  ],
  COMPOSE_PASS_PAUSABLE_RECOMPOSE: [
    'Compose:recompose',
    'Recomposer:recompose',
    'AndroidOwner:outOfFrameExecutor',
  ],
  COMPOSE_PASS_APPLY: ['Compose:applyChanges', 'Recomposer:recompose'],
  COMPOSE_PASS_APPLY_LATE: ['Compose:insertMovableContent'],
  COMPOSE_PASS_PAUSED_APPLY: [
    'PausedComposition:applyChanges',
    'AndroidOwner:outOfFrameExecutor',
  ],
  COMPOSE_PASS_RECORD_CHANGES: [
    'Compose:recordChanges',
    'AndroidOwner:outOfFrameExecutor',
  ],
  COMPOSE_PASS_DEACTIVATE: [
    'Compose:deactivate',
    'Compose:Composer.dispose',
    'AndroidOwner:outOfFrameExecutor',
  ],
  COMPOSE_PASS_LOOKAHEAD_MEASURE: [
    'Compose:lookaheadMeasure',
    'Compose:lookaheadRemeasure',
    'AndroidOwner:onMeasure',
    'measure',
    'AndroidOwner:measureAndLayout',
  ],
  COMPOSE_PASS_MEASURE: [
    'Compose:measure',
    'Compose:remeasure',
    'AndroidOwner:onMeasure',
    'measure',
    'AndroidOwner:measureAndLayout',
  ],
  COMPOSE_PASS_LOOKAHEAD_LAYOUT: [
    'Compose:lookaheadLayout',
    'AndroidOwner:onLayout',
    'layout',
    'AndroidOwner:measureAndLayout',
  ],
  COMPOSE_PASS_LAYOUT: [
    'Compose:layout',
    'AndroidOwner:onLayout',
    'layout',
    'AndroidOwner:measureAndLayout',
  ],
  COMPOSE_PASS_DRAW: ['AndroidOwner:draw', 'draw'],
  COMPOSE_PASS_LAYER_PARAMS: [
    'Compose:applyObservers',
    'Recomposer:animation',
    'animation',
  ],
};

export function formatNs(ns: bigint): string {
  const n = Number(ns);
  if (n <= 0) return '0 ns';
  if (n < 1_000) return `${n} ns`;
  if (n < 1_000_000) return `${(n / 1_000).toFixed(1)} µs`;
  return `${(n / 1_000_000).toFixed(2)} ms`;
}

export function cleanUiSliceLabel(name: string): string {
  // Strip trailing source ref like " (Box.kt:70)" and trailing ":measure" / ":layout" / ":draw"
  let out = name.trim();
  out = out.replace(
    /:(?:measure|layout|draw|lookaheadMeasure|lookaheadLayout|layerParams)$/i,
    '',
  );
  out = out.replace(/\s*\([^)]+\.(?:kt|java)(?::\d+)?\)\s*$/, '');
  out = out.replace(
    /:(?:measure|layout|draw|lookaheadMeasure|lookaheadLayout|layerParams)$/i,
    '',
  );
  return out.trim() || name;
}

export function formatFlameBarLabel(label: string): string {
  let out = cleanUiSliceLabel(label);
  out = out.replace(
    /^(?:androidx\.compose\.(?:[a-z0-9_]+\.)*|compose\.(?:ui\.platform|integration\.macrobenchmark\.target)\.)/,
    '',
  );
  out = out.replace(/^[A-Za-z0-9_.]+Kt\$/, '');
  return out.trim() || label;
}

/**
 * Formats an Apply operation label for compact flamechart bars and lists while
 * preserving named setters (e.g. `SetModifier`) and full raw text in tooltips.
 */
export function formatApplyOpShortLabel(label: string): string {
  let out = cleanUiSliceLabel(label);
  out = out.replace(
    /,\s*[^,)]*(?:\$\$ExternalSyntheticLambda\d+|\$lambda[-$]\d+)(?=[,)])/g,
    '',
  );
  out = out.replace(/\bandroidx\.compose\.(?:[a-z0-9_]+\.)+/g, '');
  return out.trim() || label;
}

export function splitNameAndLocation(label: string): {
  name: string;
  location?: string;
} {
  const m = label.match(/^(.*?)\s+\(([^()]+\.(?:kt|java):\d+)\)\s*$/);
  if (m) {
    return {name: m[1]!, location: m[2]!};
  }
  return {name: label};
}

export function isInternalRuntimeKey(groupKey: number): boolean {
  return INTERNAL_RUNTIME_GROUP_KEYS.has(groupKey);
}

// ============================================================================
// Slot Tree Snapshot Reconstruction
// ============================================================================

function deleteSubtreeInHost(
  hostMap: Map<string, SlotTreeNode>,
  rootKey: string,
  byNodeId: Map<number, SlotTreeNode>,
  byHash32: Map<number, SlotTreeNode[]>,
): void {
  const childrenByParent = new Map<string, string[]>();
  for (const [k, node] of hostMap) {
    const pKey = node.parentCompositeKeyHash.toString();
    let arr = childrenByParent.get(pKey);
    if (!arr) {
      arr = [];
      childrenByParent.set(pKey, arr);
    }
    arr.push(k);
  }

  const stack = [rootKey];
  while (stack.length > 0) {
    const k = stack.pop()!;
    const node = hostMap.get(k);
    if (node) {
      if (node.nodeId !== undefined) {
        const existing = byNodeId.get(node.nodeId);
        if (existing === node) {
          byNodeId.delete(node.nodeId);
        }
      }
      const list32 = byHash32.get(node.compositeKeyHash32);
      if (list32) {
        const filtered = list32.filter((n) => n !== node);
        if (filtered.length === 0) {
          byHash32.delete(node.compositeKeyHash32);
        } else {
          byHash32.set(node.compositeKeyHash32, filtered);
        }
      }
      hostMap.delete(k);
    }
    const kids = childrenByParent.get(k);
    if (kids) {
      for (const kidKey of kids) {
        if (hostMap.has(kidKey)) {
          stack.push(kidKey);
        }
      }
    }
  }
}

export function reconstructSlotTreeAt(
  events: ReadonlyArray<SlotTreeEvent>,
  targetTs: bigint,
): SlotTreeSnapshot {
  const hosts = new Map<number, Map<string, SlotTreeNode>>();
  const byNodeId = new Map<number, SlotTreeNode>();
  const byHash32 = new Map<number, SlotTreeNode[]>();

  let orderCounter = 0;

  for (const ev of events) {
    if (ev.ts > targetTs) break;

    if (ev.hostDisposed) {
      const existingHost = hosts.get(ev.hostId);
      if (existingHost) {
        for (const node of existingHost.values()) {
          if (node.nodeId !== undefined && byNodeId.get(node.nodeId) === node) {
            byNodeId.delete(node.nodeId);
          }
          const list32 = byHash32.get(node.compositeKeyHash32);
          if (list32) {
            const filtered = list32.filter((n) => n !== node);
            if (filtered.length === 0) byHash32.delete(node.compositeKeyHash32);
            else byHash32.set(node.compositeKeyHash32, filtered);
          }
        }
        hosts.delete(ev.hostId);
      }
      continue;
    }

    let hostMap = hosts.get(ev.hostId);
    if (!hostMap) {
      hostMap = new Map<string, SlotTreeNode>();
      hosts.set(ev.hostId, hostMap);
    }

    if (ev.isFullSnapshotReset) {
      for (const node of hostMap.values()) {
        if (node.nodeId !== undefined && byNodeId.get(node.nodeId) === node) {
          byNodeId.delete(node.nodeId);
        }
        const list32 = byHash32.get(node.compositeKeyHash32);
        if (list32) {
          const filtered = list32.filter((n) => n !== node);
          if (filtered.length === 0) byHash32.delete(node.compositeKeyHash32);
          else byHash32.set(node.compositeKeyHash32, filtered);
        }
      }
      hostMap.clear();
      // If the reset marker event itself has no real group hash (0n and groupKey 0), skip inserting
      if (
        ev.compositeKeyHash === 0n &&
        ev.groupKey === 0 &&
        ev.displayName === ''
      ) {
        continue;
      }
    }

    const keyStr = ev.compositeKeyHash.toString();

    if (ev.removedSubtree || ev.deactivatedSubtree) {
      deleteSubtreeInHost(hostMap, keyStr, byNodeId, byHash32);
      continue;
    }

    let preservedOrder = orderCounter++;
    if (
      ev.replacedCompositeKeyHash !== undefined &&
      ev.replacedCompositeKeyHash !== 0n
    ) {
      const oldKey = ev.replacedCompositeKeyHash.toString();
      const oldNode = hostMap.get(oldKey);
      if (oldNode) {
        preservedOrder = oldNode.orderIndex;
      }
      // SlotTreeProfilerWalker suppresses removedSubtree for old descendants and
      // re-emits surviving/new descendants under newHash, so purge the old subtree.
      deleteSubtreeInHost(hostMap, oldKey, byNodeId, byHash32);
    } else {
      const existing = hostMap.get(keyStr);
      if (existing) {
        preservedOrder = existing.orderIndex;
        if (
          existing.nodeId !== undefined &&
          byNodeId.get(existing.nodeId) === existing
        ) {
          byNodeId.delete(existing.nodeId);
        }
        const list32 = byHash32.get(existing.compositeKeyHash32);
        if (list32) {
          const filtered = list32.filter((n) => n !== existing);
          if (filtered.length === 0) {
            byHash32.delete(existing.compositeKeyHash32);
          } else byHash32.set(existing.compositeKeyHash32, filtered);
        }
      }
    }

    const node: SlotTreeNode = {
      hostId: ev.hostId,
      parentHostId: ev.parentHostId,
      parentContextHash: ev.parentContextHash,
      compositeKeyHash: ev.compositeKeyHash,
      parentCompositeKeyHash: ev.parentCompositeKeyHash,
      compositeKeyHash32: ev.compositeKeyHash32,
      groupKey: ev.groupKey,
      scopeId: ev.scopeId,
      nodeId: ev.nodeId,
      displayName: ev.displayName,
      orderIndex: preservedOrder,
    };

    hostMap.set(keyStr, node);
    if (node.nodeId !== undefined && node.nodeId !== 0) {
      byNodeId.set(node.nodeId, node);
    }
    let list32 = byHash32.get(node.compositeKeyHash32);
    if (!list32) {
      list32 = [];
      byHash32.set(node.compositeKeyHash32, list32);
    }
    list32.push(node);
  }

  const childrenByHostParent = new Map<number, Map<string, SlotTreeNode[]>>();
  for (const [hostId, hostMap] of hosts) {
    const pMap = new Map<string, SlotTreeNode[]>();
    const sorted = Array.from(hostMap.values()).sort(
      (a, b) => a.orderIndex - b.orderIndex,
    );
    for (const n of sorted) {
      const pKey = n.parentCompositeKeyHash.toString();
      let arr = pMap.get(pKey);
      if (!arr) {
        arr = [];
        pMap.set(pKey, arr);
      }
      arr.push(n);
    }
    childrenByHostParent.set(hostId, pMap);
  }

  return {hosts, childrenByHostParent, byNodeId, byHash32};
}

const HOST_BOOTSTRAP_FRAME_NAMES = new Set<string>([
  'CompositionLocalProvider',
  'ReusableCompositionLocalProvider',
  'ProvideCommonCompositionLocals',
  'ProvideAndroidCompositionLocals',
  'ProvidePlatformCompositionLocals',
  'ComposeViewContext.ProvideCompositionLocals',
  'ComposeUiSharedResources.ProvideCompositionLocals',
  'WrappedComposition.setContent',
  'AbstractComposeView.ensureCompositionCreated',
  'ComposeView.Content',
  'ComponentActivityKt.setContent',
]);

const HOST_BOOTSTRAP_FILES = new Set<string>([
  'ComposeView.android.kt',
  'Wrapper.android.kt',
  'CompositionLocal.kt',
  'ComposeViewContext.android.kt',
  'AndroidComposeView.android.kt',
  'ComposeUiSharedResources.android.kt',
  'WindowRecomposer.android.kt',
]);

function isAnonymousFrameName(name: string): boolean {
  return /^(?:<anonymous>\.)*<anonymous>$/.test(name);
}

function isHostBootstrapFrame(name: string, location?: string): boolean {
  const rawName = cleanUiSliceLabel(name);
  const shortName = formatFlameBarLabel(rawName);
  const dotTail = shortName.includes('.')
    ? shortName.slice(shortName.lastIndexOf('.') + 1)
    : shortName;

  if (
    HOST_BOOTSTRAP_FRAME_NAMES.has(shortName) ||
    HOST_BOOTSTRAP_FRAME_NAMES.has(rawName) ||
    HOST_BOOTSTRAP_FRAME_NAMES.has(dotTail)
  ) {
    return true;
  }

  for (const prefix of [
    'CompositionLocalProvider',
    'ReusableCompositionLocalProvider',
    'ProvideCommonCompositionLocals',
    'ProvideAndroidCompositionLocals',
    'ProvidePlatformCompositionLocals',
    'AndroidComposeView.',
  ]) {
    if (shortName.startsWith(prefix) || rawName.startsWith(prefix)) {
      return true;
    }
  }

  if (
    shortName.endsWith('.ProvideCompositionLocals') ||
    shortName.includes('.setContent.<anonymous>') ||
    shortName.includes('.onCreate.<anonymous>') ||
    rawName.includes('.setContent.<anonymous>') ||
    rawName.includes('.onCreate.<anonymous>')
  ) {
    return true;
  }

  if (isAnonymousFrameName(shortName)) {
    const file = location?.split(':')[0]?.trim() ?? '';
    if (HOST_BOOTSTRAP_FILES.has(file)) {
      return true;
    }
  }

  return false;
}

function isHostBootstrapSlotNode(node: SlotTreeNode): boolean {
  const parsed = splitNameAndLocation(node.displayName);
  return isHostBootstrapFrame(parsed.name, parsed.location);
}

/**
 * Resolves the declaring @Composable ancestry chain (outermost -> innermost)
 * for a group or LayoutNode, traversing parent_composite_key_hash and crossing
 * subcomposition boundaries via (parent_host_id, parent_context_hash).
 * Skips internal runtime keys unless includeInternal is true.
 */
export function resolveComposableAncestry(
  snapshot: SlotTreeSnapshot,
  hostId: number,
  compositeKeyHash?: bigint,
  nodeId?: number,
  compositeKeyHash32?: number,
): SlotTreeNode[] {
  let current: SlotTreeNode | undefined;

  if (nodeId !== undefined && nodeId !== 0) {
    current = snapshot.byNodeId.get(nodeId);
  }
  if (!current && compositeKeyHash !== undefined && compositeKeyHash !== 0n) {
    current = snapshot.hosts.get(hostId)?.get(compositeKeyHash.toString());
  }
  if (
    !current &&
    compositeKeyHash32 !== undefined &&
    compositeKeyHash32 !== 0
  ) {
    const candidates = snapshot.byHash32.get(compositeKeyHash32);
    if (candidates && candidates.length > 0) {
      current =
        candidates.find(
          (c) => !isInternalRuntimeKey(c.groupKey) && c.displayName !== '',
        ) ?? candidates[0];
    }
  }
  if (!current) return [];

  const chain: SlotTreeNode[] = [];
  const visited = new Set<string>();

  while (current) {
    const visitKey = `${current.hostId}:${current.compositeKeyHash.toString()}`;
    if (visited.has(visitKey)) break;
    visited.add(visitKey);

    if (!isInternalRuntimeKey(current.groupKey) && current.displayName !== '') {
      chain.push(current);
    }

    const hostMap = snapshot.hosts.get(current.hostId);
    const nextInHost: SlotTreeNode | undefined =
      current.parentCompositeKeyHash !== 0n
        ? hostMap?.get(current.parentCompositeKeyHash.toString())
        : undefined;

    if (nextInHost) {
      current = nextInHost;
    } else if (
      current.parentHostId !== undefined &&
      current.parentContextHash !== undefined &&
      current.parentContextHash !== 0n
    ) {
      current = snapshot.hosts
        .get(current.parentHostId)
        ?.get(current.parentContextHash.toString());
    } else {
      // Check host root node's subcomposition parent link if we hit an orphan inside subcomposition
      let subParent: SlotTreeNode | undefined;
      if (hostMap) {
        for (const n of hostMap.values()) {
          if (
            n.parentHostId !== undefined &&
            n.parentContextHash !== undefined &&
            n.parentContextHash !== 0n
          ) {
            subParent = snapshot.hosts
              .get(n.parentHostId)
              ?.get(n.parentContextHash.toString());
            break;
          }
        }
      }
      current = subParent;
    }
  }

  chain.reverse();
  const nonHost = chain.filter((n) => !isHostBootstrapSlotNode(n));
  if (nonHost.length === 0) {
    return [];
  }
  const filtered = [...nonHost];
  while (filtered.length > 0) {
    const first = filtered[0]!;
    const parsed = splitNameAndLocation(first.displayName);
    const shortName = formatFlameBarLabel(cleanUiSliceLabel(parsed.name));
    if (isAnonymousFrameName(shortName)) {
      filtered.shift();
    } else {
      break;
    }
  }
  return filtered.length > 0 ? filtered : nonHost;
}

// ============================================================================
// Overhead, Self-Time, Layout & Color Helpers
// ============================================================================

const PALETTE = [
  '#4a7fb5',
  '#3aa6a0',
  '#9c8221',
  '#7b4fa8',
  '#c0683a',
  '#2f7d4f',
  '#b04a7a',
  '#2f6fa8',
  '#4aa3c9',
  '#8a9a2b',
  '#a8532b',
  '#3f8fb5',
  '#6b4fa8',
  '#c98b2b',
  '#2f9e6f',
  '#a83f5f',
];

export function colorForIndex(idx: number): string {
  return PALETTE[Math.abs(idx) % PALETTE.length]!;
}

export function colorForStateId(stateId: number): string {
  return PALETTE[Math.abs(stateId * 2654435761) % PALETTE.length]!;
}

const WRITE_HIGHLIGHT_PALETTE = [
  '#1a73e8',
  '#d93025',
  '#9334e6',
  '#e37400',
  '#1e8e3e',
  '#007b83',
  '#c5221f',
  '#185abc',
];

export function colorForWriteIndex(idx: number): string {
  return WRITE_HIGHLIGHT_PALETTE[idx % WRITE_HIGHLIGHT_PALETTE.length]!;
}

function safeDur(d: bigint): bigint {
  return d > 0n ? d : 0n;
}

function clampBigInt(v: bigint, min: bigint, max: bigint): bigint {
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

export function rowRealDur(row: {
  readonly dur: bigint;
  readonly realDurationNs?: bigint;
}): bigint {
  return row.realDurationNs !== undefined
    ? safeDur(row.realDurationNs)
    : safeDur(row.dur);
}

export function rowPausedDur(row: {
  readonly dur: bigint;
  readonly realDurationNs?: bigint;
  readonly pausedDurationNs?: bigint;
  readonly overheadNs?: bigint;
  readonly listenerOverheadNs?: bigint;
}): bigint {
  const rawPaused =
    row.pausedDurationNs ?? row.overheadNs ?? row.listenerOverheadNs ?? 0n;
  return clampBigInt(safeDur(rawPaused), 0n, rowRealDur(row));
}

export function rowActiveDur(row: {
  readonly dur: bigint;
  readonly realDurationNs?: bigint;
  readonly pausedDurationNs?: bigint;
  readonly overheadNs?: bigint;
  readonly listenerOverheadNs?: bigint;
}): bigint {
  const real = rowRealDur(row);
  const paused = rowPausedDur(row);
  return real > paused ? real - paused : 0n;
}

function isZeroMarkerNode(n: ProfilerTreeNode): boolean {
  if (n.durNs > 0n) return false;
  if (
    n.groupStatus === 'GROUP_STATUS_SKIPPED' ||
    n.groupStatus === 'GROUP_STATUS_CONDITIONALLY_SKIPPED' ||
    n.uiStatus === 'UI_NODE_STATUS_CACHED'
  ) {
    return true;
  }
  if (n.isSynthetic && n.cachedRingGroupId !== undefined) {
    return true;
  }
  return false;
}

interface SpanClockTiming {
  readonly traceTs: bigint;
  readonly rawTraceDur: bigint;
  readonly realStartNs?: bigint;
  readonly activeStartNs?: bigint;
}

function collectDirectRealNodes(
  nodes: ReadonlyArray<ProfilerTreeNode>,
  out: ProfilerTreeNode[],
  zeroMarkers: ProfilerTreeNode[],
): void {
  for (const n of nodes) {
    if (isZeroMarkerNode(n)) {
      zeroMarkers.push(n);
    } else if (n.isSynthetic && n.isComposableFrame) {
      collectDirectRealNodes(n.children, out, zeroMarkers);
    } else {
      out.push(n);
    }
  }
}

function compactRealSiblings(
  realNodes: ProfilerTreeNode[],
  containerActiveStart: bigint,
  containerActiveDur: bigint,
  containerRawStart: bigint,
  containerRawDur: bigint,
): void {
  if (realNodes.length === 0) return;

  const ordered = realNodes
    .slice()
    .sort((a, b) =>
      a.traceTs < b.traceTs
        ? -1
        : a.traceTs > b.traceTs
          ? 1
          : (a.sliceId ?? 0) - (b.sliceId ?? 0),
    );

  const containerActiveEnd = containerActiveStart + safeDur(containerActiveDur);
  const containerRawEnd = containerRawStart + safeDur(containerRawDur);

  let sumChildActive = 0n;
  for (const c of ordered) {
    sumChildActive += c.activeDurNs;
  }

  const rawGaps: bigint[] = [];
  let prevRawEnd = containerRawStart;
  let totalRawGap = 0n;
  for (const c of ordered) {
    const g = c.traceTs > prevRawEnd ? c.traceTs - prevRawEnd : 0n;
    rawGaps.push(g);
    totalRawGap += g;
    const cRawEnd = c.traceTs + c.realDurNs;
    if (cRawEnd > prevRawEnd) prevRawEnd = cRawEnd;
  }
  const rawTail =
    containerRawEnd > prevRawEnd ? containerRawEnd - prevRawEnd : 0n;
  totalRawGap += rawTail;

  const availSlack =
    containerActiveDur > sumChildActive
      ? containerActiveDur - sumChildActive
      : 0n;
  const scaleGaps = availSlack < totalRawGap && totalRawGap > 0n;

  let cursor = containerActiveStart;
  for (let i = 0; i < ordered.length; i++) {
    const c = ordered[i]!;
    const rawGap = rawGaps[i]!;
    const gap = scaleGaps ? (rawGap * availSlack) / totalRawGap : rawGap;
    const nextStart = cursor + gap;
    const clampedStart =
      nextStart < containerActiveStart
        ? containerActiveStart
        : nextStart > containerActiveEnd
          ? containerActiveEnd
          : nextStart;
    const maxAvail =
      containerActiveEnd > clampedStart
        ? containerActiveEnd - clampedStart
        : 0n;
    const nextDur = c.activeDurNs < maxAvail ? c.activeDurNs : maxAvail;

    (c as {ts: bigint}).ts = clampedStart;
    (c as {durNs: bigint}).durNs = nextDur;
    cursor = clampedStart + nextDur;

    const childReal: ProfilerTreeNode[] = [];
    const childMarkers: ProfilerTreeNode[] = [];
    collectDirectRealNodes(c.children, childReal, childMarkers);
    for (const m of childMarkers) {
      (m as {ts: bigint}).ts = clampedStart;
      (m as {durNs: bigint}).durNs = 0n;
    }
    compactRealSiblings(
      childReal,
      clampedStart,
      nextDur,
      c.traceTs,
      c.realDurNs,
    );
  }
}

function applyTreeClockMode(
  roots: ProfilerTreeNode[],
  pass: ComposePassRow,
  timingByNodeId: ReadonlyMap<string, SpanClockTiming>,
  subtractOverhead: boolean,
): {
  passDomainStart: bigint;
  passDomainDur: bigint;
  traceToBoundsOffsetNs: bigint;
} {
  const passRealDur = rowRealDur(pass);
  const passPausedDur = rowPausedDur(pass);
  const passActiveDur =
    passRealDur > passPausedDur ? passRealDur - passPausedDur : 0n;

  const primaryRealNodes: ProfilerTreeNode[] = [];
  const nestedRealNodes: ProfilerTreeNode[] = [];
  const collectAllReal = (list: ReadonlyArray<ProfilerTreeNode>) => {
    for (const n of list) {
      if (n.nestedPass !== undefined) {
        nestedRealNodes.push(n);
      } else if (!n.isSynthetic && n.sliceId !== undefined) {
        primaryRealNodes.push(n);
      }
      collectAllReal(n.children);
    }
  };
  collectAllReal(roots);

  const checkPool =
    primaryRealNodes.length > 0 ? primaryRealNodes : nestedRealNodes;
  const allHaveActiveStart =
    checkPool.length > 0 &&
    checkPool.every(
      (n) => timingByNodeId.get(n.id)?.activeStartNs !== undefined,
    );
  const allHaveRealStart =
    checkPool.length > 0 &&
    checkPool.every((n) => timingByNodeId.get(n.id)?.realStartNs !== undefined);

  const clampNestedInActiveHierarchy = (
    list: ReadonlyArray<ProfilerTreeNode>,
    parentActiveStart: bigint,
    parentActiveDur: bigint,
    parentTraceStart: bigint,
    parentTraceDur: bigint,
  ) => {
    for (const n of list) {
      if (n.nestedPass !== undefined) {
        const t = timingByNodeId.get(n.id);
        if (t?.activeStartNs !== undefined) {
          (n as {ts: bigint}).ts = t.activeStartNs;
          (n as {durNs: bigint}).durNs = n.activeDurNs;
        } else {
          const pEnd = parentActiveStart + parentActiveDur;
          let relOffset = 0n;
          if (parentTraceDur > 0n && n.traceTs > parentTraceStart) {
            relOffset =
              ((n.traceTs - parentTraceStart) * parentActiveDur) /
              parentTraceDur;
          }
          const start = clampBigInt(
            parentActiveStart + relOffset,
            parentActiveStart,
            pEnd,
          );
          const avail = pEnd > start ? pEnd - start : 0n;
          (n as {ts: bigint}).ts = start;
          (n as {durNs: bigint}).durNs =
            n.activeDurNs < avail ? n.activeDurNs : avail;
        }
        continue;
      }
      if (!n.isSynthetic && n.sliceId !== undefined) {
        const nTraceDur =
          timingByNodeId.get(n.id)?.rawTraceDur ?? safeDur(n.durNs);
        clampNestedInActiveHierarchy(
          n.children,
          n.ts,
          n.durNs,
          n.traceTs,
          nTraceDur,
        );
      } else {
        clampNestedInActiveHierarchy(
          n.children,
          parentActiveStart,
          parentActiveDur,
          parentTraceStart,
          parentTraceDur,
        );
      }
    }
  };

  if (subtractOverhead) {
    if (allHaveActiveStart) {
      for (const n of primaryRealNodes) {
        const t = timingByNodeId.get(n.id)!;
        (n as {ts: bigint}).ts = t.activeStartNs!;
        (n as {durNs: bigint}).durNs = n.activeDurNs;
      }
      const domainStart = pass.activeStartNs ?? pass.ts;
      clampNestedInActiveHierarchy(
        roots,
        domainStart,
        passActiveDur,
        pass.ts,
        safeDur(pass.dur),
      );
      return {
        passDomainStart: domainStart,
        passDomainDur: passActiveDur,
        traceToBoundsOffsetNs: 0n,
      };
    }

    // Legacy fallback compaction when spans do not carry activeStartNs
    const topReal: ProfilerTreeNode[] = [];
    const topMarkers: ProfilerTreeNode[] = [];
    collectDirectRealNodes(roots, topReal, topMarkers);
    for (const m of topMarkers) {
      (m as {ts: bigint}).ts = pass.ts;
      (m as {durNs: bigint}).durNs = 0n;
    }
    let effRawStart = pass.ts;
    let effRawEnd = pass.ts + passRealDur;
    for (const r of topReal) {
      if (r.traceTs < effRawStart) effRawStart = r.traceTs;
      const rEnd = r.traceTs + r.realDurNs;
      if (rEnd > effRawEnd) effRawEnd = rEnd;
    }
    const effRawDur =
      effRawEnd > effRawStart ? effRawEnd - effRawStart : passRealDur;
    const effActiveDur =
      effRawDur > passPausedDur ? effRawDur - passPausedDur : 0n;
    compactRealSiblings(
      topReal,
      effRawStart,
      effActiveDur,
      effRawStart,
      effRawDur,
    );
    return {
      passDomainStart: effRawStart,
      passDomainDur: effActiveDur,
      traceToBoundsOffsetNs: 0n,
    };
  }

  if (allHaveRealStart) {
    for (const n of primaryRealNodes) {
      const t = timingByNodeId.get(n.id)!;
      (n as {ts: bigint}).ts = t.realStartNs!;
      (n as {durNs: bigint}).durNs = n.realDurNs;
    }
    let traceToBoundsOffsetNs = 0n;
    if (pass.realStartNs !== undefined && pass.dur > 0n) {
      traceToBoundsOffsetNs =
        pass.realStartNs + passRealDur - (pass.ts + safeDur(pass.dur));
    } else {
      let foundNonZero = false;
      for (const n of checkPool) {
        const t = timingByNodeId.get(n.id)!;
        if (t.realStartNs !== undefined && t.rawTraceDur > 0n) {
          traceToBoundsOffsetNs =
            t.realStartNs + n.realDurNs - (t.traceTs + t.rawTraceDur);
          foundNonZero = true;
          break;
        }
      }
      if (!foundNonZero) {
        if (pass.realStartNs !== undefined) {
          traceToBoundsOffsetNs = pass.realStartNs - pass.ts;
        } else {
          for (const n of checkPool) {
            const t = timingByNodeId.get(n.id)!;
            if (t.realStartNs !== undefined) {
              traceToBoundsOffsetNs = t.realStartNs - t.traceTs;
              break;
            }
          }
        }
      }
    }
    const domainStart = pass.realStartNs ?? pass.ts;
    const clampNestedInRealHierarchy = (
      list: ReadonlyArray<ProfilerTreeNode>,
      parentRealStart: bigint,
      parentRealDur: bigint,
    ) => {
      for (const n of list) {
        if (n.nestedPass !== undefined) {
          const t = timingByNodeId.get(n.id);
          if (t?.realStartNs !== undefined) {
            (n as {ts: bigint}).ts = t.realStartNs;
            (n as {durNs: bigint}).durNs = n.realDurNs;
          } else {
            const pEnd = parentRealStart + parentRealDur;
            const shifted = clampBigInt(
              n.traceTs + traceToBoundsOffsetNs,
              parentRealStart,
              pEnd,
            );
            const avail = pEnd > shifted ? pEnd - shifted : 0n;
            (n as {ts: bigint}).ts = shifted;
            (n as {durNs: bigint}).durNs =
              n.realDurNs < avail ? n.realDurNs : avail;
          }
          continue;
        }
        if (!n.isSynthetic && n.sliceId !== undefined) {
          clampNestedInRealHierarchy(n.children, n.ts, n.durNs);
        } else {
          clampNestedInRealHierarchy(
            n.children,
            parentRealStart,
            parentRealDur,
          );
        }
      }
    };
    clampNestedInRealHierarchy(roots, domainStart, passRealDur);
    return {
      passDomainStart: domainStart,
      passDomainDur: passRealDur,
      traceToBoundsOffsetNs,
    };
  }

  for (const n of primaryRealNodes) {
    (n as {ts: bigint}).ts = n.traceTs;
    (n as {durNs: bigint}).durNs = n.realDurNs;
  }
  for (const n of nestedRealNodes) {
    (n as {ts: bigint}).ts = n.traceTs;
    (n as {durNs: bigint}).durNs = n.realDurNs;
  }
  return {
    passDomainStart: pass.ts,
    passDomainDur: passRealDur,
    traceToBoundsOffsetNs: 0n,
  };
}

export function filterClockSpansForShard(
  spans: ReadonlyArray<ComposeClockStateSpan>,
  preferredTrackName?: string,
): ComposeClockStateSpan[] {
  if (spans.length === 0) return [];
  const distinctTracks = new Set<string>();
  for (const s of spans) {
    distinctTracks.add(s.trackName ?? '');
  }
  if (preferredTrackName !== undefined && preferredTrackName.length > 0) {
    const match = preferredTrackName.match(/(\[[^\]]+\])$/);
    if (match) {
      const suffix = match[1]!;
      return spans.filter((s) => s.trackName?.endsWith(suffix));
    }
    const unsharded = spans.filter(
      (s) =>
        s.trackName !== undefined &&
        s.trackName.length > 0 &&
        !s.trackName.includes('['),
    );
    if (unsharded.length > 0) {
      return unsharded;
    }
    if (distinctTracks.size <= 1) {
      return spans.slice();
    }
    return [];
  }
  if (distinctTracks.size <= 1) {
    return spans.slice();
  }
  const firstTrack = spans[0]!.trackName ?? '';
  return spans.filter((s) => (s.trackName ?? '') === firstTrack);
}

export function alignClockSpansToTree(
  spans: ReadonlyArray<ComposeClockStateSpan>,
  tree: Pick<
    ProfilerTreeResult,
    'boundsStartTs' | 'boundsDurNs' | 'traceToBoundsOffsetNs'
  >,
): AlignedClockStateSpan[] {
  const winStart = tree.boundsStartTs;
  const winEnd =
    tree.boundsStartTs + (tree.boundsDurNs > 0n ? tree.boundsDurNs : 0n);
  if (winEnd <= winStart) return [];

  const aligned: AlignedClockStateSpan[] = [];
  for (const span of spans) {
    if (span.dur <= 0n) continue;
    const fullStart = span.ts + tree.traceToBoundsOffsetNs;
    const fullEnd = fullStart + span.dur;
    if (fullEnd <= winStart || fullStart >= winEnd) continue;
    const clippedStart = fullStart > winStart ? fullStart : winStart;
    const clippedEnd = fullEnd < winEnd ? fullEnd : winEnd;
    if (clippedEnd <= clippedStart) continue;
    aligned.push({
      sliceId: span.sliceId,
      startNs: clippedStart,
      endNs: clippedEnd,
      durNs: clippedEnd - clippedStart,
      fullStartNs: fullStart,
      fullDurNs: span.dur,
      state: span.state,
    });
  }
  aligned.sort((a, b) =>
    a.startNs < b.startNs
      ? -1
      : a.startNs > b.startNs
        ? 1
        : a.sliceId - b.sliceId,
  );
  return aligned;
}

function mergeAdjacentComposableSiblings(
  list: ProfilerTreeNode[],
  requireSynthetic: boolean,
): ProfilerTreeNode[] {
  const merged: ProfilerTreeNode[] = [];
  for (const item of list) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.isComposableFrame &&
      item.isComposableFrame &&
      (!requireSynthetic || (prev.isSynthetic && item.isSynthetic)) &&
      prev.cachedRingGroupId === undefined &&
      item.cachedRingGroupId === undefined &&
      prev.hostId === item.hostId &&
      prev.compositeKeyHash !== undefined &&
      prev.compositeKeyHash === item.compositeKeyHash
    ) {
      const prevEnd = prev.ts + prev.durNs;
      const itemEnd = item.ts + item.durNs;
      const newEnd = prevEnd > itemEnd ? prevEnd : itemEnd;
      const newStart = prev.ts < item.ts ? prev.ts : item.ts;
      (prev as {ts: bigint}).ts = newStart;
      (prev as {durNs: bigint}).durNs =
        newEnd > newStart ? newEnd - newStart : 0n;
      (prev as {realDurNs: bigint}).realDurNs = prev.realDurNs + item.realDurNs;
      (prev as {pausedDurNs: bigint}).pausedDurNs =
        prev.pausedDurNs + item.pausedDurNs;
      (prev as {activeDurNs: bigint}).activeDurNs =
        prev.activeDurNs + item.activeDurNs;
      (prev as {overheadNs: bigint}).overheadNs =
        prev.overheadNs + item.overheadNs;
      (prev as {subtreeApplyDurNs: bigint}).subtreeApplyDurNs =
        prev.subtreeApplyDurNs + item.subtreeApplyDurNs;
      (prev as {applyOpsCount: number}).applyOpsCount =
        prev.applyOpsCount + item.applyOpsCount;
      for (const wk of item.ownerWriteKeys) {
        prev.ownerWriteKeys.add(wk);
      }
      prev.children.push(...item.children);
    } else {
      merged.push(item);
    }
  }
  for (const mNode of merged) {
    if (mNode.children.length > 1) {
      const mergedKids = mergeAdjacentComposableSiblings(
        mNode.children,
        requireSynthetic,
      );
      mNode.children.length = 0;
      mNode.children.push(...mergedKids);
    }
  }
  return merged;
}

function finalizeNodeDurations(
  node: ProfilerTreeNode,
  subtractOverhead: boolean,
): bigint {
  let childSum = 0n;
  for (const child of node.children) {
    childSum += finalizeNodeDurations(child, subtractOverhead);
  }
  if (node.isSynthetic && node.isComposableFrame) {
    let sumReal = 0n;
    let sumPaused = 0n;
    let sumActive = 0n;
    let minTs: bigint | undefined;
    let maxEnd: bigint | undefined;
    for (const c of node.children) {
      sumReal += c.realDurNs;
      sumPaused += c.pausedDurNs;
      sumActive += c.activeDurNs;
      if (!isZeroMarkerNode(c)) {
        const cEnd = c.ts + safeDur(c.durNs);
        if (minTs === undefined || c.ts < minTs) minTs = c.ts;
        if (maxEnd === undefined || cEnd > maxEnd) maxEnd = cEnd;
      }
    }
    if (minTs !== undefined && maxEnd !== undefined) {
      (node as {ts: bigint}).ts = minTs;
      (node as {durNs: bigint}).durNs = maxEnd > minTs ? maxEnd - minTs : 0n;
    } else if (node.children.length > 0 && isZeroMarkerNode(node)) {
      (node as {ts: bigint}).ts = node.children[0]!.ts;
      (node as {durNs: bigint}).durNs = 0n;
    }
    (node as {realDurNs: bigint}).realDurNs = sumReal;
    (node as {pausedDurNs: bigint}).pausedDurNs = sumPaused;
    (node as {activeDurNs: bigint}).activeDurNs = sumActive;
    (node as {overheadNs: bigint}).overheadNs = sumPaused;
    (node as {adjustedDurNs: bigint}).adjustedDurNs = childSum;
    (node as {adjustedSelfDurNs: bigint}).adjustedSelfDurNs = 0n;
    return childSum;
  }
  const clampedDur = safeDur(node.durNs);
  (node as {durNs: bigint}).durNs = clampedDur;
  const adjusted = subtractOverhead ? node.activeDurNs : node.realDurNs;
  const selfDur = adjusted > childSum ? adjusted - childSum : 0n;
  (node as {adjustedDurNs: bigint}).adjustedDurNs = adjusted;
  (node as {adjustedSelfDurNs: bigint}).adjustedSelfDurNs = selfDur;
  return adjusted;
}

function assignFlameLayout(
  roots: ProfilerTreeNode[],
  passStartTs: bigint,
  passDurNs: bigint,
): {boundsStartTs: bigint; boundsDurNs: bigint} {
  const clampedPassDur = safeDur(passDurNs);
  const timedRoots = roots.filter((r) => !isZeroMarkerNode(r));
  const zeroRoots = roots.filter((r) => isZeroMarkerNode(r));

  let domainStart = passStartTs;
  let domainDurNs = clampedPassDur > 0n ? clampedPassDur : 1n;
  if (timedRoots.length > 0) {
    let minStart = timedRoots[0]!.ts;
    let maxEnd = timedRoots[0]!.ts + safeDur(timedRoots[0]!.durNs);
    for (let i = 1; i < timedRoots.length; i++) {
      const r = timedRoots[i]!;
      const rEnd = r.ts + safeDur(r.durNs);
      if (r.ts < minStart) minStart = r.ts;
      if (rEnd > maxEnd) maxEnd = rEnd;
    }
    if (maxEnd > minStart) {
      domainStart = minStart;
      domainDurNs = maxEnd - minStart;
    } else if (timedRoots.length === 1 && timedRoots[0]!.durNs === 0n) {
      domainStart = timedRoots[0]!.ts;
    }
  }
  const effectiveDomainDur = domainDurNs > 0n ? Number(domainDurNs) : 1;

  function layoutChildren(
    children: ProfilerTreeNode[],
    parentX: number,
    parentW: number,
    parentTsStart: bigint,
    parentDurNs: bigint,
  ): void {
    if (children.length === 0) return;

    const timed = children.filter((c) => !isZeroMarkerNode(c));
    const zeroDur = children.filter((c) => isZeroMarkerNode(c));

    // Position timed children faithfully within [parentX, parentX + parentW]
    const childDomainStart = parentDurNs > 0n ? parentTsStart : domainStart;
    const childDomainDur =
      parentDurNs > 0n ? Number(parentDurNs) : effectiveDomainDur;

    for (const c of timed) {
      const relStart = Math.max(
        0,
        Math.min(1, Number(c.ts - childDomainStart) / childDomainDur),
      );
      const relWidth = Math.max(
        1e-9,
        Math.min(1 - relStart, Number(c.durNs) / childDomainDur),
      );
      const desiredWidth = Math.min(
        parentW,
        Math.max(1e-9, relWidth * parentW),
      );
      c.xStartNorm = Math.min(
        parentX + relStart * parentW,
        Math.max(parentX, parentX + parentW - desiredWidth),
      );
      c.xWidthNorm = Math.max(
        0,
        Math.min(parentX + parentW - c.xStartNorm, desiredWidth),
      );
    }

    // Position zero-duration synthetic/instant markers (SKIPPED / CACHED)
    // in available parent span without obscuring timed siblings
    if (zeroDur.length > 0) {
      if (timed.length === 0) {
        if (zeroDur.length === 1) {
          zeroDur[0]!.xStartNorm = parentX;
          zeroDur[0]!.xWidthNorm = parentW;
        } else {
          const slotW = parentW / zeroDur.length;
          for (let i = 0; i < zeroDur.length; i++) {
            zeroDur[i]!.xStartNorm = parentX + i * slotW;
            zeroDur[i]!.xWidthNorm = Math.max(1e-9, slotW * 0.96);
          }
        }
      } else {
        // Find free gap intervals inside [parentX, parentX + parentW]
        const sortedTimed = timed
          .slice()
          .sort((a, b) => a.xStartNorm - b.xStartNorm);
        const gaps: Array<{start: number; width: number}> = [];
        let cursor = parentX;
        const parentEnd = parentX + parentW;
        for (const t of sortedTimed) {
          if (t.xStartNorm > cursor + 0.002) {
            gaps.push({start: cursor, width: t.xStartNorm - cursor});
          }
          cursor = Math.max(cursor, t.xStartNorm + t.xWidthNorm);
        }
        if (parentEnd > cursor + 0.002) {
          gaps.push({start: cursor, width: parentEnd - cursor});
        }
        const totalGap = gaps.reduce((acc, g) => acc + g.width, 0);
        if (totalGap >= zeroDur.length * 0.01) {
          let idx = 0;
          for (const g of gaps) {
            const countHere = Math.max(
              1,
              Math.round((g.width / totalGap) * zeroDur.length),
            );
            const sliceCount = Math.min(countHere, zeroDur.length - idx);
            if (sliceCount <= 0) break;
            const w = g.width / sliceCount;
            for (let j = 0; j < sliceCount; j++) {
              const node = zeroDur[idx++]!;
              node.xStartNorm = g.start + j * w;
              node.xWidthNorm = Math.max(1e-9, w * 0.94);
            }
          }
          while (idx < zeroDur.length) {
            const lastGap = gaps[gaps.length - 1]!;
            const node = zeroDur[idx++]!;
            node.xStartNorm = lastGap.start;
            node.xWidthNorm = Math.max(1e-9, lastGap.width * 0.9);
          }
        } else {
          // Timed children fill nearly 100% of parent; scale timed down slightly to reserve
          // a compact right-hand marker strip for zero-duration skipped siblings.
          const markerStripW = Math.min(
            parentW * 0.25,
            Math.max(0.04 * parentW, zeroDur.length * 0.02 * parentW),
          );
          const timedScale =
            (parentW - markerStripW) / Math.max(0.0001, parentW);
          for (const t of timed) {
            t.xStartNorm = parentX + (t.xStartNorm - parentX) * timedScale;
            t.xWidthNorm = Math.max(1e-9, t.xWidthNorm * timedScale);
          }
          const stripStart = parentX + parentW - markerStripW;
          const eachW = markerStripW / zeroDur.length;
          for (let i = 0; i < zeroDur.length; i++) {
            const zStart = stripStart + i * eachW;
            zeroDur[i]!.xStartNorm = zStart;
            zeroDur[i]!.xWidthNorm = Math.min(
              Math.max(1e-9, parentX + parentW - zStart),
              Math.max(1e-9, eachW * 0.94),
            );
          }
        }
      }
    }

    for (const c of children) {
      if (parentW <= 0) {
        c.xStartNorm = parentX;
        c.xWidthNorm = 0;
      } else {
        const parentEnd = parentX + parentW;
        const clampedStart = Math.max(
          parentX,
          Math.min(parentEnd, c.xStartNorm),
        );
        const availW = Math.max(0, parentEnd - clampedStart);
        c.xStartNorm = clampedStart;
        c.xWidthNorm = Math.max(0, Math.min(availW, c.xWidthNorm));
      }
      layoutChildren(c.children, c.xStartNorm, c.xWidthNorm, c.ts, c.durNs);
    }
  }

  // Layout roots
  if (timedRoots.length > 0 && zeroRoots.length > 0) {
    // Mixed timed and zero-dur roots: reserve right strip for zero-dur roots
    const markerStripW = Math.min(
      0.25,
      Math.max(0.04, zeroRoots.length * 0.04),
    );
    const timedScale = 1 - markerStripW;
    for (const r of timedRoots) {
      const relStart = Math.max(
        0,
        Math.min(1, Number(r.ts - domainStart) / effectiveDomainDur),
      );
      const relWidth = Math.max(
        1e-9,
        Math.min(1 - relStart, Number(r.durNs) / effectiveDomainDur),
      );
      r.xStartNorm = relStart * timedScale;
      r.xWidthNorm = Math.max(1e-9, relWidth * timedScale);
      layoutChildren(r.children, r.xStartNorm, r.xWidthNorm, r.ts, r.durNs);
    }
    const eachW = markerStripW / zeroRoots.length;
    for (let i = 0; i < zeroRoots.length; i++) {
      const r = zeroRoots[i]!;
      r.xStartNorm = timedScale + i * eachW;
      r.xWidthNorm = Math.max(1e-9, eachW * 0.96);
      layoutChildren(r.children, r.xStartNorm, r.xWidthNorm, r.ts, r.durNs);
    }
  } else {
    for (const r of timedRoots) {
      const relStart = Math.max(
        0,
        Math.min(1, Number(r.ts - domainStart) / effectiveDomainDur),
      );
      const relWidth = Math.max(
        1e-9,
        Math.min(1 - relStart, Number(r.durNs) / effectiveDomainDur),
      );
      r.xStartNorm = relStart;
      r.xWidthNorm = relWidth;
      layoutChildren(r.children, r.xStartNorm, r.xWidthNorm, r.ts, r.durNs);
    }
    if (zeroRoots.length > 0) {
      if (zeroRoots.length === 1) {
        const r = zeroRoots[0]!;
        r.xStartNorm = 0;
        r.xWidthNorm = 1;
        layoutChildren(r.children, r.xStartNorm, r.xWidthNorm, r.ts, r.durNs);
      } else {
        const w = 1 / zeroRoots.length;
        for (let i = 0; i < zeroRoots.length; i++) {
          const r = zeroRoots[i]!;
          r.xStartNorm = i * w;
          r.xWidthNorm = Math.max(1e-9, w * 0.96);
          layoutChildren(r.children, r.xStartNorm, r.xWidthNorm, r.ts, r.durNs);
        }
      }
    }
  }
  return {boundsStartTs: domainStart, boundsDurNs: domainDurNs};
}

function assignDepthsAndCollect(roots: ProfilerTreeNode[]): {
  allNodes: ProfilerTreeNode[];
  nodeById: Map<string, ProfilerTreeNode>;
  maxDepth: number;
} {
  const allNodes: ProfilerTreeNode[] = [];
  const nodeById = new Map<string, ProfilerTreeNode>();
  let maxDepth = 0;

  function dfs(
    node: ProfilerTreeNode,
    depth: number,
    parent?: ProfilerTreeNode,
  ): void {
    (node as {depth: number}).depth = depth;
    node.parent = parent;
    if (depth > maxDepth) maxDepth = depth;
    allNodes.push(node);
    nodeById.set(node.id, node);
    for (const child of node.children) {
      dfs(child, depth + 1, node);
    }
  }

  for (const r of roots) {
    dfs(r, 0, undefined);
  }
  return {allNodes, nodeById, maxDepth};
}

// ============================================================================
// Apply Op Categorization
// ============================================================================

export function applyOpColor(
  kind: ComposeApplyOpKind | undefined,
  isComposableFrame = false,
  isHover = false,
): string {
  if (isComposableFrame) {
    return isHover ? '#5b8ec2' : '#4a7fb5';
  }
  switch (kind) {
    case 'APPLY_OP_INSERT_NODE':
    case 'APPLY_OP_ATTACH_NODE':
    case 'APPLY_OP_UPDATE_NODE':
    case 'APPLY_OP_REMOVE_NODE':
    case 'APPLY_OP_MOVE_NODE':
    case 'APPLY_OP_REUSE_NODE':
      return '#2f7d4f';
    case 'APPLY_OP_APPLIER_NAV':
    case 'APPLY_OP_SLOT_NAV':
      return '#6e7b8b';
    case 'APPLY_OP_REMEMBER_QUEUE':
    case 'APPLY_OP_ON_REMEMBERED':
    case 'APPLY_OP_ON_FORGOTTEN':
    case 'APPLY_OP_ON_ABANDONED':
    case 'APPLY_OP_SIDE_EFFECT':
    case 'APPLY_OP_MODIFIER_SIDE_EFFECT':
    case 'APPLY_OP_ON_END_CHANGES':
    case 'APPLY_OP_FRAME_END_CALLBACK':
      return '#9c8221';
    case 'APPLY_OP_SLOT_WRITE':
    case 'APPLY_OP_INSERT_SLOTS':
    case 'APPLY_OP_DEACTIVATE_GROUP':
    case 'APPLY_OP_REMOVE_GROUP':
    case 'APPLY_OP_MOVABLE_CONTENT':
    case 'APPLY_OP_END_SCOPE':
    case 'APPLY_OP_APPLY_CHANGELIST':
    case 'APPLY_OP_UNSPECIFIED':
    default:
      return '#2c7a8c';
  }
}

export function categorizeApplyOp(kind: ComposeApplyOpKind): ApplyOpCategory {
  switch (kind) {
    case 'APPLY_OP_INSERT_NODE':
    case 'APPLY_OP_ATTACH_NODE':
      return 'Node Insert/Attach';
    case 'APPLY_OP_UPDATE_NODE':
      return 'Node Update';
    case 'APPLY_OP_REUSE_NODE':
    case 'APPLY_OP_REMOVE_NODE':
    case 'APPLY_OP_MOVE_NODE':
      return 'Node Reuse/Remove/Move';
    case 'APPLY_OP_SLOT_WRITE':
      return 'Slot Writes';
    case 'APPLY_OP_INSERT_SLOTS':
    case 'APPLY_OP_MOVABLE_CONTENT':
    case 'APPLY_OP_DEACTIVATE_GROUP':
    case 'APPLY_OP_REMOVE_GROUP':
    case 'APPLY_OP_END_SCOPE':
    case 'APPLY_OP_APPLY_CHANGELIST':
      return 'Slot Insert / Group / Movable';
    case 'APPLY_OP_APPLIER_NAV':
    case 'APPLY_OP_SLOT_NAV':
      return 'Cursor Navigation';
    case 'APPLY_OP_REMEMBER_QUEUE':
      return 'Remember / Effect Queue';
    case 'APPLY_OP_ON_END_CHANGES':
    case 'APPLY_OP_MODIFIER_SIDE_EFFECT':
      return 'onEndApplyChanges / Modifier.Node.sideEffect';
    case 'APPLY_OP_ON_REMEMBERED':
      return 'onRemembered';
    case 'APPLY_OP_ON_FORGOTTEN':
      return 'onForgotten';
    case 'APPLY_OP_ON_ABANDONED':
      return 'onAbandoned';
    case 'APPLY_OP_SIDE_EFFECT':
      return 'SideEffect';
    case 'APPLY_OP_FRAME_END_CALLBACK':
      return 'Frame-End Callbacks';
    default:
      return 'Slot Insert / Group / Movable';
  }
}

export function summarizeApplyOps(
  ops: ReadonlyArray<ComposeApplySpanRow>,
  totalPassDurNs: bigint,
  subtractOverhead = true,
): ApplyCategorySummary[] {
  const opDurFor = (op: ComposeApplySpanRow): bigint =>
    subtractOverhead ? rowActiveDur(op) : rowRealDur(op);

  const parentIds = new Set<number>();
  const directChildDurByParent = new Map<number, bigint>();
  for (const op of ops) {
    if (op.parentSliceId !== undefined) {
      parentIds.add(op.parentSliceId);
      const d = opDurFor(op);
      directChildDurByParent.set(
        op.parentSliceId,
        (directChildDurByParent.get(op.parentSliceId) ?? 0n) + d,
      );
    }
  }

  const byCategory = new Map<ApplyOpCategory, ComposeApplySpanRow[]>();
  const durByCategory = new Map<ApplyOpCategory, bigint>();

  const pushToCategory = (cat: ApplyOpCategory, op: ComposeApplySpanRow) => {
    let list = byCategory.get(cat);
    if (!list) {
      list = [];
      byCategory.set(cat, list);
    }
    list.push(op);
    const opDur = opDurFor(op);
    const childDur = directChildDurByParent.get(op.sliceId) ?? 0n;
    const exclusiveDur = opDur > childDur ? opDur - childDur : 0n;
    durByCategory.set(cat, (durByCategory.get(cat) ?? 0n) + exclusiveDur);
  };

  for (const op of ops) {
    // Skip phase container slices (APPLY_OP_UNSPECIFIED that wrap child ops)
    // so container durations are not double-counted or misclassified as Slot Ops.
    if (op.kind === 'APPLY_OP_UNSPECIFIED') {
      if (parentIds.has(op.sliceId)) continue;
      // Unnested phase slice with no child ops: infer category from phase name if possible
      const lower = op.name.toLowerCase();
      let inferred: ApplyOpCategory | undefined;
      if (lower.includes('onremembered')) inferred = 'onRemembered';
      else if (lower.includes('onforgotten')) inferred = 'onForgotten';
      else if (lower.includes('onabandoned')) inferred = 'onAbandoned';
      else if (lower.includes('sideeffect')) inferred = 'SideEffect';
      else if (lower.includes('endapply') || lower.includes('onendchanges')) {
        inferred = 'onEndApplyChanges / Modifier.Node.sideEffect';
      }
      if (!inferred) continue;
      pushToCategory(inferred, op);
      continue;
    }
    pushToCategory(categorizeApplyOp(op.kind), op);
  }

  const clampedPassDur = safeDur(totalPassDurNs);
  const denom = clampedPassDur > 0n ? Number(clampedPassDur) : 1;
  const summaries: ApplyCategorySummary[] = [];
  for (const [category, items] of byCategory) {
    const totalDurNs = durByCategory.get(category) ?? 0n;
    summaries.push({
      category,
      count: items.length,
      totalDurNs,
      pctOfPass: Math.min(100, (Number(totalDurNs) / denom) * 100),
      items,
    });
  }
  summaries.sort((a, b) =>
    b.totalDurNs > a.totalDurNs ? 1 : b.totalDurNs < a.totalDurNs ? -1 : 0,
  );
  return summaries;
}

function computeNonOverlappingApplyDurNs(
  ops: ReadonlyArray<ComposeApplySpanRow>,
  subtractOverhead = true,
): bigint {
  const opIds = new Set<number>();
  for (const op of ops) opIds.add(op.sliceId);
  let total = 0n;
  for (const op of ops) {
    // Sum only top-level apply slices within this set so container + child never double-counts
    if (op.parentSliceId === undefined || !opIds.has(op.parentSliceId)) {
      total += subtractOverhead ? rowActiveDur(op) : rowRealDur(op);
    }
  }
  return total;
}

// ============================================================================
// Invalidating Writes Attribution (Recompose & UI Passes)
// ============================================================================

export function attributeInvalidatingWrites(
  roots: ProfilerTreeNode[],
  stateEvents: ReadonlyArray<ComposeStateEventRow>,
  passKind: ComposePassKind,
): StateWriteAttribution[] {
  // Index state events by stateId and indirectStateId (excluding stateId === 0 direct invalidations)
  const writesByStateId = new Map<number, ComposeStateEventRow>();
  const readsByStateId = new Map<number, ComposeStateEventRow[]>();
  const readsByIndirectStateId = new Map<number, ComposeStateEventRow[]>();
  const indirectNameById = new Map<number, string>();
  const writesByFlowTarget = new Map<number, ComposeStateEventRow[]>();
  const directByGroupHash = new Map<string, ComposeStateEventRow>();
  const directByNodeId = new Map<number, ComposeStateEventRow>();

  for (const ev of stateEvents) {
    if (
      ev.kind === 'STATE_WRITE' ||
      ev.kind === 'DIRECT_SCOPE_INVALIDATION' ||
      ev.kind === 'DIRECT_UI_INVALIDATION'
    ) {
      if (ev.stateId !== 0) {
        const prev = writesByStateId.get(ev.stateId);
        if (!prev || ev.ts > prev.ts) {
          writesByStateId.set(ev.stateId, ev);
        }
      } else {
        if (ev.compositeKeyHash !== undefined && ev.compositeKeyHash !== 0n) {
          directByGroupHash.set(
            `${ev.hostId}:${ev.compositeKeyHash.toString()}`,
            ev,
          );
        }
        if (ev.nodeId !== undefined && ev.nodeId !== 0) {
          directByNodeId.set(ev.nodeId, ev);
        }
      }
      for (const targetSliceId of ev.outgoingFlowSliceIds) {
        let list = writesByFlowTarget.get(targetSliceId);
        if (!list) {
          list = [];
          writesByFlowTarget.set(targetSliceId, list);
        }
        list.push(ev);
      }
    } else if (ev.kind.startsWith('STATE_READ_')) {
      if (ev.stateId !== 0) {
        let arr = readsByStateId.get(ev.stateId);
        if (!arr) {
          arr = [];
          readsByStateId.set(ev.stateId, arr);
        }
        arr.push(ev);
      }
      if (ev.indirectStateId !== undefined && ev.indirectStateId !== 0) {
        let arr = readsByIndirectStateId.get(ev.indirectStateId);
        if (!arr) {
          arr = [];
          readsByIndirectStateId.set(ev.indirectStateId, arr);
        }
        arr.push(ev);
        if (ev.stateDisplayName.length > 0 || ev.name.length > 0) {
          indirectNameById.set(
            ev.indirectStateId,
            ev.stateDisplayName || ev.name,
          );
        }
      }
    }
  }

  interface MutableWriteAcc {
    writeKey: string;
    stateId: number;
    indirectStateId?: number;
    stateDisplayName: string;
    indirectStateName?: string;
    writeEvent?: ComposeStateEventRow;
    readEvents: ComposeStateEventRow[];
    regions: InvalidationRegionSummary[];
    ownedNodeIds: Set<string>;
    boundaryNodeIds: Set<string>;
  }

  const accMap = new Map<string, MutableWriteAcc>();

  function mergeReadEvents(
    stateId: number,
    indirectStateId?: number,
  ): ComposeStateEventRow[] {
    const merged: ComposeStateEventRow[] = [];
    const seenSliceIds = new Set<number>();
    const addAll = (list: ReadonlyArray<ComposeStateEventRow> | undefined) => {
      if (!list) return;
      for (const ev of list) {
        if (!seenSliceIds.has(ev.sliceId)) {
          seenSliceIds.add(ev.sliceId);
          merged.push(ev);
        }
      }
    };
    if (indirectStateId !== undefined) {
      addAll(readsByIndirectStateId.get(indirectStateId));
      addAll(readsByStateId.get(indirectStateId));
    }
    addAll(readsByStateId.get(stateId));
    return merged;
  }

  function ensureAcc(
    stateId: number,
    indirectStateId?: number,
  ): MutableWriteAcc {
    const writeKey =
      indirectStateId !== undefined
        ? `${stateId}->${indirectStateId}`
        : `${stateId}`;
    let acc = accMap.get(writeKey);
    if (!acc) {
      const writeEv = writesByStateId.get(stateId);
      const reads = mergeReadEvents(stateId, indirectStateId);
      const fallbackName =
        writeEv?.stateDisplayName ||
        readsByStateId.get(stateId)?.[0]?.stateDisplayName ||
        `State#${stateId}`;
      const indirectStateName =
        indirectStateId !== undefined
          ? (indirectNameById.get(indirectStateId) ??
            readsByStateId.get(indirectStateId)?.[0]?.stateDisplayName ??
            `DerivedState#${indirectStateId}`)
          : undefined;
      acc = {
        writeKey,
        stateId,
        indirectStateId,
        stateDisplayName: fallbackName,
        indirectStateName,
        writeEvent: writeEv,
        readEvents: reads,
        regions: [],
        ownedNodeIds: new Set<string>(),
        boundaryNodeIds: new Set<string>(),
      };
      accMap.set(writeKey, acc);
    }
    return acc;
  }

  function ensureDirectAcc(
    ev?: ComposeStateEventRow,
    fallbackKey?: string,
    fallbackLabel?: string,
  ): MutableWriteAcc {
    const writeKey = ev
      ? `direct:${ev.sliceId}`
      : (fallbackKey ?? 'direct:unknown');
    let acc = accMap.get(writeKey);
    if (!acc) {
      const defaultLabel =
        ev?.kind === 'DIRECT_SCOPE_INVALIDATION'
          ? 'Direct scope invalidation'
          : ev?.kind === 'DIRECT_UI_INVALIDATION'
            ? 'Direct UI invalidation'
            : 'Direct invalidation';
      acc = {
        writeKey,
        stateId: 0,
        stateDisplayName:
          ev?.stateDisplayName || ev?.name || fallbackLabel || defaultLabel,
        writeEvent: ev,
        readEvents: [],
        regions: [],
        ownedNodeIds: new Set<string>(),
        boundaryNodeIds: new Set<string>(),
      };
      accMap.set(writeKey, acc);
    }
    return acc;
  }

  function isStoppingBoundary(node: ProfilerTreeNode): boolean {
    if (
      node.groupStatus === 'GROUP_STATUS_SKIPPED' ||
      node.groupStatus === 'GROUP_STATUS_CONDITIONALLY_SKIPPED' ||
      node.groupStatus === 'GROUP_STATUS_PAUSED'
    ) {
      return true;
    }
    if (node.uiStatus === 'UI_NODE_STATUS_CACHED') {
      return true;
    }
    return false;
  }

  function isInvalidationRootNode(node: ProfilerTreeNode): boolean {
    return (
      node.groupStatus === 'GROUP_STATUS_INVALIDATED' ||
      node.uiStatus === 'UI_NODE_STATUS_INVALIDATED'
    );
  }

  const uiPassFlag = isUiPass(passKind);

  function countDescendantsInRegion(node: ProfilerTreeNode): number {
    if (node.nestedPass !== undefined) return 0;
    // In UI passes, count LayoutNodes (not synthetic @Composable wrapper annotations);
    // in Recompose passes, count every composable group in the region until stopping boundaries.
    let count = uiPassFlag
      ? node.uiRole === 'UI_ROLE_LAYOUT_NODE'
        ? 1
        : 0
      : 1;
    for (const child of node.children) {
      if (isStoppingBoundary(child) || isInvalidationRootNode(child)) {
        continue;
      }
      count += countDescendantsInRegion(child);
    }
    return count;
  }

  function walk(
    node: ProfilerTreeNode,
    inheritedKeys: ReadonlyArray<string>,
  ): void {
    if (node.nestedPass !== undefined) return;
    if (isStoppingBoundary(node)) {
      if (inheritedKeys.length > 0) {
        (node as {isTerminationBoundary: boolean}).isTerminationBoundary = true;
        for (const wk of inheritedKeys) {
          accMap.get(wk)?.boundaryNodeIds.add(node.id);
        }
      }
      // Attribution stops at skipped / cached boundary; children must establish their own root
      for (const child of node.children) {
        walk(child, []);
      }
      return;
    }

    let currentKeys = inheritedKeys;

    if (isInvalidationRootNode(node)) {
      (node as {isInvalidationRoot: boolean}).isInvalidationRoot = true;
      const rootWriteKeys: string[] = [];
      const seenWriteKeys = new Set<string>();
      const pushKey = (k: string) => {
        if (!seenWriteKeys.has(k)) {
          seenWriteKeys.add(k);
          rootWriteKeys.push(k);
        }
      };

      const nonZeroStateIds = node.invalidatingStateIds.filter(
        (sid) => sid !== 0,
      );
      const flowWrites =
        node.sliceId !== undefined
          ? (writesByFlowTarget.get(node.sliceId) ?? [])
          : [];

      if (nonZeroStateIds.length > 0) {
        const leafIds = nonZeroStateIds.filter((sid) =>
          writesByStateId.has(sid),
        );
        const nonWriteIds = nonZeroStateIds.filter(
          (sid) => !writesByStateId.has(sid),
        );
        const indirectIds = nonWriteIds.filter(
          (id) =>
            readsByIndirectStateId.has(id) ||
            readsByStateId.has(id) ||
            indirectNameById.has(id),
        );

        if (leafIds.length > 0 && indirectIds.length > 0) {
          // DerivedState / ComputedState chain: pair leaf STATE_WRITE(s) with derived indirect ID
          // without creating a bogus standalone write entry for the derived state.
          const targetIndirect = indirectIds[indirectIds.length - 1]!;
          for (const leafId of leafIds) {
            pushKey(ensureAcc(leafId, targetIndirect).writeKey);
          }
        } else if (leafIds.length > 0) {
          for (const leafId of leafIds) {
            const matchingFlow = flowWrites.find((fw) => fw.stateId === leafId);
            pushKey(ensureAcc(leafId, matchingFlow?.indirectStateId).writeKey);
          }
        } else {
          const nonZeroFlows = flowWrites.filter((fw) => fw.stateId !== 0);
          if (nonZeroFlows.length > 0) {
            for (const fw of nonZeroFlows) {
              const targetIndirect = nonZeroStateIds.find(
                (id) =>
                  id !== fw.stateId &&
                  (readsByIndirectStateId.has(id) ||
                    readsByStateId.has(id) ||
                    indirectNameById.has(id)),
              );
              pushKey(
                ensureAcc(fw.stateId, targetIndirect ?? fw.indirectStateId)
                  .writeKey,
              );
            }
          } else {
            for (const sid of nonZeroStateIds) {
              pushKey(ensureAcc(sid).writeKey);
            }
          }
        }
      }

      if (rootWriteKeys.length === 0 && flowWrites.length > 0) {
        for (const flowEv of flowWrites) {
          if (flowEv.stateId !== 0) {
            const acc = ensureAcc(flowEv.stateId, flowEv.indirectStateId);
            pushKey(acc.writeKey);
          } else {
            const acc = ensureDirectAcc(flowEv);
            pushKey(acc.writeKey);
          }
        }
      }

      if (rootWriteKeys.length === 0 && node.invalidatingStateIds.includes(0)) {
        const directEv =
          (node.compositeKeyHash !== undefined
            ? directByGroupHash.get(
                `${node.hostId}:${node.compositeKeyHash.toString()}`,
              )
            : undefined) ??
          (node.nodeId !== undefined
            ? directByNodeId.get(node.nodeId)
            : undefined);
        const acc = ensureDirectAcc(
          directEv,
          directEv ? undefined : `direct:node:${node.id}`,
          'Direct scope invalidation',
        );
        pushKey(acc.writeKey);
      }

      // If a UI cause without state_id triggered this root (e.g. structural/constraints),
      // synthesize a cause attribution bucket if no state id was recorded
      if (
        rootWriteKeys.length === 0 &&
        uiPassFlag &&
        node.causes &&
        node.causes.length > 0
      ) {
        const causeLabel = node.causes[0]!;
        const syntheticKey = `cause:${causeLabel}`;
        let acc = accMap.get(syntheticKey);
        if (!acc) {
          acc = {
            writeKey: syntheticKey,
            stateId: -1,
            stateDisplayName: causeLabel,
            readEvents: [],
            regions: [],
            ownedNodeIds: new Set<string>(),
            boundaryNodeIds: new Set<string>(),
          };
          accMap.set(syntheticKey, acc);
        }
        pushKey(syntheticKey);
      }

      if (rootWriteKeys.length > 0) {
        currentKeys = rootWriteKeys;
        const inheritedSet = new Set(inheritedKeys);
        const regionCount = countDescendantsInRegion(node);
        for (const wk of rootWriteKeys) {
          if (inheritedSet.has(wk)) continue;
          const acc = accMap.get(wk)!;
          acc.regions.push({
            nodeId: node.id,
            sliceId: node.sliceId,
            label: node.label,
            modifierOrPolicy: node.modifierOrPolicyName,
            affectedCount: regionCount,
          });
        }
      }
    }

    for (const wk of currentKeys) {
      node.ownerWriteKeys.add(wk);
      accMap.get(wk)?.ownedNodeIds.add(node.id);
    }

    for (const child of node.children) {
      walk(child, currentKeys);
    }
  }

  for (const r of roots) {
    walk(r, []);
  }

  const result: StateWriteAttribution[] = [];
  let idx = 0;
  for (const acc of accMap.values()) {
    result.push({
      ...acc,
      color: colorForWriteIndex(idx++),
    });
  }
  result.sort((a, b) => b.ownedNodeIds.size - a.ownedNodeIds.size);
  return result;
}

// ============================================================================
// Nested Pass Detection & Tree Attachment
// ============================================================================

export function findNestedPassesForPass(
  outerPass: ComposePassRow,
  allPasses: ReadonlyArray<ComposePassRow>,
): ComposePassRow[] {
  if (outerPass.dur <= 0n) return [];
  const outerEnd = outerPass.ts + outerPass.dur;
  const candidates = allPasses
    .filter(
      (p) =>
        p.upid === outerPass.upid &&
        p.passId !== outerPass.passId &&
        (p.utid === undefined ||
          outerPass.utid === undefined ||
          p.utid === outerPass.utid) &&
        p.dur > 0n &&
        p.ts >= outerPass.ts &&
        p.ts + p.dur <= outerEnd &&
        p.dur < outerPass.dur,
    )
    .sort((a, b) => {
      if (a.ts < b.ts) return -1;
      if (a.ts > b.ts) return 1;
      if (a.dur > b.dur) return -1;
      if (a.dur < b.dur) return 1;
      return a.sliceId - b.sliceId;
    });

  const direct: ComposePassRow[] = [];
  let bestEndPass: ComposePassRow | undefined;
  let bestEndNs = 0n;
  for (const cand of candidates) {
    const candEnd = cand.ts + cand.dur;
    if (
      bestEndPass !== undefined &&
      cand.ts >= bestEndPass.ts &&
      candEnd <= bestEndNs &&
      cand.dur < bestEndPass.dur
    ) {
      continue;
    }
    direct.push(cand);
    if (bestEndPass === undefined || candEnd > bestEndNs) {
      bestEndPass = cand;
      bestEndNs = candEnd;
    }
  }
  return direct;
}

export function findEnclosingPass(
  innerPass: ComposePassRow,
  allPasses: ReadonlyArray<ComposePassRow>,
): ComposePassRow | undefined {
  if (innerPass.dur <= 0n) return undefined;
  const innerEnd = innerPass.ts + innerPass.dur;
  let best: ComposePassRow | undefined;
  for (const p of allPasses) {
    if (
      p.upid !== innerPass.upid ||
      p.passId === innerPass.passId ||
      (p.utid !== undefined &&
        innerPass.utid !== undefined &&
        p.utid !== innerPass.utid) ||
      p.dur <= innerPass.dur ||
      p.ts > innerPass.ts ||
      p.ts + p.dur < innerEnd
    ) {
      continue;
    }
    if (
      best === undefined ||
      p.dur < best.dur ||
      (p.dur === best.dur && p.sliceId < best.sliceId)
    ) {
      best = p;
    }
  }
  return best;
}

export function nestedPassDisplayLabel(np: ComposePassRow): string {
  if (np.passKind === 'COMPOSE_PASS_DEACTIVATE') return 'Deactivate';
  if (np.passKind === 'COMPOSE_PASS_RECORD_CHANGES') return 'Record changes';
  return passKindFamilyLabel(np.passKind);
}

function attachNestedPassNodes(
  baseRoots: ProfilerTreeNode[],
  nestedPasses: ReadonlyArray<ComposePassRow> | undefined,
  timingByNodeId: Map<string, SpanClockTiming>,
): void {
  if (!nestedPasses || nestedPasses.length === 0) return;

  const sortSiblings = (list: ProfilerTreeNode[]) => {
    list.sort((a, b) =>
      a.traceTs < b.traceTs
        ? -1
        : a.traceTs > b.traceTs
          ? 1
          : (a.sliceId ?? 0) - (b.sliceId ?? 0),
    );
  };

  const findDeepestEnclosing = (
    list: ReadonlyArray<ProfilerTreeNode>,
    npStart: bigint,
    npEnd: bigint,
    depth: number,
  ): {node: ProfilerTreeNode; depth: number; dur: bigint} | undefined => {
    let best: {node: ProfilerTreeNode; depth: number; dur: bigint} | undefined;
    for (const n of list) {
      if (n.nestedPass !== undefined) continue;
      const traceDur =
        timingByNodeId.get(n.id)?.rawTraceDur ?? safeDur(n.durNs);
      const nEnd = n.traceTs + traceDur;
      const contains = traceDur > 0n && n.traceTs <= npStart && npEnd <= nEnd;
      let cand:
        {node: ProfilerTreeNode; depth: number; dur: bigint} | undefined;
      if (contains || n.isSynthetic) {
        const childHit = findDeepestEnclosing(
          n.children,
          npStart,
          npEnd,
          depth + 1,
        );
        if (childHit) {
          cand = childHit;
        } else if (contains) {
          cand = {node: n, depth, dur: traceDur};
        }
      }
      if (
        cand &&
        (best === undefined ||
          cand.dur < best.dur ||
          (cand.dur === best.dur && cand.depth > best.depth))
      ) {
        best = cand;
      }
    }
    return best;
  };

  const modifiedLists = new Set<ProfilerTreeNode[]>();

  for (const np of nestedPasses) {
    const traceDur = safeDur(np.dur);
    if (traceDur <= 0n) continue;
    const realDur = rowRealDur(np);
    const pausedDur = rowPausedDur(np);
    const activeDur = realDur > pausedDur ? realDur - pausedDur : 0n;
    const nodeId = `nested-pass:${np.upid}:${np.passId.toString()}`;
    timingByNodeId.set(nodeId, {
      traceTs: np.ts,
      rawTraceDur: traceDur,
      realStartNs: np.realStartNs,
      activeStartNs: np.activeStartNs,
    });

    const npNode: ProfilerTreeNode = {
      id: nodeId,
      sliceId: np.sliceId,
      label: nestedPassDisplayLabel(np),
      depth: 0,
      traceTs: np.ts,
      ts: np.ts,
      durNs: traceDur,
      realDurNs: realDur,
      pausedDurNs: pausedDur,
      activeDurNs: activeDur,
      overheadNs: pausedDur,
      adjustedDurNs: realDur,
      adjustedSelfDurNs: realDur,
      hostId: np.hostId,
      isComposableFrame: false,
      isSynthetic: false,
      nestedPass: np,
      invalidatingStateIds: [],
      incomingFlowSliceIds: [],
      selfApplyDurNs: 0n,
      subtreeApplyDurNs: 0n,
      applyOpsCount: 0,
      applyBreakdown: [],
      ownerWriteKeys: new Set<string>(),
      isInvalidationRoot: false,
      isTerminationBoundary: false,
      xStartNorm: 0,
      xWidthNorm: 0,
      children: [],
    };

    const match = findDeepestEnclosing(baseRoots, np.ts, np.ts + traceDur, 0);
    const targetList = match ? match.node.children : baseRoots;
    targetList.push(npNode);
    modifiedLists.add(targetList);
  }

  for (const list of modifiedLists) {
    sortSiblings(list);
  }
}

// ============================================================================
// 1. Recompose Tree Builder
// ============================================================================

export interface BuildRecomposeTreeInput {
  readonly pass: ComposePassRow;
  readonly spans: ReadonlyArray<ComposeRecomposeSpanRow>;
  readonly slotSnapshot: SlotTreeSnapshot;
  readonly applySlotSnapshot?: SlotTreeSnapshot;
  readonly linkedApplySpans: ReadonlyArray<ComposeApplySpanRow>;
  readonly stateEvents: ReadonlyArray<ComposeStateEventRow>;
  readonly subtractOverhead: boolean;
  readonly nestedPasses?: ReadonlyArray<ComposePassRow>;
}

export function buildRecomposeTree(
  input: BuildRecomposeTreeInput,
): ProfilerTreeResult {
  const {
    pass,
    spans,
    slotSnapshot,
    applySlotSnapshot,
    linkedApplySpans,
    stateEvents,
    subtractOverhead,
  } = input;
  const passRealDur = rowRealDur(pass);
  const passPausedDur = rowPausedDur(pass);
  const passActiveDur =
    passRealDur > passPausedDur ? passRealDur - passPausedDur : 0n;
  const adjustedTotalDurNs = subtractOverhead ? passActiveDur : passRealDur;

  const applyParentIds = new Set<number>();
  for (const op of linkedApplySpans) {
    if (op.parentSliceId !== undefined) applyParentIds.add(op.parentSliceId);
  }
  const totalApplyDurNs = computeNonOverlappingApplyDurNs(
    linkedApplySpans,
    subtractOverhead,
  );

  const nodeBySliceId = new Map<number, ProfilerTreeNode>();
  const nodeByHostHash = new Map<string, ProfilerTreeNode>();
  const timingByNodeId = new Map<string, SpanClockTiming>();

  function makeNodeFromSpan(span: ComposeRecomposeSpanRow): ProfilerTreeNode {
    const parsed = splitNameAndLocation(span.name);
    const realDur = rowRealDur(span);
    const pausedDur = rowPausedDur(span);
    const activeDur = realDur > pausedDur ? realDur - pausedDur : 0n;
    const nodeId = `recompose:${span.sliceId}`;
    timingByNodeId.set(nodeId, {
      traceTs: span.ts,
      rawTraceDur: safeDur(span.dur),
      realStartNs: span.realStartNs,
      activeStartNs: span.activeStartNs,
    });

    let badge: FlameBadgeKind | undefined;
    switch (span.status) {
      case 'GROUP_STATUS_INVALIDATED':
        badge = 'INVALIDATED';
        break;
      case 'GROUP_STATUS_SKIPPED':
      case 'GROUP_STATUS_CONDITIONALLY_SKIPPED':
        badge = 'SKIPPED';
        break;
      case 'GROUP_STATUS_PAUSED':
        badge = 'PAUSED';
        break;
      case 'GROUP_STATUS_ADDED':
        badge = 'ADDED';
        break;
      default:
        badge = undefined;
    }

    return {
      id: `recompose:${span.sliceId}`,
      sliceId: span.sliceId,
      label: parsed.name || span.name,
      sourceLocation: parsed.location,
      depth: 0,
      traceTs: span.ts,
      ts: span.ts,
      durNs: realDur,
      realDurNs: realDur,
      pausedDurNs: pausedDur,
      activeDurNs: activeDur,
      overheadNs: pausedDur,
      adjustedDurNs: realDur,
      adjustedSelfDurNs: realDur,
      hostId: span.hostId,
      compositeKeyHash: span.compositeKeyHash,
      groupKey: span.groupKey,
      isComposableFrame: true,
      isSynthetic: false,
      groupStatus: span.status,
      badge,
      dirty1: span.dirty1,
      dirty2: span.dirty2,
      invalidatingStateIds: span.invalidatingStateIds,
      incomingFlowSliceIds: span.incomingFlowSliceIds,
      selfApplyDurNs: 0n,
      subtreeApplyDurNs: 0n,
      applyOpsCount: 0,
      applyBreakdown: [],
      ownerWriteKeys: new Set<string>(),
      isInvalidationRoot: false,
      isTerminationBoundary: false,
      xStartNorm: 0,
      xWidthNorm: 0,
      children: [],
    };
  }

  // First pass: instantiate nodes and index by sliceId and (hostId, compositeKeyHash)
  const orderedSpans = spans
    .slice()
    .sort((a, b) =>
      a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.sliceId - b.sliceId,
    );
  for (const span of orderedSpans) {
    const node = makeNodeFromSpan(span);
    nodeBySliceId.set(span.sliceId, node);
    if (span.compositeKeyHash !== 0n && !span.isGroupless) {
      const hk = `${span.hostId}:${span.compositeKeyHash.toString()}`;
      if (!nodeByHostHash.has(hk)) {
        nodeByHostHash.set(hk, node);
      }
    }
  }

  const roots: ProfilerTreeNode[] = [];
  let syntheticSeq = 0;

  function makeSyntheticSpineNode(
    slotNode: SlotTreeNode,
    childSpan: ProfilerTreeNode,
  ): ProfilerTreeNode {
    const parsed = splitNameAndLocation(
      slotNode.displayName || `Group#${slotNode.groupKey}`,
    );
    const hk = `${slotNode.hostId}:${slotNode.compositeKeyHash.toString()}`;
    const node: ProfilerTreeNode = {
      id: `recompose:spine:${syntheticSeq++}`,
      label: parsed.name,
      sourceLocation: parsed.location,
      depth: 0,
      traceTs: childSpan.traceTs,
      ts: childSpan.ts,
      durNs: childSpan.durNs,
      realDurNs: childSpan.realDurNs,
      pausedDurNs: childSpan.pausedDurNs,
      activeDurNs: childSpan.activeDurNs,
      overheadNs: childSpan.overheadNs,
      adjustedDurNs: childSpan.durNs,
      adjustedSelfDurNs: 0n,
      hostId: slotNode.hostId,
      compositeKeyHash: slotNode.compositeKeyHash,
      nodeId: slotNode.nodeId,
      groupKey: slotNode.groupKey,
      isComposableFrame: true,
      isSynthetic: true,
      groupStatus: 'GROUP_STATUS_RECOMPOSED',
      invalidatingStateIds: [],
      incomingFlowSliceIds: [],
      selfApplyDurNs: 0n,
      subtreeApplyDurNs: 0n,
      applyOpsCount: 0,
      applyBreakdown: [],
      ownerWriteKeys: new Set<string>(),
      isInvalidationRoot: false,
      isTerminationBoundary: false,
      xStartNorm: 0,
      xWidthNorm: 0,
      children: [childSpan],
    };
    nodeByHostHash.set(hk, node);
    return node;
  }

  // Link parents by slice parentId, falling back to (hostId, parentCompositeKeyHash)
  // and stitching missing recomposeToGroupEnd spine ancestors via SlotTree.
  for (const span of orderedSpans) {
    const node = nodeBySliceId.get(span.sliceId)!;
    const parentBySlice =
      span.parentSliceId !== undefined
        ? nodeBySliceId.get(span.parentSliceId)
        : undefined;
    if (parentBySlice) {
      parentBySlice.children.push(node);
      continue;
    }

    if (span.parentCompositeKeyHash !== 0n) {
      const parentHk = `${span.hostId}:${span.parentCompositeKeyHash.toString()}`;
      const parentByHash = nodeByHostHash.get(parentHk);
      if (parentByHash && parentByHash !== node) {
        parentByHash.children.push(node);
        if (parentByHash.isSynthetic) {
          const prevEnd = parentByHash.ts + parentByHash.durNs;
          const addEnd = node.ts + node.durNs;
          const minTs = parentByHash.ts < node.ts ? parentByHash.ts : node.ts;
          const maxEnd = prevEnd > addEnd ? prevEnd : addEnd;
          (parentByHash as {ts: bigint}).ts = minTs;
          (parentByHash as {durNs: bigint}).durNs =
            maxEnd > minTs ? maxEnd - minTs : 0n;
          (parentByHash as {overheadNs: bigint}).overheadNs =
            parentByHash.overheadNs + node.overheadNs;
        }
        continue;
      }

      // Stitch spine ancestors from SlotTree if an intermediate parent was omitted
      const hostMap = slotSnapshot.hosts.get(span.hostId);
      if (hostMap) {
        let curSlot = hostMap.get(span.parentCompositeKeyHash.toString());
        let lowestSynthetic: ProfilerTreeNode = node;
        const visited = new Set<string>();
        let attachedToExisting = false;

        while (curSlot) {
          const hk = `${curSlot.hostId}:${curSlot.compositeKeyHash.toString()}`;
          if (visited.has(hk)) break;
          visited.add(hk);

          const existing = nodeByHostHash.get(hk);
          if (existing) {
            existing.children.push(lowestSynthetic);
            if (existing.isSynthetic) {
              const prevEnd = existing.ts + existing.durNs;
              const addEnd = lowestSynthetic.ts + lowestSynthetic.durNs;
              const minTs =
                existing.ts < lowestSynthetic.ts
                  ? existing.ts
                  : lowestSynthetic.ts;
              const maxEnd = prevEnd > addEnd ? prevEnd : addEnd;
              (existing as {ts: bigint}).ts = minTs;
              (existing as {durNs: bigint}).durNs =
                maxEnd > minTs ? maxEnd - minTs : 0n;
              (existing as {overheadNs: bigint}).overheadNs =
                existing.overheadNs + lowestSynthetic.overheadNs;
            }
            attachedToExisting = true;
            break;
          }
          if (
            !isInternalRuntimeKey(curSlot.groupKey) &&
            curSlot.displayName !== '' &&
            !isHostBootstrapSlotNode(curSlot)
          ) {
            lowestSynthetic = makeSyntheticSpineNode(curSlot, lowestSynthetic);
          }
          curSlot =
            curSlot.parentCompositeKeyHash !== 0n
              ? hostMap.get(curSlot.parentCompositeKeyHash.toString())
              : undefined;
        }
        if (!attachedToExisting) {
          roots.push(lowestSynthetic);
        }
        continue;
      }
    }

    roots.push(node);
  }

  // Synthesize unvisited sibling restart groups under executing parents from SlotTree
  function collectUnvisitedRestartChildren(
    hostId: number,
    parentHash: bigint,
    visitedHashes: Set<string>,
  ): SlotTreeNode[] {
    const pMap = slotSnapshot.childrenByHostParent.get(hostId);
    if (!pMap) return [];
    const directChildren = pMap.get(parentHash.toString()) ?? [];
    const results: SlotTreeNode[] = [];
    for (const child of directChildren) {
      const hk = `${hostId}:${child.compositeKeyHash.toString()}`;
      if (visitedHashes.has(hk)) continue;
      if (!isInternalRuntimeKey(child.groupKey) && child.displayName !== '') {
        results.push(child);
      } else {
        // Descend through internal runtime groups (e.g. 100/125/200) to find named child groups
        results.push(
          ...collectUnvisitedRestartChildren(
            hostId,
            child.compositeKeyHash,
            visitedHashes,
          ),
        );
      }
    }
    return results;
  }

  const visitedHostHashes = new Set<string>(nodeByHostHash.keys());

  function synthesizeSkippedSiblings(node: ProfilerTreeNode): void {
    for (const child of node.children) {
      synthesizeSkippedSiblings(child);
    }
    const canHaveUnvisitedChildren =
      node.groupStatus !== 'GROUP_STATUS_SKIPPED' &&
      node.groupStatus !== 'GROUP_STATUS_CONDITIONALLY_SKIPPED' &&
      node.groupStatus !== 'GROUP_STATUS_PAUSED';

    if (
      canHaveUnvisitedChildren &&
      node.compositeKeyHash !== undefined &&
      node.compositeKeyHash !== 0n
    ) {
      const unvisited = collectUnvisitedRestartChildren(
        node.hostId,
        node.compositeKeyHash,
        visitedHostHashes,
      );
      for (const slotChild of unvisited) {
        const hk = `${slotChild.hostId}:${slotChild.compositeKeyHash.toString()}`;
        visitedHostHashes.add(hk);
        const parsed = splitNameAndLocation(slotChild.displayName);
        node.children.push({
          id: `recompose:skipped:${syntheticSeq++}`,
          label: parsed.name,
          sourceLocation: parsed.location,
          depth: 0,
          traceTs: node.traceTs,
          ts: node.ts,
          durNs: 0n,
          realDurNs: 0n,
          pausedDurNs: 0n,
          activeDurNs: 0n,
          overheadNs: 0n,
          adjustedDurNs: 0n,
          adjustedSelfDurNs: 0n,
          hostId: slotChild.hostId,
          compositeKeyHash: slotChild.compositeKeyHash,
          nodeId: slotChild.nodeId,
          groupKey: slotChild.groupKey,
          isComposableFrame: true,
          isSynthetic: true,
          groupStatus: 'GROUP_STATUS_SKIPPED',
          badge: 'SKIPPED',
          invalidatingStateIds: [],
          incomingFlowSliceIds: [],
          selfApplyDurNs: 0n,
          subtreeApplyDurNs: 0n,
          applyOpsCount: 0,
          applyBreakdown: [],
          ownerWriteKeys: new Set<string>(),
          isInvalidationRoot: false,
          isTerminationBoundary: false,
          xStartNorm: 0,
          xWidthNorm: 0,
          children: [],
        });
      }
    }
  }

  // Strip leading non-invalidated host-bootstrap wrappers from root position.
  const isUnwrappableHostRoot = (r: ProfilerTreeNode): boolean =>
    !r.isInvalidationRoot &&
    r.groupStatus !== 'GROUP_STATUS_INVALIDATED' &&
    r.invalidatingStateIds.length === 0 &&
    r.incomingFlowSliceIds.length === 0 &&
    r.children.length > 0 &&
    isHostBootstrapFrame(r.label, r.sourceLocation);

  const unwrappedRoots: ProfilerTreeNode[] = [];
  const unwrapQueue = [...roots];
  for (let i = 0; i < unwrapQueue.length; i++) {
    const r = unwrapQueue[i]!;
    if (isUnwrappableHostRoot(r)) {
      if (r.compositeKeyHash !== undefined && r.compositeKeyHash !== 0n) {
        nodeByHostHash.delete(`${r.hostId}:${r.compositeKeyHash.toString()}`);
      }
      unwrapQueue.splice(i, 1, ...r.children);
      i--;
    } else {
      unwrappedRoots.push(r);
    }
  }
  roots.length = 0;
  roots.push(...unwrappedRoots);

  for (const r of roots) {
    synthesizeSkippedSiblings(r);
  }

  attachNestedPassNodes(roots, input.nestedPasses, timingByNodeId);

  // Attribute non-container Apply ops to each group (falling back up SlotTree
  // ancestors for ops keyed to inline 125 LayoutNode groups).
  const applyTreeSnapshot = applySlotSnapshot ?? slotSnapshot;
  const opsByNodeId = new Map<string, ComposeApplySpanRow[]>();
  for (const op of linkedApplySpans) {
    if (op.kind === 'APPLY_OP_UNSPECIFIED' && applyParentIds.has(op.sliceId)) {
      continue;
    }
    let targetNode =
      op.compositeKeyHash !== 0n
        ? nodeByHostHash.get(`${op.hostId}:${op.compositeKeyHash.toString()}`)
        : undefined;
    if (!targetNode) {
      const ancestry = resolveComposableAncestry(
        applyTreeSnapshot,
        op.hostId,
        op.compositeKeyHash,
        op.nodeId,
      );
      for (let i = ancestry.length - 1; i >= 0; i--) {
        const cand = nodeByHostHash.get(
          `${ancestry[i]!.hostId}:${ancestry[i]!.compositeKeyHash.toString()}`,
        );
        if (cand) {
          targetNode = cand;
          break;
        }
      }
    }
    if (targetNode) {
      let arr = opsByNodeId.get(targetNode.id);
      if (!arr) {
        arr = [];
        opsByNodeId.set(targetNode.id, arr);
      }
      arr.push(op);
    }
  }

  // Propagate selfApplyDurNs / subtreeApplyDurNs bottom-up & finalize durations
  const applyDenomNs = adjustedTotalDurNs > 0n ? adjustedTotalDurNs : 1n;
  function propagateSubtreeApply(node: ProfilerTreeNode): bigint {
    const directOps = opsByNodeId.get(node.id) ?? [];
    const selfApply = computeNonOverlappingApplyDurNs(
      directOps,
      subtractOverhead,
    );
    (node as {selfApplyDurNs: bigint}).selfApplyDurNs = selfApply;
    (node as {applyOpsCount: number}).applyOpsCount = directOps.length;
    (node as {applyBreakdown: ApplyCategorySummary[]}).applyBreakdown =
      summarizeApplyOps(directOps, applyDenomNs, subtractOverhead);
    let sum = selfApply;
    for (const c of node.children) {
      sum += propagateSubtreeApply(c);
    }
    (node as {subtreeApplyDurNs: bigint}).subtreeApplyDurNs = sum;
    return sum;
  }

  const {passDomainStart, passDomainDur, traceToBoundsOffsetNs} =
    applyTreeClockMode(roots, pass, timingByNodeId, subtractOverhead);
  for (const r of roots) {
    propagateSubtreeApply(r);
    finalizeNodeDurations(r, subtractOverhead);
  }

  const layoutBounds = assignFlameLayout(roots, passDomainStart, passDomainDur);
  const {allNodes, nodeById, maxDepth} = assignDepthsAndCollect(roots);
  const writes = attributeInvalidatingWrites(roots, stateEvents, pass.passKind);

  let recomposedCount = 0;
  let skippedCount = 0;
  let addedCount = 0;
  let invalidatedCount = 0;
  let pausedCount = 0;
  let totalGroups = 0;

  for (const n of allNodes) {
    if (n.nestedPass !== undefined) continue;
    totalGroups++;
    switch (n.groupStatus) {
      case 'GROUP_STATUS_INVALIDATED':
        invalidatedCount++;
        recomposedCount++;
        break;
      case 'GROUP_STATUS_SKIPPED':
      case 'GROUP_STATUS_CONDITIONALLY_SKIPPED':
        skippedCount++;
        break;
      case 'GROUP_STATUS_ADDED':
        addedCount++;
        break;
      case 'GROUP_STATUS_PAUSED':
        pausedCount++;
        break;
      default:
        recomposedCount++;
        break;
    }
  }

  return {
    roots,
    allNodes,
    nodeById,
    maxDepth,
    boundsStartTs: layoutBounds.boundsStartTs,
    boundsDurNs: layoutBounds.boundsDurNs,
    traceToBoundsOffsetNs,
    totalDurNs: passRealDur,
    totalOverheadNs: passPausedDur,
    totalRealDurNs: passRealDur,
    totalPausedDurNs: passPausedDur,
    totalActiveDurNs: passActiveDur,
    adjustedTotalDurNs,
    writes,
    cachedRings: [],
    applyCategories: summarizeApplyOps(
      linkedApplySpans,
      applyDenomNs,
      subtractOverhead,
    ),
    stats: {
      totalGroups,
      recomposedCount,
      skippedCount,
      addedCount,
      invalidatedCount,
      pausedCount,
      totalApplyDurNs,
      totalUiNodes: 0,
      cachedUiNodes: 0,
    },
  };
}

// ============================================================================
// 2. Apply & Effects Tree Builder
// ============================================================================

export interface BuildApplyTreeInput {
  readonly pass: ComposePassRow;
  readonly applySpans: ReadonlyArray<ComposeApplySpanRow>;
  readonly slotSnapshot: SlotTreeSnapshot;
  readonly fillComposables: boolean;
  readonly subtractOverhead: boolean;
  readonly nestedPasses?: ReadonlyArray<ComposePassRow>;
}

export function buildApplyTree(input: BuildApplyTreeInput): ProfilerTreeResult {
  const {pass, applySpans, slotSnapshot, fillComposables, subtractOverhead} =
    input;
  const passRealDur = rowRealDur(pass);
  const passPausedDur = rowPausedDur(pass);
  const passActiveDur =
    passRealDur > passPausedDur ? passRealDur - passPausedDur : 0n;
  const adjustedTotalDurNs = subtractOverhead ? passActiveDur : passRealDur;

  const sorted = applySpans
    .slice()
    .sort((a, b) =>
      a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.sliceId - b.sliceId,
    );

  const nodeBySliceId = new Map<number, ProfilerTreeNode>();
  const timingByNodeId = new Map<string, SpanClockTiming>();
  for (const op of sorted) {
    const parsed = splitNameAndLocation(op.name);
    const realDur = rowRealDur(op);
    const pausedDur = rowPausedDur(op);
    const activeDur = realDur > pausedDur ? realDur - pausedDur : 0n;
    const effDur = subtractOverhead ? activeDur : realDur;
    const nodeId = `apply:${op.sliceId}`;
    timingByNodeId.set(nodeId, {
      traceTs: op.ts,
      rawTraceDur: safeDur(op.dur),
      realStartNs: op.realStartNs,
      activeStartNs: op.activeStartNs,
    });
    nodeBySliceId.set(op.sliceId, {
      id: nodeId,
      sliceId: op.sliceId,
      label: parsed.name || op.name,
      sourceLocation: parsed.location,
      depth: 0,
      traceTs: op.ts,
      ts: op.ts,
      durNs: realDur,
      realDurNs: realDur,
      pausedDurNs: pausedDur,
      activeDurNs: activeDur,
      overheadNs: pausedDur,
      adjustedDurNs: effDur,
      adjustedSelfDurNs: effDur,
      hostId: op.hostId,
      compositeKeyHash: op.compositeKeyHash,
      nodeId: op.nodeId,
      isComposableFrame: false,
      isSynthetic: false,
      applyKind: op.kind,
      invalidatingStateIds: [],
      incomingFlowSliceIds: [],
      launchedEffectSliceId: op.launchedEffectSliceId,
      selfApplyDurNs: effDur,
      subtreeApplyDurNs: effDur,
      applyOpsCount: 1,
      applyBreakdown: [],
      ownerWriteKeys: new Set<string>(),
      isInvalidationRoot: false,
      isTerminationBoundary: false,
      xStartNorm: 0,
      xWidthNorm: 0,
      children: [],
    });
  }

  const baseRoots: ProfilerTreeNode[] = [];
  for (const op of sorted) {
    const node = nodeBySliceId.get(op.sliceId)!;
    const parent =
      op.parentSliceId !== undefined
        ? nodeBySliceId.get(op.parentSliceId)
        : undefined;
    if (parent) {
      parent.children.push(node);
    } else {
      baseRoots.push(node);
    }
  }

  attachNestedPassNodes(baseRoots, input.nestedPasses, timingByNodeId);

  let finalRoots = baseRoots;

  if (fillComposables && baseRoots.length > 0) {
    let compSeq = 0;

    const hostHashKey = (
      hostId: number,
      compositeKeyHash?: bigint,
    ): string | undefined => {
      if (compositeKeyHash === undefined || compositeKeyHash === 0n) {
        return undefined;
      }
      return `${hostId}:${compositeKeyHash.toString()}`;
    };

    function wrapWithAncestryFrames(
      node: ProfilerTreeNode,
      frames: ReadonlyArray<SlotTreeNode>,
    ): ProfilerTreeNode {
      let wrapped: ProfilerTreeNode = node;
      for (let i = frames.length - 1; i >= 0; i--) {
        const comp = frames[i]!;
        const parsed = splitNameAndLocation(comp.displayName);
        wrapped = {
          id: `apply:comp:${compSeq++}`,
          label: parsed.name,
          sourceLocation: parsed.location,
          depth: 0,
          traceTs: node.traceTs,
          ts: node.ts,
          durNs: node.durNs,
          realDurNs: node.realDurNs,
          pausedDurNs: node.pausedDurNs,
          activeDurNs: node.activeDurNs,
          overheadNs: node.overheadNs,
          adjustedDurNs: node.adjustedDurNs,
          adjustedSelfDurNs: 0n,
          hostId: comp.hostId,
          compositeKeyHash: comp.compositeKeyHash,
          nodeId: comp.nodeId,
          groupKey: comp.groupKey,
          isComposableFrame: true,
          isSynthetic: true,
          invalidatingStateIds: [],
          incomingFlowSliceIds: [],
          selfApplyDurNs: 0n,
          subtreeApplyDurNs: node.subtreeApplyDurNs,
          applyOpsCount: node.applyOpsCount,
          applyBreakdown: [],
          ownerWriteKeys: new Set<string>(),
          isInvalidationRoot: false,
          isTerminationBoundary: false,
          xStartNorm: 0,
          xWidthNorm: 0,
          children: [wrapped],
        };
      }
      return wrapped;
    }

    function transformList(
      list: ProfilerTreeNode[],
      alreadyInsertedHashes: ReadonlySet<string>,
    ): ProfilerTreeNode[] {
      const out: ProfilerTreeNode[] = [];
      for (const item of list) {
        if (item.nestedPass !== undefined) {
          out.push(item);
          continue;
        }
        const hasAttribution =
          (item.compositeKeyHash !== undefined &&
            item.compositeKeyHash !== 0n) ||
          (item.nodeId !== undefined && item.nodeId !== 0);
        const ancestry = hasAttribution
          ? resolveComposableAncestry(
              slotSnapshot,
              item.hostId,
              item.compositeKeyHash,
              item.nodeId,
            )
          : [];

        const newFrames = ancestry.filter((c) => {
          const hk = hostHashKey(c.hostId, c.compositeKeyHash);
          return hk === undefined || !alreadyInsertedHashes.has(hk);
        });

        let nextHashes = alreadyInsertedHashes;
        if (ancestry.length > 0 || hasAttribution) {
          const cloned = new Set(alreadyInsertedHashes);
          for (const c of ancestry) {
            const hk = hostHashKey(c.hostId, c.compositeKeyHash);
            if (hk !== undefined) cloned.add(hk);
          }
          const ownHk = hostHashKey(item.hostId, item.compositeKeyHash);
          if (ownHk !== undefined) cloned.add(ownHk);
          nextHashes = cloned;
        }

        if (item.children.length > 0) {
          const wrappedKids = transformList(item.children, nextHashes);
          item.children.length = 0;
          item.children.push(...wrappedKids);
        }

        out.push(
          newFrames.length > 0 ? wrapWithAncestryFrames(item, newFrames) : item,
        );
      }
      return mergeAdjacentComposableSiblings(out, true);
    }

    finalRoots = transformList(baseRoots, new Set<string>());
  }

  function finalizeApplyCounts(node: ProfilerTreeNode): {
    opsCount: number;
    durNs: bigint;
  } {
    if (node.nestedPass !== undefined) {
      return {opsCount: 0, durNs: 0n};
    }
    let childOps = 0;
    let childDur = 0n;
    for (const c of node.children) {
      const sub = finalizeApplyCounts(c);
      childOps += sub.opsCount;
      childDur += sub.durNs;
    }
    if (node.isSynthetic) {
      (node as {applyOpsCount: number}).applyOpsCount = childOps;
      (node as {subtreeApplyDurNs: bigint}).subtreeApplyDurNs = childDur;
      return {opsCount: childOps, durNs: childDur};
    }
    const totalOps = 1 + childOps;
    const opDur = subtractOverhead ? node.activeDurNs : node.realDurNs;
    (node as {applyOpsCount: number}).applyOpsCount = totalOps;
    (node as {subtreeApplyDurNs: bigint}).subtreeApplyDurNs = opDur;
    return {opsCount: totalOps, durNs: opDur};
  }

  const {passDomainStart, passDomainDur, traceToBoundsOffsetNs} =
    applyTreeClockMode(finalRoots, pass, timingByNodeId, subtractOverhead);

  for (const r of finalRoots) {
    finalizeApplyCounts(r);
    finalizeNodeDurations(r, subtractOverhead);
  }

  const layoutBounds = assignFlameLayout(
    finalRoots,
    passDomainStart,
    passDomainDur,
  );
  const {allNodes, nodeById, maxDepth} = assignDepthsAndCollect(finalRoots);
  const applyCategories = summarizeApplyOps(
    sorted,
    adjustedTotalDurNs > 0n ? adjustedTotalDurNs : 1n,
    subtractOverhead,
  );

  return {
    roots: finalRoots,
    allNodes,
    nodeById,
    maxDepth,
    boundsStartTs: layoutBounds.boundsStartTs,
    boundsDurNs: layoutBounds.boundsDurNs,
    traceToBoundsOffsetNs,
    totalDurNs: passRealDur,
    totalOverheadNs: passPausedDur,
    totalRealDurNs: passRealDur,
    totalPausedDurNs: passPausedDur,
    totalActiveDurNs: passActiveDur,
    adjustedTotalDurNs,
    writes: [],
    cachedRings: [],
    applyCategories,
    stats: {
      totalGroups: 0,
      recomposedCount: 0,
      skippedCount: 0,
      addedCount: 0,
      invalidatedCount: 0,
      pausedCount: 0,
      totalApplyDurNs: adjustedTotalDurNs,
      totalUiNodes: 0,
      cachedUiNodes: 0,
    },
  };
}

// ============================================================================
// 3. Measure / Lookahead / Layout / Layer Params / Draw Tree Builder
// ============================================================================

export interface BuildUiTreeInput {
  readonly pass: ComposePassRow;
  readonly uiSpans: ReadonlyArray<ComposeUiSpanRow>;
  readonly slotSnapshot: SlotTreeSnapshot;
  readonly stateEvents: ReadonlyArray<ComposeStateEventRow>;
  readonly fillComposables: boolean;
  readonly subtractOverhead: boolean;
  readonly nestedPasses?: ReadonlyArray<ComposePassRow>;
}

export function buildUiTree(input: BuildUiTreeInput): ProfilerTreeResult {
  const {
    pass,
    uiSpans,
    slotSnapshot,
    stateEvents,
    fillComposables,
    subtractOverhead,
  } = input;
  const passRealDur = rowRealDur(pass);
  const passPausedDur = rowPausedDur(pass);
  const passActiveDur =
    passRealDur > passPausedDur ? passRealDur - passPausedDur : 0n;
  const adjustedTotalDurNs = subtractOverhead ? passActiveDur : passRealDur;
  const labels = uiSubtabLabels(pass.passKind);

  const sorted = uiSpans
    .slice()
    .sort((a, b) =>
      a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.sliceId - b.sliceId,
    );

  const nodeBySliceId = new Map<number, ProfilerTreeNode>();
  const layoutNodesByNodeId = new Map<number, ProfilerTreeNode[]>();
  const timingByNodeId = new Map<string, SpanClockTiming>();

  for (const span of sorted) {
    let badge: FlameBadgeKind | undefined;
    if (span.role === 'UI_ROLE_LAYOUT_NODE') {
      if (span.status === 'UI_NODE_STATUS_INVALIDATED') {
        badge = labels.rootBadge;
      } else if (span.status === 'UI_NODE_STATUS_CACHED') badge = 'CACHED';
      else if (span.status === 'UI_NODE_STATUS_NEW_NODE') badge = 'NEW NODE';
    } else if (
      span.role === 'UI_ROLE_GRAPHICS_LAYER' &&
      span.status === 'UI_NODE_STATUS_CACHED'
    ) {
      badge = 'CACHED';
    }

    const parsed = splitNameAndLocation(span.name);
    const cleanedName = cleanUiSliceLabel(parsed.name);
    const rawTraceDur = safeDur(span.dur);
    const realDur = rowRealDur(span);
    const pausedDur = rowPausedDur(span);
    const activeDur = realDur > pausedDur ? realDur - pausedDur : 0n;
    const nodeId = `ui:${span.sliceId}`;
    timingByNodeId.set(nodeId, {
      traceTs: span.ts,
      rawTraceDur: safeDur(span.dur),
      realStartNs: span.realStartNs,
      activeStartNs: span.activeStartNs,
    });

    const node: ProfilerTreeNode = {
      id: nodeId,
      sliceId: span.sliceId,
      label: cleanedName,
      sourceLocation: parsed.location,
      depth: 0,
      traceTs: span.ts,
      ts: span.ts,
      durNs: rawTraceDur,
      realDurNs: realDur,
      pausedDurNs: pausedDur,
      activeDurNs: activeDur,
      overheadNs: pausedDur,
      adjustedDurNs: realDur,
      adjustedSelfDurNs: realDur,
      hostId: span.ownerId,
      nodeId: span.nodeId,
      isComposableFrame: false,
      isSynthetic: false,
      uiStatus: span.status,
      uiRole: span.role,
      badge,
      causes: span.causes,
      invalidatingStateIds: span.invalidatingStateIds,
      incomingFlowSliceIds: span.incomingFlowSliceIds,
      modifierOrPolicyName:
        span.role !== 'UI_ROLE_LAYOUT_NODE' ? cleanedName : undefined,
      selfApplyDurNs: 0n,
      subtreeApplyDurNs: 0n,
      applyOpsCount: 0,
      applyBreakdown: [],
      ownerWriteKeys: new Set<string>(),
      isInvalidationRoot: false,
      isTerminationBoundary: false,
      xStartNorm: 0,
      xWidthNorm: 0,
      children: [],
    };
    nodeBySliceId.set(span.sliceId, node);
    if (span.role === 'UI_ROLE_LAYOUT_NODE' && span.nodeId !== 0) {
      let list = layoutNodesByNodeId.get(span.nodeId);
      if (!list) {
        list = [];
        layoutNodesByNodeId.set(span.nodeId, list);
      }
      list.push(node);
    }
  }

  function findContainingParentLayoutNode(
    parentNodeId: number,
    childTs: bigint,
    childDur: bigint,
    selfNode: ProfilerTreeNode,
  ): ProfilerTreeNode | undefined {
    const candidates = layoutNodesByNodeId.get(parentNodeId);
    if (!candidates || candidates.length === 0) return undefined;
    const childEnd = childTs + safeDur(childDur);
    let best: ProfilerTreeNode | undefined;
    for (const cand of candidates) {
      if (cand === selfNode) continue;
      if (
        cand.durNs > 0n &&
        childTs >= cand.ts &&
        childEnd <= cand.ts + cand.durNs
      ) {
        if (!best || cand.durNs < best.durNs) {
          best = cand;
        }
      }
    }
    return best;
  }

  const baseRoots: ProfilerTreeNode[] = [];
  for (const span of sorted) {
    const node = nodeBySliceId.get(span.sliceId)!;
    const parentBySlice =
      span.parentSliceId !== undefined
        ? nodeBySliceId.get(span.parentSliceId)
        : undefined;
    if (parentBySlice) {
      parentBySlice.children.push(node);
      continue;
    }
    if (span.parentNodeId !== undefined && span.parentNodeId !== 0) {
      const parentByNode = findContainingParentLayoutNode(
        span.parentNodeId,
        span.ts,
        span.dur,
        node,
      );
      if (parentByNode) {
        // Attach under the parent LayoutNode's innermost modifier/policy only if it
        // also time-contains the child, otherwise directly under the containing LayoutNode.
        const lastMod = findInnermostModifierChainTail(parentByNode);
        const childEnd = span.ts + safeDur(span.dur);
        const target =
          lastMod !== parentByNode &&
          lastMod.durNs > 0n &&
          span.ts >= lastMod.ts &&
          childEnd <= lastMod.ts + lastMod.durNs
            ? lastMod
            : parentByNode;
        target.children.push(node);
        continue;
      }
    }
    baseRoots.push(node);
  }

  function findInnermostModifierChainTail(
    layoutNode: ProfilerTreeNode,
  ): ProfilerTreeNode {
    if (layoutNode.uiStatus === 'UI_NODE_STATUS_CACHED') {
      return layoutNode;
    }
    let cur = layoutNode;
    while (
      cur.children.length === 1 &&
      cur.children[0]!.uiRole !== 'UI_ROLE_LAYOUT_NODE'
    ) {
      cur = cur.children[0]!;
    }
    return cur;
  }

  // SpanLookup map from sliceId -> span for compositeKeyHash32 access
  const spanBySliceId = new Map<number, ComposeUiSpanRow>();
  for (const s of sorted) spanBySliceId.set(s.sliceId, s);

  attachNestedPassNodes(baseRoots, input.nestedPasses, timingByNodeId);

  let finalRoots = baseRoots;

  if (fillComposables) {
    let compSeq = 0;

    function transformTree(
      node: ProfilerTreeNode,
      alreadyInsertedHashes: Set<string>,
    ): ProfilerTreeNode {
      if (node.nestedPass !== undefined) {
        return node;
      }
      const newFrames: SlotTreeNode[] = [];
      const childHashes = new Set(alreadyInsertedHashes);

      if (node.uiRole === 'UI_ROLE_LAYOUT_NODE') {
        const rawSpan =
          node.sliceId !== undefined
            ? spanBySliceId.get(node.sliceId)
            : undefined;
        const hash32 = rawSpan?.compositeKeyHash32;
        const ancestry = resolveComposableAncestry(
          slotSnapshot,
          node.hostId,
          undefined,
          node.nodeId,
          hash32,
        );

        // Emit composable frames not already emitted for an ancestor LayoutNode in this path
        for (const comp of ancestry) {
          const hk = `${comp.hostId}:${comp.compositeKeyHash.toString()}`;
          if (!childHashes.has(hk)) {
            newFrames.push(comp);
            childHashes.add(hk);
          }
        }
      }

      const transformedChildren = node.children.map((c) =>
        transformTree(c, new Set(childHashes)),
      );
      node.children.length = 0;
      node.children.push(...transformedChildren);

      if (node.uiRole !== 'UI_ROLE_LAYOUT_NODE') {
        if (
          node.uiRole === 'UI_ROLE_GRAPHICS_LAYER' &&
          node.uiStatus === 'UI_NODE_STATUS_CACHED'
        ) {
          (node as {cachedRingGroupId?: string}).cachedRingGroupId =
            `ring:${node.id}`;
        }
        return node;
      }

      if (newFrames.length === 0) {
        if (node.uiStatus === 'UI_NODE_STATUS_CACHED') {
          (node as {cachedRingGroupId?: string}).cachedRingGroupId =
            `ring:${node.id}`;
        }
        return node;
      }

      const ringId =
        node.uiStatus === 'UI_NODE_STATUS_CACHED'
          ? `ring:${node.id}`
          : undefined;
      if (ringId) {
        (node as {cachedRingGroupId?: string}).cachedRingGroupId = ringId;
      }

      let wrapped: ProfilerTreeNode = node;
      for (let i = newFrames.length - 1; i >= 0; i--) {
        const comp = newFrames[i]!;
        const parsed = splitNameAndLocation(comp.displayName);
        wrapped = {
          id: `ui:comp:${compSeq++}`,
          label: cleanUiSliceLabel(parsed.name),
          sourceLocation: parsed.location,
          depth: 0,
          traceTs: node.traceTs,
          ts: node.ts,
          durNs: node.durNs,
          realDurNs: node.realDurNs,
          pausedDurNs: node.pausedDurNs,
          activeDurNs: node.activeDurNs,
          overheadNs: node.overheadNs,
          adjustedDurNs: node.adjustedDurNs,
          adjustedSelfDurNs: 0n,
          hostId: comp.hostId,
          compositeKeyHash: comp.compositeKeyHash,
          nodeId: comp.nodeId,
          groupKey: comp.groupKey,
          isComposableFrame: true,
          isSynthetic: true,
          uiStatus:
            node.uiStatus === 'UI_NODE_STATUS_CACHED'
              ? 'UI_NODE_STATUS_CACHED'
              : undefined,
          invalidatingStateIds: [],
          incomingFlowSliceIds: [],
          selfApplyDurNs: 0n,
          subtreeApplyDurNs: 0n,
          applyOpsCount: 0,
          applyBreakdown: [],
          ownerWriteKeys: new Set<string>(),
          isInvalidationRoot: false,
          isTerminationBoundary: false,
          cachedRingGroupId: ringId,
          xStartNorm: 0,
          xWidthNorm: 0,
          children: [wrapped],
        };
      }
      return wrapped;
    }

    finalRoots = mergeAdjacentComposableSiblings(
      baseRoots.map((r) => transformTree(r, new Set<string>())),
      true,
    );
  } else {
    for (const node of nodeBySliceId.values()) {
      if (
        (node.uiRole === 'UI_ROLE_LAYOUT_NODE' ||
          node.uiRole === 'UI_ROLE_GRAPHICS_LAYER') &&
        node.uiStatus === 'UI_NODE_STATUS_CACHED'
      ) {
        (node as {cachedRingGroupId?: string}).cachedRingGroupId =
          `ring:${node.id}`;
      }
    }
  }

  const {passDomainStart, passDomainDur, traceToBoundsOffsetNs} =
    applyTreeClockMode(finalRoots, pass, timingByNodeId, subtractOverhead);
  for (const r of finalRoots) {
    finalizeNodeDurations(r, subtractOverhead);
  }

  const layoutBounds = assignFlameLayout(
    finalRoots,
    passDomainStart,
    passDomainDur,
  );
  const {allNodes, nodeById, maxDepth} = assignDepthsAndCollect(finalRoots);
  const writes = attributeInvalidatingWrites(
    finalRoots,
    stateEvents,
    pass.passKind,
  );

  // Build unified amber cached rings (wrapping composable frames + CACHED LayoutNode)
  const ringMap = new Map<
    string,
    {
      minDepth: number;
      maxDepth: number;
      xStartNorm: number;
      xWidthNorm: number;
      active: boolean;
    }
  >();

  for (const n of allNodes) {
    if (!n.cachedRingGroupId) continue;
    let entry = ringMap.get(n.cachedRingGroupId);
    if (!entry) {
      entry = {
        minDepth: n.depth,
        maxDepth: n.depth,
        xStartNorm: n.xStartNorm,
        xWidthNorm: n.xWidthNorm,
        active:
          n.isTerminationBoundary || n.uiStatus === 'UI_NODE_STATUS_CACHED',
      };
      ringMap.set(n.cachedRingGroupId, entry);
    } else {
      if (n.depth < entry.minDepth) entry.minDepth = n.depth;
      if (n.depth > entry.maxDepth) entry.maxDepth = n.depth;
      const curEnd = entry.xStartNorm + entry.xWidthNorm;
      const nEnd = n.xStartNorm + n.xWidthNorm;
      const nextStart = Math.min(entry.xStartNorm, n.xStartNorm);
      const nextEnd = Math.max(curEnd, nEnd);
      entry.xStartNorm = nextStart;
      entry.xWidthNorm = Math.max(1e-9, nextEnd - nextStart);
    }
  }

  const cachedRings: CachedRingBox[] = [];
  for (const [id, r] of ringMap) {
    if (!r.active) continue;
    cachedRings.push({
      id,
      topDepth: r.minDepth,
      rowCount: r.maxDepth - r.minDepth + 1,
      xStartNorm: r.xStartNorm,
      xWidthNorm: r.xWidthNorm,
    });
  }

  let totalUiNodes = 0;
  let cachedUiNodes = 0;
  for (const n of allNodes) {
    if (n.uiRole === 'UI_ROLE_LAYOUT_NODE') {
      totalUiNodes++;
      if (n.uiStatus === 'UI_NODE_STATUS_CACHED') cachedUiNodes++;
    }
  }

  return {
    roots: finalRoots,
    allNodes,
    nodeById,
    maxDepth,
    boundsStartTs: layoutBounds.boundsStartTs,
    boundsDurNs: layoutBounds.boundsDurNs,
    traceToBoundsOffsetNs,
    totalDurNs: passRealDur,
    totalOverheadNs: passPausedDur,
    totalRealDurNs: passRealDur,
    totalPausedDurNs: passPausedDur,
    totalActiveDurNs: passActiveDur,
    adjustedTotalDurNs,
    writes,
    cachedRings,
    applyCategories: [],
    stats: {
      totalGroups: 0,
      recomposedCount: 0,
      skippedCount: 0,
      addedCount: 0,
      invalidatedCount: 0,
      pausedCount: 0,
      totalApplyDurNs: 0n,
      totalUiNodes,
      cachedUiNodes,
    },
  };
}

// ============================================================================
// Frame Grouping & Budget / Picker Helpers
// ============================================================================

const OUT_OF_FRAME_CLUSTER_GAP_NS = 4_000_000n;
const SYNTHETIC_FRAME_GAP_NS = 2_000_000n;

function comparePassesChronologically(
  a: ComposePassRow,
  b: ComposePassRow,
): number {
  if (a.ts < b.ts) return -1;
  if (a.ts > b.ts) return 1;
  if (a.sliceId !== b.sliceId) return a.sliceId - b.sliceId;
  return a.passId < b.passId ? -1 : a.passId > b.passId ? 1 : 0;
}

export function sumNonOverlappingPassDurations(
  passes: ReadonlyArray<ComposePassRow>,
): {activeDurNs: bigint; realDurNs: bigint; pausedDurNs: bigint} {
  if (passes.length === 0) {
    return {activeDurNs: 0n, realDurNs: 0n, pausedDurNs: 0n};
  }
  const sorted = passes.slice().sort((a, b) => {
    if (a.ts < b.ts) return -1;
    if (a.ts > b.ts) return 1;
    const da = safeDur(a.dur);
    const db = safeDur(b.dur);
    if (da > db) return -1;
    if (da < db) return 1;
    return a.sliceId - b.sliceId;
  });

  let activeDurNs = 0n;
  let realDurNs = 0n;
  let pausedDurNs = 0n;

  let hasPositiveCover = false;
  let coverStart = 0n;
  let coverEnd = 0n;

  for (const p of sorted) {
    const wallDur = safeDur(p.dur);
    const pStart = p.ts;
    const pEnd = pStart + wallDur;

    if (wallDur === 0n) {
      if (hasPositiveCover && pStart >= coverStart && pStart < coverEnd) {
        continue;
      }
      activeDurNs += rowActiveDur(p);
      realDurNs += rowRealDur(p);
      pausedDurNs += rowPausedDur(p);
      continue;
    }

    if (!hasPositiveCover || pStart >= coverEnd) {
      activeDurNs += rowActiveDur(p);
      realDurNs += rowRealDur(p);
      pausedDurNs += rowPausedDur(p);
      coverStart = pStart;
      coverEnd = pEnd;
      hasPositiveCover = true;
      continue;
    }

    if (pEnd <= coverEnd) {
      continue;
    }

    const nonOverlapWall = pEnd - coverEnd;
    const pReal = rowRealDur(p);
    const pPaused = rowPausedDur(p);
    const contribReal = (pReal * nonOverlapWall) / wallDur;
    const rawContribPaused = (pPaused * nonOverlapWall) / wallDur;
    const contribPaused =
      rawContribPaused <= contribReal ? rawContribPaused : contribReal;
    const contribActive = contribReal - contribPaused;
    realDurNs += contribReal;
    pausedDurNs += contribPaused;
    activeDurNs += contribActive;
    coverEnd = pEnd;
  }

  return {activeDurNs, realDurNs, pausedDurNs};
}

function buildPhaseSummaries(
  passes: ReadonlyArray<ComposePassRow>,
): ComposePhaseSummary[] {
  const byFamily = new Map<string, ComposePassRow[]>();
  const order: string[] = [];
  for (const p of passes) {
    const fam = passKindFamilyLabel(p.passKind);
    let list = byFamily.get(fam);
    if (!list) {
      list = [];
      byFamily.set(fam, list);
      order.push(fam);
    }
    list.push(p);
  }
  return order.map((familyLabel) => {
    const famPasses = byFamily.get(familyLabel)!;
    const sums = sumNonOverlappingPassDurations(famPasses);
    return {
      familyLabel,
      passes: famPasses,
      activeDurNs: sums.activeDurNs,
      realDurNs: sums.realDurNs,
      pausedDurNs: sums.pausedDurNs,
    };
  });
}

function syntheticPhaseRank(kind: ComposePassKind): number {
  switch (kind) {
    case 'COMPOSE_PASS_RECOMPOSE':
    case 'COMPOSE_PASS_PAUSABLE_RECOMPOSE':
      return 0;
    case 'COMPOSE_PASS_APPLY':
    case 'COMPOSE_PASS_APPLY_LATE':
    case 'COMPOSE_PASS_PAUSED_APPLY':
    case 'COMPOSE_PASS_RECORD_CHANGES':
    case 'COMPOSE_PASS_DEACTIVATE':
      return 1;
    case 'COMPOSE_PASS_LOOKAHEAD_MEASURE':
      return 2;
    case 'COMPOSE_PASS_LOOKAHEAD_LAYOUT':
      return 3;
    case 'COMPOSE_PASS_MEASURE':
      return 4;
    case 'COMPOSE_PASS_LAYOUT':
      return 5;
    case 'COMPOSE_PASS_LAYER_PARAMS':
      return 6;
    case 'COMPOSE_PASS_DRAW':
      return 7;
    case 'COMPOSE_PASS_UNSPECIFIED':
    default:
      return 4;
  }
}

function outOfFrameClusterLabel(passes: ReadonlyArray<ComposePassRow>): string {
  const isPrefetch = passes.some((p) => {
    if (
      p.passKind === 'COMPOSE_PASS_PAUSABLE_RECOMPOSE' ||
      p.passKind === 'COMPOSE_PASS_RECORD_CHANGES' ||
      p.passKind === 'COMPOSE_PASS_PAUSED_APPLY'
    ) {
      return true;
    }
    return (
      p.name.toLowerCase().includes('prefetch') ||
      (p.atraceName?.toLowerCase().includes('prefetch') ?? false)
    );
  });
  if (isPrefetch) return 'Prefetch';
  if (passes.every((p) => p.passKind === 'COMPOSE_PASS_DEACTIVATE')) {
    return 'Cleanup';
  }
  if (passes.every((p) => p.passKind === 'COMPOSE_PASS_LAYER_PARAMS')) {
    return 'Layer params';
  }
  return 'Out-of-frame';
}

function groupTimeBounds(passes: ReadonlyArray<ComposePassRow>): {
  ts: bigint;
  endTs: bigint;
} {
  let minTs = passes[0]!.ts;
  let maxEnd = minTs + safeDur(passes[0]!.dur);
  for (let i = 1; i < passes.length; i++) {
    const p = passes[i]!;
    if (p.ts < minTs) minTs = p.ts;
    const end = p.ts + safeDur(p.dur);
    if (end > maxEnd) maxEnd = end;
  }
  return {ts: minTs, endTs: maxEnd};
}

export function groupPassesIntoFrames(
  passes: ReadonlyArray<ComposePassRow>,
  doFrames: ReadonlyArray<TraceDoFrameRow>,
  upid: number,
): ComposeFrameGroup[] {
  const procPasses = passes
    .filter((p) => p.upid === upid)
    .slice()
    .sort(comparePassesChronologically);
  if (procPasses.length === 0) return [];

  const procDoFrames = doFrames
    .filter((df) => df.upid === upid && df.dur > 0n)
    .slice()
    .sort((a, b) =>
      a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.sliceId - b.sliceId,
    );

  if (procDoFrames.length > 0) {
    const passesByDoFrame = new Map<number, ComposePassRow[]>();
    const unmatched: ComposePassRow[] = [];
    let dfStartIdx = 0;

    for (const p of procPasses) {
      const pDur = safeDur(p.dur);
      const pStart = p.ts;
      const pEnd = pStart + pDur;
      while (
        dfStartIdx < procDoFrames.length &&
        procDoFrames[dfStartIdx]!.ts + procDoFrames[dfStartIdx]!.dur < pStart
      ) {
        dfStartIdx++;
      }
      let bestDf: TraceDoFrameRow | undefined;
      let bestOverlap = 0n;

      for (let j = dfStartIdx; j < procDoFrames.length; j++) {
        const df = procDoFrames[j]!;
        const dfEnd = df.ts + df.dur;
        if (df.ts > pEnd) break;
        if (dfEnd < pStart) continue;
        if (
          p.utid !== undefined &&
          df.utid !== undefined &&
          p.utid !== df.utid
        ) {
          continue;
        }

        if (pDur > 0n) {
          const ovStart = pStart > df.ts ? pStart : df.ts;
          const ovEnd = pEnd < dfEnd ? pEnd : dfEnd;
          const ov = ovEnd > ovStart ? ovEnd - ovStart : 0n;
          if (
            ov > bestOverlap ||
            (ov > 0n &&
              ov === bestOverlap &&
              bestDf !== undefined &&
              df.dur < bestDf.dur)
          ) {
            bestOverlap = ov;
            bestDf = df;
          }
        } else if (df.ts <= pStart && pStart < dfEnd) {
          if (bestDf === undefined || df.dur < bestDf.dur) {
            bestDf = df;
          }
        }
      }

      if (bestDf !== undefined) {
        let list = passesByDoFrame.get(bestDf.sliceId);
        if (!list) {
          list = [];
          passesByDoFrame.set(bestDf.sliceId, list);
        }
        list.push(p);
      } else {
        unmatched.push(p);
      }
    }

    interface DraftGroup {
      readonly kind: ComposeFrameKind;
      readonly df?: TraceDoFrameRow;
      readonly passes: ComposePassRow[];
      readonly ts: bigint;
      readonly endTs: bigint;
    }

    const drafts: DraftGroup[] = [];
    for (const df of procDoFrames) {
      const matched = passesByDoFrame.get(df.sliceId);
      if (!matched || matched.length === 0) continue;
      matched.sort(comparePassesChronologically);
      const bounds = groupTimeBounds(matched);
      drafts.push({
        kind: 'frame',
        df,
        passes: matched,
        ts: bounds.ts,
        endTs: bounds.endTs,
      });
    }

    if (unmatched.length > 0) {
      let curCluster: ComposePassRow[] = [unmatched[0]!];
      let clusterMaxEnd = unmatched[0]!.ts + safeDur(unmatched[0]!.dur);
      let dfCursor = 0;

      const flushCluster = () => {
        const bounds = groupTimeBounds(curCluster);
        drafts.push({
          kind: 'out_of_frame',
          passes: curCluster,
          ts: bounds.ts,
          endTs: bounds.endTs,
        });
      };

      for (let i = 1; i < unmatched.length; i++) {
        const nextPass = unmatched[i]!;
        const nextEnd = nextPass.ts + safeDur(nextPass.dur);
        let shouldSplit = false;
        if (nextPass.ts >= clusterMaxEnd) {
          if (nextPass.ts - clusterMaxEnd > OUT_OF_FRAME_CLUSTER_GAP_NS) {
            shouldSplit = true;
          } else {
            while (
              dfCursor < procDoFrames.length &&
              procDoFrames[dfCursor]!.ts + procDoFrames[dfCursor]!.dur <=
                clusterMaxEnd
            ) {
              dfCursor++;
            }
            for (let j = dfCursor; j < procDoFrames.length; j++) {
              const df = procDoFrames[j]!;
              if (df.ts >= nextPass.ts) break;
              if (df.ts + df.dur > clusterMaxEnd) {
                shouldSplit = true;
                break;
              }
            }
          }
        }
        if (shouldSplit) {
          flushCluster();
          curCluster = [nextPass];
          clusterMaxEnd = nextEnd;
        } else {
          curCluster.push(nextPass);
          if (nextEnd > clusterMaxEnd) clusterMaxEnd = nextEnd;
        }
      }
      flushCluster();
    }

    drafts.sort((a, b) => {
      if (a.ts < b.ts) return -1;
      if (a.ts > b.ts) return 1;
      return comparePassesChronologically(a.passes[0]!, b.passes[0]!);
    });

    let frameCounter = 0;
    return drafts.map((d, overallIndex): ComposeFrameGroup => {
      const sums = sumNonOverlappingPassDurations(d.passes);
      const phaseSummaries = buildPhaseSummaries(d.passes);
      if (d.kind === 'frame') {
        frameCounter++;
        const df = d.df!;
        const jankType = df.jankType;
        const jankTag = df.jankTag;
        const isAppJank =
          jankTag === 'Self Jank' ||
          (jankType !== undefined &&
            (jankType.includes('App Deadline Missed') ||
              jankType.includes('App Resynced Jitter')));
        const isAnyJank =
          isAppJank ||
          (jankType !== undefined && jankType !== '' && jankType !== 'None');
        return {
          id: `frame:${df.sliceId}`,
          upid,
          kind: 'frame',
          frameNumber: frameCounter,
          overallIndex,
          label: `Frame ${frameCounter}`,
          vsyncToken: df.vsyncToken,
          doFrameSliceId: df.sliceId,
          doFrameTs: df.ts,
          doFrameDurNs: df.dur,
          expectedBudgetNs: df.expectedDurNs,
          actualFrameDurNs: df.actualDurNs,
          jankType,
          jankTag,
          isAppJank,
          isAnyJank,
          ts: d.ts,
          endTs: d.endTs,
          passes: d.passes,
          totalActiveDurNs: sums.activeDurNs,
          totalRealDurNs: sums.realDurNs,
          totalPausedDurNs: sums.pausedDurNs,
          phaseSummaries,
        };
      }
      return {
        id: `oof:${d.passes[0]!.sliceId}:${d.passes[0]!.passId.toString()}`,
        upid,
        kind: 'out_of_frame',
        overallIndex,
        label: outOfFrameClusterLabel(d.passes),
        isAppJank: false,
        isAnyJank: false,
        ts: d.ts,
        endTs: d.endTs,
        passes: d.passes,
        totalActiveDurNs: sums.activeDurNs,
        totalRealDurNs: sums.realDurNs,
        totalPausedDurNs: sums.pausedDurNs,
        phaseSummaries,
      };
    });
  }

  // Fallback without Choreographer#doFrame (app-only / unit traces)
  const syntheticClusters: ComposePassRow[][] = [];
  let curPasses: ComposePassRow[] = [procPasses[0]!];
  let maxGroupEnd = procPasses[0]!.ts + safeDur(procPasses[0]!.dur);
  let prevRank = syntheticPhaseRank(procPasses[0]!.passKind);

  for (let i = 1; i < procPasses.length; i++) {
    const nextPass = procPasses[i]!;
    const nextRank = syntheticPhaseRank(nextPass.passKind);
    const nextEnd = nextPass.ts + safeDur(nextPass.dur);
    const gap = nextPass.ts - maxGroupEnd;
    const shouldSplit =
      gap > SYNTHETIC_FRAME_GAP_NS ||
      (nextPass.ts >= maxGroupEnd && prevRank === 7 && nextRank < 7);
    if (shouldSplit) {
      syntheticClusters.push(curPasses);
      curPasses = [nextPass];
      maxGroupEnd = nextEnd;
    } else {
      curPasses.push(nextPass);
      if (nextEnd > maxGroupEnd) maxGroupEnd = nextEnd;
    }
    prevRank = nextRank;
  }
  syntheticClusters.push(curPasses);

  return syntheticClusters.map((clusterPasses, idx): ComposeFrameGroup => {
    const frameNumber = idx + 1;
    const bounds = groupTimeBounds(clusterPasses);
    const sums = sumNonOverlappingPassDurations(clusterPasses);
    return {
      id: `synth-frame:${upid}:${frameNumber}`,
      upid,
      kind: 'frame',
      frameNumber,
      overallIndex: idx,
      label: `Frame ${frameNumber}`,
      isAppJank: false,
      isAnyJank: false,
      ts: bounds.ts,
      endTs: bounds.endTs,
      passes: clusterPasses,
      totalActiveDurNs: sums.activeDurNs,
      totalRealDurNs: sums.realDurNs,
      totalPausedDurNs: sums.pausedDurNs,
      phaseSummaries: buildPhaseSummaries(clusterPasses),
    };
  });
}

export function frameDisplayDur(
  frame: ComposeFrameGroup,
  subtractOverhead: boolean,
): bigint {
  return subtractOverhead ? frame.totalActiveDurNs : frame.totalRealDurNs;
}

export function resolveFrameBudgetNs(
  groups: ReadonlyArray<ComposeFrameGroup>,
  doFrames?: ReadonlyArray<TraceDoFrameRow>,
): bigint {
  let budgets = groups
    .map((g) => g.expectedBudgetNs)
    .filter((b): b is bigint => b !== undefined && b > 0n);
  if (budgets.length === 0 && doFrames !== undefined) {
    budgets = doFrames
      .map((df) => df.expectedDurNs)
      .filter((b): b is bigint => b !== undefined && b > 0n);
  }
  if (budgets.length === 0) return FRAME_BUDGET_120HZ_NS;
  const sorted = budgets.slice().sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return sorted[Math.floor(sorted.length / 2)]!;
}

export function computePickerScaleMaxNs(
  groups: ReadonlyArray<ComposeFrameGroup>,
  subtractOverhead: boolean,
  budgetNs: bigint,
): bigint {
  let maxDur = 0n;
  for (const g of groups) {
    const d = frameDisplayDur(g, subtractOverhead);
    if (d > maxDur) maxDur = d;
  }
  if (maxDur <= 0n) return 1n;
  if (maxDur < budgetNs / 2n) return maxDur;
  if (maxDur < budgetNs) return budgetNs;
  const doubleBudget = budgetNs * 2n;
  if (maxDur <= doubleBudget) return maxDur;

  const rendered = groups.filter((g) => g.kind === 'frame');
  const pool = rendered.length > 0 ? rendered : groups;
  const sorted = pool
    .map((g) => frameDisplayDur(g, subtractOverhead))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const p95Idx = Math.min(
    sorted.length - 1,
    Math.floor((sorted.length - 1) * 0.95),
  );
  const p95 = sorted[p95Idx]!;
  const candidate = p95 > doubleBudget ? p95 : doubleBudget;
  return candidate <= maxDur ? candidate : maxDur;
}

export function pickPassForFrame(
  frame: ComposeFrameGroup,
  preferredKind: ComposePassKind | undefined,
  subtractOverhead: boolean,
): ComposePassRow {
  const passDur = (p: ComposePassRow): bigint =>
    subtractOverhead ? rowActiveDur(p) : rowRealDur(p);

  const pickHeaviest = (
    list: ReadonlyArray<ComposePassRow>,
  ): ComposePassRow => {
    let best = list[0]!;
    let bestDur = passDur(best);
    for (let i = 1; i < list.length; i++) {
      const cand = list[i]!;
      const candDur = passDur(cand);
      if (candDur > bestDur) {
        best = cand;
        bestDur = candDur;
      }
    }
    return best;
  };

  if (preferredKind !== undefined) {
    const targetFam = passKindFamilyLabel(preferredKind);
    const matching = frame.passes.filter(
      (p) => passKindFamilyLabel(p.passKind) === targetFam,
    );
    if (matching.length > 0) {
      return pickHeaviest(matching);
    }
  }
  return pickHeaviest(frame.passes);
}
