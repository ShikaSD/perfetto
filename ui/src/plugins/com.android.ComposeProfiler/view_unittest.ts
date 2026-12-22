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

import {HighPrecisionTime} from '../../base/high_precision_time';
import {HighPrecisionTimeSpan} from '../../base/high_precision_time_span';
import {TimeScale} from '../../base/time_scale';
import {Time} from '../../base/time';
import m from 'mithril';
import type {Trace} from '../../public/trace';
import type {Engine} from '../../trace_processor/engine';
import type {VirtualOverlayCanvasDrawContext} from '../../widgets/virtual_overlay_canvas';
import {
  detectComposeProfilerData,
  loadAllComposePasses,
  loadTraceDoFrames,
  materializeComposeProfilerTables,
  queryCallstackForSlice,
} from './sql_loader';
import {
  CLOCK_PAUSED_FILL,
  CLOCK_RUNNING_FILL,
  CLOCK_STRIP_HEIGHT_PX,
  ComposeFlameChart,
  type ComposeFlameChartAttrs,
  NESTED_APPLY_BORDER,
  NESTED_APPLY_FILL,
  NESTED_RECOMPOSE_BORDER,
  NESTED_RECOMPOSE_FILL,
  computeFlameScreenBounds,
  hitTestClockSpan,
} from './flamechart';
import {ComposeProfilerController} from './details_panel';
import {
  type AlignedClockStateSpan,
  type ComposeApplySpanRow,
  type ComposeClockStateSpan,
  type ComposePassRow,
  type ComposeRecomposeSpanRow,
  type ComposeStateEventRow,
  type ComposeUiSpanRow,
  type ProfilerSubview,
  type SlotTreeEvent,
  type TraceDoFrameRow,
  buildApplyTree,
  buildRecomposeTree,
  buildUiTree,
  reconstructSlotTreeAt,
} from './model';

/**
 * Recursively asserts Mithril's fragment key invariants on any rendered Vnode tree:
 * inside any fragment/child list, either ALL children have unique keys or NONE have keys.
 */
function assertValidMithrilTree(node: unknown, path = 'root'): void {
  if (node === null || node === undefined || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    let seenKeyed = false;
    let seenUnkeyed = false;
    const keys = new Set<string | number>();
    for (let i = 0; i < node.length; i++) {
      const child = node[i] as {key?: string | number} | null | undefined;
      if (child === null || child === undefined || typeof child !== 'object') {
        seenUnkeyed = true;
      } else {
        if (child.key !== undefined) {
          seenKeyed = true;
          expect(
            keys.has(child.key),
            `Duplicate key ${String(child.key)} at ${path}[${i}]`,
          ).toBe(false);
          keys.add(child.key);
        } else {
          seenUnkeyed = true;
        }
        assertValidMithrilTree(child, `${path}[${i}]`);
      }
    }
    expect(
      seenKeyed && seenUnkeyed,
      `Mixed keyed and unkeyed children at ${path}`,
    ).toBe(false);
    return;
  }
  const v = node as {tag?: unknown; children?: unknown};
  if (v.children !== undefined) {
    assertValidMithrilTree(v.children, `${path}.${String(v.tag ?? 'vnode')}`);
  }
}

function makePass(overrides: Partial<ComposePassRow> = {}): ComposePassRow {
  return {
    sliceId: 10,
    trackId: 2,
    utid: 1,
    upid: 1,
    ts: 1000n,
    dur: 5000n,
    name: 'Compose:measure',
    atraceSliceId: 100,
    atraceTrackId: 1,
    atraceName: 'AndroidOwner:measureAndLayout',
    passId: 1n,
    passKind: 'COMPOSE_PASS_MEASURE',
    hostId: 1,
    cancelled: false,
    listenerOverheadNs: 100n,
    recomposedCount: 3,
    skippedCount: 1,
    addedCount: 1,
    invalidatedCount: 1,
    executedNodeCount: 4,
    cachedNodeCount: 2,
    ...overrides,
  };
}

describe('Mithril vnode normalization & key invariants', () => {
  const slotEvents: SlotTreeEvent[] = [
    {
      sliceId: 1,
      ts: 100n,
      hostId: 1,
      compositeKeyHash: 10n,
      parentCompositeKeyHash: 0n,
      compositeKeyHash32: 10,
      groupKey: 9101,
      scopeId: 1,
      displayName: 'androidx.compose.ui.platform.Outer (Outer.kt:10)',
      isFullSnapshotReset: false,
      removedSubtree: false,
      deactivatedSubtree: false,
      hostDisposed: false,
    },
    {
      sliceId: 2,
      ts: 110n,
      hostId: 1,
      compositeKeyHash: 20n,
      parentCompositeKeyHash: 10n,
      compositeKeyHash32: 20,
      groupKey: 9102,
      scopeId: 2,
      nodeId: 200,
      displayName: 'androidx.compose.foundation.layout.Box (Box.kt:20)',
      isFullSnapshotReset: false,
      removedSubtree: false,
      deactivatedSubtree: false,
      hostDisposed: false,
    },
    {
      sliceId: 3,
      ts: 120n,
      hostId: 1,
      compositeKeyHash: 30n,
      parentCompositeKeyHash: 10n,
      compositeKeyHash32: 30,
      groupKey: 9103,
      scopeId: 3,
      nodeId: 300,
      displayName: 'androidx.compose.material3.Text (Text.kt:30)',
      isFullSnapshotReset: false,
      removedSubtree: false,
      deactivatedSubtree: false,
      hostDisposed: false,
    },
  ];
  const slotSnapshot = reconstructSlotTreeAt(slotEvents, 10_000n);

  test('ComposeFlameChart.view handles zoomed viewports, filtered cachedRings + selectedWrite, and all subviews without key errors', () => {
    const uiPass = makePass();
    const uiSpans: ComposeUiSpanRow[] = [
      {
        sliceId: 1001,
        ts: 1000n,
        dur: 2000n,
        name: 'LayoutNode:measure',
        passId: 1n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_CACHED',
        nodeId: 200,
        compositeKeyHash32: 20,
        overheadNs: 10n,
        causes: ['UI_CAUSE_STATE_DIRECT'],
        invalidatingStateIds: [77],
        incomingFlowSliceIds: [501],
      },
      {
        sliceId: 1002,
        ts: 3100n,
        dur: 2500n,
        name: 'LayoutNode:measure',
        passId: 1n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_CACHED',
        nodeId: 300,
        compositeKeyHash32: 30,
        overheadNs: 10n,
        causes: ['UI_CAUSE_STATE_DIRECT'],
        invalidatingStateIds: [88],
        incomingFlowSliceIds: [502],
      },
    ];
    const stateEvents: ComposeStateEventRow[] = [
      {
        sliceId: 501,
        trackId: 1,
        ts: 800n,
        name: 'State write of MutableIntState(value=1)@111',
        kind: 'STATE_WRITE',
        stateId: 77,
        stateDisplayName: 'MutableIntState(value=1)@111',
        hostId: 1,
        compositeKeyHash: 20n,
        nodeId: 200,
        passId: 1n,
        listenerOverheadNs: 0n,
        outgoingFlowSliceIds: [1001],
      },
      {
        sliceId: 502,
        trackId: 1,
        ts: 850n,
        name: 'State write of MutableIntState(value=2)@222',
        kind: 'STATE_WRITE',
        stateId: 88,
        stateDisplayName: 'MutableIntState(value=2)@222',
        hostId: 1,
        compositeKeyHash: 30n,
        nodeId: 300,
        passId: 1n,
        listenerOverheadNs: 0n,
        outgoingFlowSliceIds: [1002],
      },
    ];

    const recomposePass = makePass({
      sliceId: 11,
      passId: 2n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      name: 'Compose:recompose',
      atraceName: 'Compose:recompose',
    });
    const recomposeSpans: ComposeRecomposeSpanRow[] = [
      {
        sliceId: 2001,
        ts: 1000n,
        dur: 4000n,
        name: 'Outer (Outer.kt:10)',
        passId: 2n,
        hostId: 1,
        compositeKeyHash: 10n,
        parentCompositeKeyHash: 0n,
        groupKey: 9101,
        isGroupless: false,
        status: 'GROUP_STATUS_INVALIDATED',
        overheadNs: 50n,
        dirty1: 0,
        dirty2: 0,
        invalidatingStateIds: [77],
        incomingFlowSliceIds: [501],
      },
      {
        sliceId: 2002,
        parentSliceId: 2001,
        ts: 1200n,
        dur: 0n,
        name: 'Box (Box.kt:20)',
        passId: 2n,
        hostId: 1,
        compositeKeyHash: 20n,
        parentCompositeKeyHash: 10n,
        groupKey: 9102,
        isGroupless: false,
        status: 'GROUP_STATUS_SKIPPED',
        overheadNs: 0n,
        dirty1: 0,
        dirty2: 0,
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
    ];

    const applyPass = makePass({
      sliceId: 12,
      passId: 3n,
      passKind: 'COMPOSE_PASS_APPLY',
      name: 'Compose:applyChanges',
      atraceName: 'Compose:applyChanges',
    });
    const applySpans: ComposeApplySpanRow[] = [
      {
        sliceId: 3001,
        ts: 1000n,
        dur: 2000n,
        name: 'Node Update',
        passId: 3n,
        hostId: 1,
        kind: 'APPLY_OP_UPDATE_NODE',
        compositeKeyHash: 20n,
        nodeId: 200,
      },
    ];

    const chart = new ComposeFlameChart();

    for (const fillComposables of [false, true]) {
      const uiTree = buildUiTree({
        pass: uiPass,
        uiSpans,
        slotSnapshot,
        stateEvents,
        fillComposables,
        subtractOverhead: false,
      });
      expect(uiTree.cachedRings.length).toBeGreaterThanOrEqual(2);
      const firstWriteKey = uiTree.writes[0]?.writeKey;

      for (const [subview, viewRange, query, selWrite] of [
        ['ui_tree', [0, 1], '', undefined],
        ['ui_requests', [0, 1], '', firstWriteKey],
        ['ui_requests', [0.15, 0.55], 'Box', firstWriteKey],
      ] as ReadonlyArray<
        [ProfilerSubview, [number, number], string, string | undefined]
      >) {
        const startOffset = Math.round(
          viewRange[0] * Number(uiTree.boundsDurNs),
        );
        const durOffset = Math.max(
          1,
          Math.round(
            (viewRange[1] - viewRange[0]) * Number(uiTree.boundsDurNs),
          ),
        );
        (chart as unknown as {visibleSpan: HighPrecisionTimeSpan}).visibleSpan =
          new HighPrecisionTimeSpan(
            new HighPrecisionTime(Time.fromRaw(uiTree.boundsStartTs)).addNumber(
              startOffset,
            ),
            durOffset,
          );
        const attrs: ComposeFlameChartAttrs = {
          tree: uiTree,
          passKind: uiPass.passKind,
          subview,
          compactRows: fillComposables,
          subtractOverhead: false,
          selectedNodeId: uiTree.allNodes[0]?.id,
          selectedWriteKey: selWrite,
          searchQuery: query,
          onSelectNode: () => {},
          onSearchChange: () => {},
        };
        const out = chart.view({attrs} as m.Vnode<
          ComposeFlameChartAttrs,
          ComposeFlameChart
        >);
        assertValidMithrilTree(out, `ui:${subview}:${fillComposables}`);
      }

      const applyTree = buildApplyTree({
        pass: applyPass,
        applySpans,
        slotSnapshot,
        fillComposables,
        subtractOverhead: false,
      });
      const applyOut = chart.view({
        attrs: {
          tree: applyTree,
          passKind: applyPass.passKind,
          subview: 'apply_effects',
          compactRows: false,
          subtractOverhead: false,
          selectedNodeId: applyTree.allNodes[0]?.id,
          searchQuery: '',
          onSelectNode: () => {},
          onSearchChange: () => {},
        },
      } as unknown as m.Vnode<ComposeFlameChartAttrs, ComposeFlameChart>);
      assertValidMithrilTree(applyOut, `apply:${fillComposables}`);
    }

    const recTree = buildRecomposeTree({
      pass: recomposePass,
      spans: recomposeSpans,
      slotSnapshot,
      linkedApplySpans: applySpans,
      stateEvents,
      subtractOverhead: false,
    });
    for (const subview of ['recompose_stack', 'invalidating_writes'] as const) {
      const out = chart.view({
        attrs: {
          tree: recTree,
          passKind: recomposePass.passKind,
          subview,
          compactRows: false,
          subtractOverhead: false,
          selectedNodeId: recTree.allNodes[0]?.id,
          selectedWriteKey: recTree.writes[0]?.writeKey,
          searchQuery: 'Outer',
          onSelectNode: () => {},
          onSearchChange: () => {},
        },
      } as unknown as m.Vnode<ComposeFlameChartAttrs, ComposeFlameChart>);
      assertValidMithrilTree(out, `recompose:${subview}`);
    }
  });

  test('ComposeProfilerController.render() produces valid Mithril trees across all subviews and inspector lists', () => {
    const measurePass = makePass({
      passId: 1n,
      passKind: 'COMPOSE_PASS_MEASURE',
    });
    const layoutPass = makePass({
      sliceId: 11,
      passId: 2n,
      passKind: 'COMPOSE_PASS_LAYOUT',
      atraceName: 'AndroidOwner:measureAndLayout',
    });
    const fakeTrace = {} as Trace;
    const ctrl = new ComposeProfilerController(fakeTrace);
    const uiSpans: ComposeUiSpanRow[] = [
      {
        sliceId: 1001,
        ts: 1000n,
        dur: 2000n,
        name: 'LayoutNode:measure',
        passId: 1n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_CACHED',
        nodeId: 200,
        compositeKeyHash32: 20,
        overheadNs: 10n,
        causes: ['UI_CAUSE_STATE_DIRECT', 'UI_CAUSE_APPLY_MODIFIER'],
        invalidatingStateIds: [77],
        incomingFlowSliceIds: [501],
      },
    ];
    const stateEvents: ComposeStateEventRow[] = [
      {
        sliceId: 501,
        trackId: 1,
        ts: 800n,
        name: 'State write of MutableIntState(value=1)@111',
        kind: 'STATE_WRITE',
        stateId: 77,
        stateDisplayName: 'MutableIntState(value=1)@111',
        hostId: 1,
        compositeKeyHash: 20n,
        nodeId: 200,
        passId: 1n,
        listenerOverheadNs: 0n,
        outgoingFlowSliceIds: [1001],
      },
    ];

    const c = ctrl as unknown as {
      passes: ComposePassRow[];
      passesLoaded: boolean;
      selectedPass?: ComposePassRow;
      subview: ProfilerSubview;
      loadedData?: unknown;
      callstackCache: Map<
        number,
        Array<{
          index: number;
          name: string;
          sourceFile?: string;
          lineNumber?: number;
        }>
      >;
      expandedCallstacks: Set<string>;
      rebuildTree: () => void;
    };
    c.passes = [measurePass, layoutPass];
    c.passesLoaded = true;
    c.selectedPass = measurePass;
    c.callstackCache.set(501, [
      {index: 0, name: 'Test.setValue', sourceFile: 'Test.kt', lineNumber: 42},
    ]);
    c.expandedCallstacks.add('invw:501');
    c.loadedData = {
      pass: measurePass,
      slotSnapshot,
      postApplySlotSnapshot: slotSnapshot,
      recomposeSpans: [],
      applySpans: [],
      uiSpans,
      stateEvents,
    };
    c.subview = 'ui_requests';
    c.rebuildTree();
    assertValidMithrilTree(ctrl.render(), 'ctrl:ui_requests');

    c.subview = 'ui_tree';
    c.rebuildTree();
    assertValidMithrilTree(ctrl.render(), 'ctrl:ui_tree');
  });

  test('computeFlameScreenBounds enforces strict parent-child containment for tiny trailing apply ops at 1x zoom', () => {
    const applyPass = makePass({
      sliceId: 99,
      passId: 99n,
      passKind: 'COMPOSE_PASS_APPLY',
      name: 'Compose:applyChanges',
      ts: 1_000_000n,
      dur: 20_000_000n, // 20 ms pass
      listenerOverheadNs: 0n,
    });
    const applySlotEvents: SlotTreeEvent[] = [
      {
        sliceId: 1,
        ts: 100n,
        hostId: 1,
        compositeKeyHash: 10n,
        parentCompositeKeyHash: 0n,
        compositeKeyHash32: 10,
        groupKey: 9201,
        scopeId: 1,
        displayName: 'com.example.QuickSettingTile (Tile.kt:10)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      {
        sliceId: 2,
        ts: 110n,
        hostId: 1,
        compositeKeyHash: 20n,
        parentCompositeKeyHash: 10n,
        compositeKeyHash32: 20,
        groupKey: 9202,
        scopeId: 2,
        nodeId: 222,
        displayName:
          'androidx.compose.foundation.text.BasicText (BasicText.kt:40)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
    ];
    const snap = reconstructSlotTreeAt(applySlotEvents, 50_000_000n);
    const applySpans: ComposeApplySpanRow[] = [
      // Wide earlier sibling to push BasicText to < 3 px wide at 1x zoom
      {
        sliceId: 3001,
        ts: 1_000_000n,
        dur: 19_900_000n,
        name: 'Insert Tree',
        passId: 99n,
        hostId: 1,
        kind: 'APPLY_OP_INSERT_NODE',
        compositeKeyHash: 10n,
        nodeId: 0,
      },
      // Narrow BasicText container (50 µs -> ~2px) with a tiny 20 µs trailing leaf op right at its end
      {
        sliceId: 3002,
        ts: 20_950_000n,
        dur: 50_000n,
        name: 'LayoutNode.Updater',
        passId: 99n,
        hostId: 1,
        kind: 'APPLY_OP_UPDATE_NODE',
        compositeKeyHash: 20n,
        nodeId: 222,
      },
      {
        sliceId: 3003,
        parentSliceId: 3002,
        ts: 20_980_000n, // trailing 20 µs right at BasicText's end
        dur: 20_000n,
        name: 'ComposeUiNode.set',
        passId: 99n,
        hostId: 1,
        kind: 'APPLY_OP_UPDATE_NODE',
        compositeKeyHash: 20n,
        nodeId: 222,
      },
    ];
    const tree = buildApplyTree({
      pass: applyPass,
      applySpans,
      slotSnapshot: snap,
      fillComposables: true,
      subtractOverhead: false,
    });
    const fullStart = new HighPrecisionTime(Time.fromRaw(tree.boundsStartTs));
    const fullSpan = new HighPrecisionTimeSpan(
      fullStart,
      Number(tree.boundsDurNs),
    );
    const ts = new TimeScale(fullSpan, {left: 8, right: 872});
    const bounds = computeFlameScreenBounds(
      tree,
      fullStart,
      Number(tree.boundsDurNs),
      ts,
    );

    for (const node of tree.allNodes) {
      const b = bounds.get(node.id)!;
      expect(b).toBeDefined();
      expect(b.drawRight).toBeGreaterThanOrEqual(b.drawLeft);
      if (node.parent) {
        const pb = bounds.get(node.parent.id)!;
        expect(b.drawLeft).toBeGreaterThanOrEqual(pb.drawLeft - 1e-6);
        expect(b.drawRight).toBeLessThanOrEqual(pb.drawRight + 1e-6);
      }
    }
  });

  test('ComposeProfilerController renders Changelist operations list with untraced gaps and All pass ops reset in apply_effects view', () => {
    const mockTrace = {
      timeline: {panIntoView: () => {}},
      selection: {selection: {kind: 'empty'}, selectSqlEvent: () => {}},
    } as unknown as Trace;
    const ctrl = new ComposeProfilerController(mockTrace);

    const applyPass = makePass({
      sliceId: 50,
      passId: 50n,
      passKind: 'COMPOSE_PASS_APPLY',
      name: 'Compose:applyChanges',
      ts: 10_000_000n,
      dur: 12_000_000n,
      listenerOverheadNs: 0n,
    });
    const slotSnapshot = reconstructSlotTreeAt(
      [
        {
          sliceId: 1,
          ts: 100n,
          hostId: 1,
          compositeKeyHash: 10n,
          parentCompositeKeyHash: 0n,
          compositeKeyHash32: 10,
          groupKey: 9401,
          scopeId: 1,
          displayName: 'com.example.ShadeLayout (Shade.kt:12)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
        {
          sliceId: 2,
          ts: 110n,
          hostId: 1,
          compositeKeyHash: 20n,
          parentCompositeKeyHash: 10n,
          compositeKeyHash32: 20,
          groupKey: 9402,
          scopeId: 2,
          nodeId: 222,
          displayName:
            'androidx.compose.foundation.text.BasicText (BasicText.kt:40)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
      ],
      30_000_000n,
    );
    const applySpans: ComposeApplySpanRow[] = [
      {
        sliceId: 4000,
        ts: 10_000_000n,
        dur: 12_000_000n,
        name: 'Changes.execute',
        passId: 50n,
        hostId: 1,
        kind: 'APPLY_OP_UNSPECIFIED',
        compositeKeyHash: 0n,
      },
      {
        sliceId: 4001,
        parentSliceId: 4000,
        ts: 10_100_000n,
        dur: 500_000n,
        name: 'InsertSlotsWithFixups',
        passId: 50n,
        hostId: 1,
        kind: 'APPLY_OP_APPLY_CHANGELIST',
        compositeKeyHash: 10n,
      },
      {
        sliceId: 4002,
        parentSliceId: 4001,
        ts: 10_150_000n,
        dur: 200_000n,
        name: 'UpdateNode(CombinedModifier, ComposeUiNode$Companion$$ExternalSyntheticLambda1)',
        passId: 50n,
        hostId: 1,
        kind: 'APPLY_OP_UPDATE_NODE',
        compositeKeyHash: 20n,
        nodeId: 222,
      },
      {
        sliceId: 4003,
        parentSliceId: 4000,
        ts: 18_000_000n, // > 7ms gap after 10_600_000n
        dur: 100_000n,
        name: 'AdvanceSlotsBy(2)',
        passId: 50n,
        hostId: 1,
        kind: 'APPLY_OP_SLOT_NAV',
        compositeKeyHash: 10n,
      },
    ];

    const c = ctrl as unknown as {
      passes: ComposePassRow[];
      passesLoaded: boolean;
      selectedPass?: ComposePassRow;
      subview: ProfilerSubview;
      selectedNodeId?: string;
      loadedData?: unknown;
      rebuildTree: () => void;
    };
    c.passes = [applyPass];
    c.passesLoaded = true;
    c.selectedPass = applyPass;
    c.subview = 'apply_effects';
    c.loadedData = {
      pass: applyPass,
      slotSnapshot,
      postApplySlotSnapshot: slotSnapshot,
      recomposeSpans: [],
      applySpans,
      uiSpans: [],
      stateEvents: [],
    };
    c.rebuildTree();
    // Scope to Changes.execute (4000) so list contains all nested ops + 7.4ms gap separator
    c.selectedNodeId = 'apply:4000';
    const vnode = ctrl.render();
    assertValidMithrilTree(vnode, 'ctrl:apply_effects');
    const collectText = (node: unknown): string => {
      if (node === null || node === undefined || typeof node === 'boolean') {
        return '';
      }
      if (typeof node === 'string' || typeof node === 'number') {
        return String(node);
      }
      if (Array.isArray(node)) return node.map(collectText).join(' ');
      if (typeof node === 'object') {
        const vn = node as {
          text?: unknown;
          children?: unknown;
          attrs?: {firstPanel?: unknown; secondPanel?: unknown};
        };
        return [
          vn.text !== undefined ? collectText(vn.text) : '',
          vn.children !== undefined ? collectText(vn.children) : '',
          vn.attrs?.firstPanel !== undefined
            ? collectText(vn.attrs.firstPanel)
            : '',
          vn.attrs?.secondPanel !== undefined
            ? collectText(vn.attrs.secondPanel)
            : '',
        ]
          .filter(Boolean)
          .join(' ');
      }
      return '';
    };
    const renderedText = collectText(vnode);
    expect(renderedText).toContain('Changelist operations');
    expect(renderedText).toContain('untraced / preempted gap');
    expect(renderedText).toContain('UpdateNode(CombinedModifier)');
    expect(renderedText).toContain('AdvanceSlotsBy(2)');
    expect(renderedText).toContain('All pass ops (4)');
  });

  test('ComposeProfilerController filters overhead by default (Filter overhead ON) and toggles cleanly between active and real time', () => {
    const mockTrace = {
      timeline: {panIntoView: () => {}},
      selection: {selection: {kind: 'empty'}, selectSqlEvent: () => {}},
    } as unknown as Trace;
    const ctrl = new ComposeProfilerController(mockTrace);

    const pass = makePass({
      sliceId: 80,
      passId: 80n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 1_000_000n,
      dur: 50_000n,
      listenerOverheadNs: 40_000n,
      pausedDurationNs: 40_000n,
      realDurationNs: 50_000n,
      realStartNs: 1_000_000n,
      activeStartNs: 100_000n,
    });
    const slotSnapshot = reconstructSlotTreeAt([], 2_000_000n);
    const spans: ComposeRecomposeSpanRow[] = [
      {
        sliceId: 81,
        ts: 1_000_000n,
        dur: 50_000n,
        name: 'com.example.RootComp',
        passId: 80n,
        hostId: 1,
        compositeKeyHash: 10n,
        parentCompositeKeyHash: 0n,
        groupKey: 1001,
        isGroupless: false,
        status: 'GROUP_STATUS_RECOMPOSED',
        overheadNs: 40_000n,
        pausedDurationNs: 40_000n,
        realDurationNs: 50_000n,
        realStartNs: 1_000_000n,
        activeStartNs: 100_000n,
        dirty1: 0,
        dirty2: 0,
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
    ];

    const c = ctrl as unknown as {
      passes: ComposePassRow[];
      passesLoaded: boolean;
      selectedPass?: ComposePassRow;
      subview: ProfilerSubview;
      subtractOverhead: boolean;
      cachedTree?: {boundsDurNs: bigint; adjustedTotalDurNs: bigint};
      loadedData?: unknown;
      rebuildTree: () => void;
      toggleOverheadSubtraction: () => void;
    };
    expect(c.subtractOverhead).toBe(true);
    c.passes = [pass];
    c.passesLoaded = true;
    c.selectedPass = pass;
    c.subview = 'recompose_stack';
    c.loadedData = {
      pass,
      slotSnapshot,
      postApplySlotSnapshot: slotSnapshot,
      recomposeSpans: spans,
      applySpans: [],
      uiSpans: [],
      stateEvents: [],
    };
    c.rebuildTree();

    const collectText = (node: unknown): string => {
      if (node === null || node === undefined || typeof node === 'boolean') {
        return '';
      }
      if (typeof node === 'string' || typeof node === 'number') {
        return String(node);
      }
      if (Array.isArray(node)) return node.map(collectText).join(' ');
      if (typeof node === 'object') {
        const vn = node as {
          text?: unknown;
          children?: unknown;
          attrs?: {firstPanel?: unknown; secondPanel?: unknown};
        };
        return [
          vn.text !== undefined ? collectText(vn.text) : '',
          vn.children !== undefined ? collectText(vn.children) : '',
          vn.attrs?.firstPanel !== undefined
            ? collectText(vn.attrs.firstPanel)
            : '',
          vn.attrs?.secondPanel !== undefined
            ? collectText(vn.attrs.secondPanel)
            : '',
        ]
          .filter(Boolean)
          .join(' ');
      }
      return '';
    };

    expect(c.cachedTree!.boundsDurNs).toBe(10_000n);
    expect(c.cachedTree!.adjustedTotalDurNs).toBe(10_000n);
    const activeText = collectText(ctrl.render());
    expect(activeText).toContain('Filter overhead (-40.0 µs)');
    expect(activeText).toContain('real 50.0 µs · paused 40.0 µs');

    const origRedraw = m.redraw;
    (m as unknown as {redraw: () => void}).redraw = () => {};
    try {
      c.toggleOverheadSubtraction();
    } finally {
      (m as unknown as {redraw: typeof m.redraw}).redraw = origRedraw;
    }
    expect(c.subtractOverhead).toBe(false);
    expect(c.cachedTree!.boundsDurNs).toBe(50_000n);
    expect(c.cachedTree!.adjustedTotalDurNs).toBe(50_000n);
    const realText = collectText(ctrl.render());
    expect(realText).toContain('Filter overhead');
    expect(realText).not.toContain('Filter overhead (-');
    expect(realText).toContain('active 10.0 µs · paused 40.0 µs');
  });

  test('drawFlameCanvas paints rows inside VirtualOverlayCanvas canvasRect overdraw bands (beyond viewportRect)', () => {
    const pass = makePass({
      sliceId: 90,
      passId: 90n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 1_000n,
      dur: 5_000n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 5_000n,
      realStartNs: 1_000n,
      activeStartNs: 1_000n,
    });
    const deepSpans: ComposeRecomposeSpanRow[] = [];
    for (let d = 0; d < 28; d++) {
      deepSpans.push({
        sliceId: 9000 + d,
        parentSliceId: d === 0 ? undefined : 9000 + d - 1,
        ts: 1_000n,
        dur: 5_000n,
        name: `DeepRow${d} (Deep.kt:${d + 1})`,
        passId: 90n,
        hostId: 1,
        compositeKeyHash: BigInt(100 + d),
        parentCompositeKeyHash: d === 0 ? 0n : BigInt(100 + d - 1),
        groupKey: 5000 + d,
        isGroupless: false,
        status: 'GROUP_STATUS_RECOMPOSED',
        overheadNs: 0n,
        dirty1: 0,
        dirty2: 0,
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      });
    }
    const tree = buildRecomposeTree({
      pass,
      spans: deepSpans,
      slotSnapshot,
      linkedApplySpans: [],
      stateEvents: [],
      subtractOverhead: false,
    });
    expect(tree.maxDepth).toBeGreaterThanOrEqual(27);

    const chart = new ComposeFlameChart();
    const attrs: ComposeFlameChartAttrs = {
      tree,
      passKind: pass.passKind,
      subview: 'recompose_stack',
      subtractOverhead: false,
      compactRows: false,
      searchQuery: '',
      onSelectNode: () => {},
      onSearchChange: () => {},
    };
    chart.view(m(ComposeFlameChart, attrs) as m.Vnode<ComposeFlameChartAttrs>);

    const fillRectCalls: Array<{x: number; y: number; w: number; h: number}> =
      [];
    const mockCtx = {
      font: '',
      textBaseline: 'alphabetic',
      textAlign: 'start',
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke: () => {},
      fill: () => {},
      fillText: () => {},
      roundRect: () => {},
      createPattern: () => null,
      measureText: (t: string) => ({width: t.length * 6}),
      fillRect: (x: number, y: number, w: number, h: number) => {
        fillRectCalls.push({x, y, w, h});
      },
      strokeRect: () => {},
    } as unknown as CanvasRenderingContext2D;

    const makeRect = (
      left: number,
      top: number,
      right: number,
      bottom: number,
    ) =>
      ({
        left,
        top,
        right,
        bottom,
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      }) as unknown as VirtualOverlayCanvasDrawContext['viewportRect'];

    const drawCtx: VirtualOverlayCanvasDrawContext = {
      ctx: mockCtx,
      dom: {} as Element,
      virtualCanvasSize: {width: 800, height: 650},
      viewportRect: makeRect(0, 0, 800, 200),
      canvasRect: makeRect(0, 0, 800, 500),
      renderer: {} as VirtualOverlayCanvasDrawContext['renderer'],
    };

    (
      chart as unknown as {
        drawFlameCanvas: (c: VirtualOverlayCanvasDrawContext) => void;
      }
    ).drawFlameCanvas(drawCtx);

    const inViewport = fillRectCalls.filter((r) => r.y < 200 && r.h >= 14);
    const inBottomOverdraw = fillRectCalls.filter(
      (r) => r.y >= 200 && r.y < 500 && r.h >= 14,
    );
    const beyondCanvas = fillRectCalls.filter((r) => r.y >= 500 && r.h >= 14);

    expect(inViewport.length).toBeGreaterThanOrEqual(8);
    expect(inBottomOverdraw.length).toBeGreaterThanOrEqual(12);
    expect(beyondCanvas.length).toBe(0);
  });

  test('ComposeFlameChart renders clock strip canvas and legend only when subtractOverhead=false and clockSpans non-empty', () => {
    const pass = makePass({
      sliceId: 120,
      passId: 120n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 1_000_000n,
      dur: 50_000n,
      listenerOverheadNs: 20_000n,
      pausedDurationNs: 20_000n,
      realDurationNs: 50_000n,
      realStartNs: 1_000_000n,
      activeStartNs: 100_000n,
    });
    const spans: ComposeRecomposeSpanRow[] = [
      {
        sliceId: 121,
        ts: 1_000_000n,
        dur: 50_000n,
        name: 'com.example.ClockStripRoot',
        passId: 120n,
        hostId: 1,
        compositeKeyHash: 10n,
        parentCompositeKeyHash: 0n,
        groupKey: 9101,
        isGroupless: false,
        status: 'GROUP_STATUS_RECOMPOSED',
        overheadNs: 20_000n,
        pausedDurationNs: 20_000n,
        realDurationNs: 50_000n,
        realStartNs: 1_000_000n,
        activeStartNs: 100_000n,
        dirty1: 0,
        dirty2: 0,
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
    ];
    const clockSpans: ComposeClockStateSpan[] = [
      {sliceId: 500, ts: 1_000_000n, dur: 30_000n, state: 'Running'},
      {sliceId: 501, ts: 1_030_000n, dur: 20_000n, state: 'Paused'},
    ];

    const findTags = (node: unknown, tagPrefix: string): unknown[] => {
      const out: unknown[] = [];
      if (node === null || node === undefined || typeof node !== 'object') {
        return out;
      }
      if (Array.isArray(node)) {
        for (const item of node) out.push(...findTags(item, tagPrefix));
        return out;
      }
      const vn = node as {
        tag?: unknown;
        attrs?: {className?: unknown};
        children?: unknown;
      };
      if (
        vn.tag === 'canvas' &&
        typeof vn.attrs?.className === 'string' &&
        vn.attrs.className.includes(tagPrefix)
      ) {
        out.push(vn);
      }
      if (vn.children !== undefined) {
        out.push(...findTags(vn.children, tagPrefix));
      }
      return out;
    };

    const collectText = (node: unknown): string => {
      if (node === null || node === undefined || typeof node === 'boolean') {
        return '';
      }
      if (typeof node === 'string' || typeof node === 'number') {
        return String(node);
      }
      if (Array.isArray(node)) return node.map(collectText).join(' ');
      if (typeof node === 'object') {
        const vn = node as {text?: unknown; children?: unknown};
        return [
          vn.text !== undefined ? collectText(vn.text) : '',
          vn.children !== undefined ? collectText(vn.children) : '',
        ]
          .filter(Boolean)
          .join(' ');
      }
      return '';
    };

    const realTree = buildRecomposeTree({
      pass,
      spans,
      slotSnapshot,
      linkedApplySpans: [],
      stateEvents: [],
      subtractOverhead: false,
    });
    const activeTree = buildRecomposeTree({
      pass,
      spans,
      slotSnapshot,
      linkedApplySpans: [],
      stateEvents: [],
      subtractOverhead: true,
    });

    const chart = new ComposeFlameChart();

    // 1. Visible when subtractOverhead=false and clockSpans non-empty
    const visibleOut = chart.view({
      attrs: {
        tree: realTree,
        passKind: pass.passKind,
        subview: 'recompose_stack',
        compactRows: false,
        subtractOverhead: false,
        clockSpans,
        searchQuery: '',
        onSelectNode: () => {},
        onSearchChange: () => {},
      },
    } as unknown as m.Vnode<ComposeFlameChartAttrs, ComposeFlameChart>);
    assertValidMithrilTree(visibleOut, 'clock:visible');
    expect(findTags(visibleOut, 'cp-flame-clock')).toHaveLength(1);
    const visibleText = collectText(visibleOut);
    expect(visibleText).toContain('Clock: Running (30.0 µs)');
    expect(visibleText).toContain('Clock: Paused (20.0 µs)');

    // 2. Hidden when subtractOverhead=true
    const filteredOut = chart.view({
      attrs: {
        tree: activeTree,
        passKind: pass.passKind,
        subview: 'recompose_stack',
        compactRows: false,
        subtractOverhead: true,
        clockSpans,
        searchQuery: '',
        onSelectNode: () => {},
        onSearchChange: () => {},
      },
    } as unknown as m.Vnode<ComposeFlameChartAttrs, ComposeFlameChart>);
    assertValidMithrilTree(filteredOut, 'clock:subtractOverhead');
    expect(findTags(filteredOut, 'cp-flame-clock')).toHaveLength(0);
    expect(collectText(filteredOut)).not.toContain('Clock: Running');

    // 3. Hidden when clockSpans is empty
    const emptyOut = chart.view({
      attrs: {
        tree: realTree,
        passKind: pass.passKind,
        subview: 'recompose_stack',
        compactRows: false,
        subtractOverhead: false,
        clockSpans: [],
        searchQuery: '',
        onSelectNode: () => {},
        onSearchChange: () => {},
      },
    } as unknown as m.Vnode<ComposeFlameChartAttrs, ComposeFlameChart>);
    assertValidMithrilTree(emptyOut, 'clock:empty');
    expect(findTags(emptyOut, 'cp-flame-clock')).toHaveLength(0);
    expect(collectText(emptyOut)).not.toContain('Clock: Paused');
  });

  test('drawClockStrip renders wide blocks and stacked split columns for sub-pixel mixed Running/Paused regions', () => {
    const pass = makePass({
      sliceId: 130,
      passId: 130n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 0n,
      dur: 1_000_000n,
      realDurationNs: 1_000_000n,
      realStartNs: 0n,
      listenerOverheadNs: 0n,
    });
    const spans: ComposeRecomposeSpanRow[] = [
      {
        sliceId: 131,
        ts: 0n,
        dur: 1_000_000n,
        name: 'com.example.WideAndSubpixelRoot',
        passId: 130n,
        hostId: 1,
        compositeKeyHash: 10n,
        parentCompositeKeyHash: 0n,
        groupKey: 9101,
        isGroupless: false,
        status: 'GROUP_STATUS_RECOMPOSED',
        overheadNs: 0n,
        realDurationNs: 1_000_000n,
        realStartNs: 0n,
        dirty1: 0,
        dirty2: 0,
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
    ];
    // Total width 800px => usable 784px for 1_000_000ns (~1275.5ns/px).
    // Span 1: wide Running [0, 400_000ns] (~313px)
    // Spans 2..5: tiny sub-pixel alternating Paused/Running inside [500_000ns, 501_000ns] (< 1px total!)
    const clockSpans: ComposeClockStateSpan[] = [
      {sliceId: 1, ts: 0n, dur: 400_000n, state: 'Running'},
      {sliceId: 2, ts: 500_000n, dur: 300n, state: 'Paused'},
      {sliceId: 3, ts: 500_300n, dur: 200n, state: 'Running'},
      {sliceId: 4, ts: 500_500n, dur: 300n, state: 'Paused'},
      {sliceId: 5, ts: 500_800n, dur: 200n, state: 'Running'},
    ];
    const tree = buildRecomposeTree({
      pass,
      spans,
      slotSnapshot,
      linkedApplySpans: [],
      stateEvents: [],
      subtractOverhead: false,
    });

    const chart = new ComposeFlameChart();
    chart.view({
      attrs: {
        tree,
        passKind: pass.passKind,
        subview: 'recompose_stack',
        compactRows: false,
        subtractOverhead: false,
        clockSpans,
        searchQuery: '',
        onSelectNode: () => {},
        onSearchChange: () => {},
      },
    } as unknown as m.Vnode<ComposeFlameChartAttrs, ComposeFlameChart>);

    const rects: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      fill: string;
    }> = [];
    const texts: string[] = [];
    const mockCtx = {
      font: '',
      textBaseline: 'alphabetic',
      textAlign: 'start',
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      save: () => {},
      restore: () => {},
      scale: () => {},
      clearRect: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke: () => {},
      measureText: (t: string) => ({width: t.length * 6}),
      fillText: (t: string) => {
        texts.push(t);
      },
      fillRect: (x: number, y: number, w: number, h: number) => {
        rects.push({x, y, w, h, fill: String(mockCtx.fillStyle)});
      },
      strokeRect: () => {},
    } as unknown as CanvasRenderingContext2D;

    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => mockCtx,
    } as unknown as HTMLCanvasElement;

    const internal = chart as unknown as {
      viewportWidth: number;
      clockCanvasEl?: HTMLCanvasElement;
      drawClockStrip: () => void;
    };
    internal.viewportWidth = 800;
    internal.clockCanvasEl = fakeCanvas;
    internal.drawClockStrip();

    // Wide block drawn with Running fill and label
    const wideBlock = rects.find(
      (r) =>
        r.fill === CLOCK_RUNNING_FILL &&
        r.w > 200 &&
        r.h === CLOCK_STRIP_HEIGHT_PX - 5,
    );
    expect(wideBlock).toBeDefined();
    expect(texts).toContain('Running');

    // Mixed sub-pixel region around x ~ 400 renders stacked Paused (top) + Running (bottom) 1px column(s)
    const subPaused = rects.filter(
      (r) =>
        r.fill === CLOCK_PAUSED_FILL &&
        r.w === 1 &&
        r.h < CLOCK_STRIP_HEIGHT_PX - 5,
    );
    const subRunning = rects.filter(
      (r) =>
        r.fill === CLOCK_RUNNING_FILL &&
        r.w === 1 &&
        r.h < CLOCK_STRIP_HEIGHT_PX - 5,
    );
    expect(subPaused.length).toBeGreaterThanOrEqual(1);
    expect(subRunning.length).toBeGreaterThanOrEqual(1);
    const matchingBottom = subRunning.find((sr) =>
      subPaused.some((sp) => sp.x === sr.x && sr.y === sp.y + sp.h),
    );
    expect(matchingBottom).toBeDefined();
  });

  test('hitTestClockSpan returns exact span and pixel bucket aggregate when multiple spans share a pixel', () => {
    const fullStart = new HighPrecisionTime(Time.fromRaw(0n));
    const ts = new TimeScale(new HighPrecisionTimeSpan(fullStart, 1_000_000), {
      left: 8,
      right: 792,
    });
    const aligned: AlignedClockStateSpan[] = [
      {
        sliceId: 1,
        startNs: 0n,
        endNs: 400_000n,
        durNs: 400_000n,
        fullStartNs: 0n,
        fullDurNs: 400_000n,
        state: 'Running',
      },
      {
        sliceId: 2,
        startNs: 500_000n,
        endNs: 500_300n,
        durNs: 300n,
        fullStartNs: 500_000n,
        fullDurNs: 300n,
        state: 'Paused',
      },
      {
        sliceId: 3,
        startNs: 500_300n,
        endNs: 500_500n,
        durNs: 200n,
        fullStartNs: 500_300n,
        fullDurNs: 200n,
        state: 'Running',
      },
      {
        sliceId: 4,
        startNs: 500_500n,
        endNs: 500_900n,
        durNs: 400n,
        fullStartNs: 500_500n,
        fullDurNs: 400n,
        state: 'Paused',
      },
    ];

    // Single wide span hit: no bucket
    const wideX = ts.timeToPx(Time.fromRaw(200_000n));
    const wideHit = hitTestClockSpan(aligned, ts, wideX);
    expect(wideHit).toBeDefined();
    expect(wideHit!.span.sliceId).toBe(1);
    expect(wideHit!.bucket).toBeUndefined();

    // Two wide neighboring spans meeting at a pixel boundary: no bucket (neither is sub-pixel)
    const boundaryAligned: AlignedClockStateSpan[] = [
      {
        sliceId: 10,
        startNs: 0n,
        endNs: 500_000n,
        durNs: 500_000n,
        fullStartNs: 0n,
        fullDurNs: 500_000n,
        state: 'Running',
      },
      {
        sliceId: 11,
        startNs: 500_000n,
        endNs: 1_000_000n,
        durNs: 500_000n,
        fullStartNs: 500_000n,
        fullDurNs: 500_000n,
        state: 'Paused',
      },
    ];
    const boundaryX = ts.timeToPx(Time.fromRaw(500_000n));
    const boundaryHit = hitTestClockSpan(boundaryAligned, ts, boundaryX);
    expect(boundaryHit).toBeDefined();
    expect(boundaryHit!.bucket).toBeUndefined();

    // Dense sub-pixel cluster hit: returns exact hit span plus clipped pixel bucket summary
    const clusterX = ts.timeToPx(Time.fromRaw(500_400n));
    const clusterHit = hitTestClockSpan(aligned, ts, clusterX);
    expect(clusterHit).toBeDefined();
    expect(clusterHit!.span.sliceId).toBe(3);
    expect(clusterHit!.bucket).toEqual({
      pausedCount: 2,
      pausedDurNs: 700n,
      runningCount: 1,
      runningDurNs: 200n,
    });
  });

  test('ComposeFlameChart headerOffsetPx and hitTestNode account for CLOCK_STRIP_HEIGHT_PX when visible vs hidden', () => {
    const pass = makePass({
      sliceId: 140,
      passId: 140n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 1_000_000n,
      dur: 50_000n,
      realDurationNs: 50_000n,
      realStartNs: 1_000_000n,
      listenerOverheadNs: 0n,
    });
    const spans: ComposeRecomposeSpanRow[] = [
      {
        sliceId: 141,
        ts: 1_000_000n,
        dur: 50_000n,
        name: 'com.example.OffsetRoot',
        passId: 140n,
        hostId: 1,
        compositeKeyHash: 10n,
        parentCompositeKeyHash: 0n,
        groupKey: 9101,
        isGroupless: false,
        status: 'GROUP_STATUS_RECOMPOSED',
        overheadNs: 0n,
        realDurationNs: 50_000n,
        realStartNs: 1_000_000n,
        dirty1: 0,
        dirty2: 0,
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
    ];
    const tree = buildRecomposeTree({
      pass,
      spans,
      slotSnapshot,
      linkedApplySpans: [],
      stateEvents: [],
      subtractOverhead: false,
    });
    const clockSpans: ComposeClockStateSpan[] = [
      {sliceId: 601, ts: 1_000_000n, dur: 50_000n, state: 'Running'},
    ];

    const chart = new ComposeFlameChart();
    const internal = chart as unknown as {
      viewportWidth: number;
      headerOffsetPx: () => number;
      hitTestNode: (x: number, bodyY: number) => {id: string} | undefined;
    };
    internal.viewportWidth = 800;

    // Hidden (no clockSpans): headerOffsetPx = 20 (ruler only)
    chart.view({
      attrs: {
        tree,
        passKind: pass.passKind,
        subview: 'recompose_stack',
        compactRows: false,
        subtractOverhead: false,
        clockSpans: [],
        searchQuery: '',
        onSelectNode: () => {},
        onSearchChange: () => {},
      },
    } as unknown as m.Vnode<ComposeFlameChartAttrs, ComposeFlameChart>);
    const hiddenHeaderOffset = internal.headerOffsetPx();
    expect(hiddenHeaderOffset).toBe(20);
    // At viewport y = 30, bodyY = 10 -> hits depth 0 row (topPad=6, height=18)
    expect(internal.hitTestNode(100, 30 - hiddenHeaderOffset)?.id).toBe(
      'recompose:141',
    );

    // Visible (with clockSpans): headerOffsetPx = 20 + CLOCK_STRIP_HEIGHT_PX (38)
    chart.view({
      attrs: {
        tree,
        passKind: pass.passKind,
        subview: 'recompose_stack',
        compactRows: false,
        subtractOverhead: false,
        clockSpans,
        searchQuery: '',
        onSelectNode: () => {},
        onSearchChange: () => {},
      },
    } as unknown as m.Vnode<ComposeFlameChartAttrs, ComposeFlameChart>);
    const visibleHeaderOffset = internal.headerOffsetPx();
    expect(visibleHeaderOffset).toBe(20 + CLOCK_STRIP_HEIGHT_PX);
    // At viewport y = 30 (inside clock strip), bodyY = -8 -> does NOT hit flame node
    expect(internal.hitTestNode(100, 30 - visibleHeaderOffset)).toBeUndefined();
    // At viewport y = 30 + CLOCK_STRIP_HEIGHT_PX (48), bodyY = 10 -> hits depth 0 row
    expect(
      internal.hitTestNode(
        100,
        30 + CLOCK_STRIP_HEIGHT_PX - visibleHeaderOffset,
      )?.id,
    ).toBe('recompose:141');
  });

  test('ComposeProfilerController.render() shows clock strip when subtractOverhead is toggled OFF and hides it when ON', () => {
    const mockTrace = {
      timeline: {panIntoView: () => {}},
      selection: {selection: {kind: 'empty'}, selectSqlEvent: () => {}},
    } as unknown as Trace;
    const ctrl = new ComposeProfilerController(mockTrace);

    const pass = makePass({
      sliceId: 150,
      passId: 150n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 1_000_000n,
      dur: 50_000n,
      listenerOverheadNs: 20_000n,
      pausedDurationNs: 20_000n,
      realDurationNs: 50_000n,
      realStartNs: 1_000_000n,
      activeStartNs: 100_000n,
    });
    const spans: ComposeRecomposeSpanRow[] = [
      {
        sliceId: 151,
        ts: 1_000_000n,
        dur: 50_000n,
        name: 'com.example.CtrlClockRoot',
        passId: 150n,
        hostId: 1,
        compositeKeyHash: 10n,
        parentCompositeKeyHash: 0n,
        groupKey: 9101,
        isGroupless: false,
        status: 'GROUP_STATUS_RECOMPOSED',
        overheadNs: 20_000n,
        pausedDurationNs: 20_000n,
        realDurationNs: 50_000n,
        realStartNs: 1_000_000n,
        activeStartNs: 100_000n,
        dirty1: 0,
        dirty2: 0,
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
    ];
    const clockSpans: ComposeClockStateSpan[] = [
      {
        sliceId: 701,
        ts: 1_000_000n,
        dur: 30_000n,
        state: 'Running',
        trackName: 'Compose:ProfilerClock',
      },
      {
        sliceId: 702,
        ts: 1_030_000n,
        dur: 20_000n,
        state: 'Paused',
        trackName: 'Compose:ProfilerClock',
      },
    ];

    const c = ctrl as unknown as {
      passes: ComposePassRow[];
      passesLoaded: boolean;
      selectedPass?: ComposePassRow;
      subview: ProfilerSubview;
      subtractOverhead: boolean;
      loadedData?: unknown;
      rebuildTree: () => void;
      toggleOverheadSubtraction: () => void;
    };
    c.passes = [pass];
    c.passesLoaded = true;
    c.selectedPass = pass;
    c.subview = 'recompose_stack';
    c.loadedData = {
      pass,
      slotSnapshot,
      postApplySlotSnapshot: slotSnapshot,
      recomposeSpans: spans,
      applySpans: [],
      uiSpans: [],
      stateEvents: [],
      clockSpans,
    };
    c.rebuildTree();

    const extractFlameAttrs = (
      node: unknown,
    ): ComposeFlameChartAttrs | undefined => {
      if (node === null || node === undefined || typeof node !== 'object') {
        return undefined;
      }
      if (Array.isArray(node)) {
        for (const item of node) {
          const hit = extractFlameAttrs(item);
          if (hit) return hit;
        }
        return undefined;
      }
      const vn = node as {
        tag?: unknown;
        attrs?: {
          firstPanel?: unknown;
          secondPanel?: unknown;
        } & Partial<ComposeFlameChartAttrs>;
        children?: unknown;
      };
      if (vn.tag === ComposeFlameChart) {
        return vn.attrs as ComposeFlameChartAttrs;
      }
      if (vn.attrs?.firstPanel !== undefined) {
        const hit = extractFlameAttrs(vn.attrs.firstPanel);
        if (hit) return hit;
      }
      if (vn.children !== undefined) {
        return extractFlameAttrs(vn.children);
      }
      return undefined;
    };

    const activeTreeVnode = ctrl.render();
    assertValidMithrilTree(activeTreeVnode, 'ctrl:clock:active');
    const activeAttrs = extractFlameAttrs(activeTreeVnode)!;
    expect(activeAttrs.subtractOverhead).toBe(true);
    expect(activeAttrs.clockSpans).toHaveLength(2);

    const chart = new ComposeFlameChart();
    const activeChartVnode = chart.view({
      attrs: activeAttrs,
    } as unknown as m.Vnode<ComposeFlameChartAttrs, ComposeFlameChart>);
    assertValidMithrilTree(activeChartVnode, 'ctrl:clock:chartActive');
    expect(JSON.stringify(activeChartVnode)).not.toContain('cp-flame-clock');

    const origRedraw = m.redraw;
    (m as unknown as {redraw: () => void}).redraw = () => {};
    try {
      c.toggleOverheadSubtraction();
    } finally {
      (m as unknown as {redraw: typeof m.redraw}).redraw = origRedraw;
    }
    expect(c.subtractOverhead).toBe(false);

    const realTreeVnode = ctrl.render();
    assertValidMithrilTree(realTreeVnode, 'ctrl:clock:real');
    const realAttrs = extractFlameAttrs(realTreeVnode)!;
    expect(realAttrs.subtractOverhead).toBe(false);
    const realChartVnode = chart.view({
      attrs: realAttrs,
    } as unknown as m.Vnode<ComposeFlameChartAttrs, ComposeFlameChart>);
    assertValidMithrilTree(realChartVnode, 'ctrl:clock:chartReal');
    expect(JSON.stringify(realChartVnode)).toContain('cp-flame-clock');
  });

  test('drawClockStrip composites shared fractional pixel column between wide Running and sub-pixel Paused spans', () => {
    const pass = makePass({
      sliceId: 160,
      passId: 160n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 0n,
      dur: 1_000_000n,
      realDurationNs: 1_000_000n,
      realStartNs: 0n,
      listenerOverheadNs: 0n,
    });
    const spans: ComposeRecomposeSpanRow[] = [
      {
        sliceId: 161,
        ts: 0n,
        dur: 1_000_000n,
        name: 'com.example.FracRoot',
        passId: 160n,
        hostId: 1,
        compositeKeyHash: 10n,
        parentCompositeKeyHash: 0n,
        groupKey: 9101,
        isGroupless: false,
        status: 'GROUP_STATUS_RECOMPOSED',
        overheadNs: 0n,
        realDurationNs: 1_000_000n,
        realStartNs: 0n,
        dirty1: 0,
        dirty2: 0,
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
    ];
    // Total width 800px => usable 784px (8..792) for 1_000_000ns.
    // Pixel col 400 spans [400, 401): time = ((400 - 8)/784)*1e6 = 500_000ns .. 501_275.5ns.
    // Wide Running span ends at 500_500ns (covers ~0.39px of col 400),
    // Sub-pixel Paused span covers [500_500ns, 501_000ns) (~0.39px of col 400).
    // Both share col 400 -> col 400 must render stacked Paused (top) + Running (bottom) 1px column!
    const clockSpans: ComposeClockStateSpan[] = [
      {sliceId: 1, ts: 0n, dur: 500_500n, state: 'Running'},
      {sliceId: 2, ts: 500_500n, dur: 500n, state: 'Paused'},
    ];
    const tree = buildRecomposeTree({
      pass,
      spans,
      slotSnapshot,
      linkedApplySpans: [],
      stateEvents: [],
      subtractOverhead: false,
    });

    const chart = new ComposeFlameChart();
    chart.view({
      attrs: {
        tree,
        passKind: pass.passKind,
        subview: 'recompose_stack',
        compactRows: false,
        subtractOverhead: false,
        clockSpans,
        searchQuery: '',
        onSelectNode: () => {},
        onSearchChange: () => {},
      },
    } as unknown as m.Vnode<ComposeFlameChartAttrs, ComposeFlameChart>);

    const rects: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      fill: string;
    }> = [];
    const mockCtx = {
      font: '',
      textBaseline: 'alphabetic',
      textAlign: 'start',
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      save: () => {},
      restore: () => {},
      scale: () => {},
      clearRect: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke: () => {},
      measureText: (t: string) => ({width: t.length * 6}),
      fillText: () => {},
      fillRect: (x: number, y: number, w: number, h: number) => {
        rects.push({x, y, w, h, fill: String(mockCtx.fillStyle)});
      },
      strokeRect: () => {},
    } as unknown as CanvasRenderingContext2D;

    const internal = chart as unknown as {
      viewportWidth: number;
      clockCanvasEl?: HTMLCanvasElement;
      drawClockStrip: () => void;
    };
    internal.viewportWidth = 800;
    internal.clockCanvasEl = {
      width: 0,
      height: 0,
      style: {width: ''},
      getContext: () => mockCtx,
    } as unknown as HTMLCanvasElement;
    internal.drawClockStrip();

    const col400Paused = rects.find(
      (r) =>
        r.x === 400 &&
        r.w === 1 &&
        r.fill === CLOCK_PAUSED_FILL &&
        r.h < CLOCK_STRIP_HEIGHT_PX - 5,
    );
    const col400Running = rects.find(
      (r) =>
        r.x === 400 &&
        r.w === 1 &&
        r.fill === CLOCK_RUNNING_FILL &&
        r.h < CLOCK_STRIP_HEIGHT_PX - 5,
    );
    expect(col400Paused).toBeDefined();
    expect(col400Running).toBeDefined();
    expect(col400Running!.y).toBe(col400Paused!.y + col400Paused!.h);
  });

  test('full clock hover cycle preserves hover across controller redraw, renders tooltip and flame band, and double-click zooms and clears hover', () => {
    const mockTrace = {
      timeline: {panIntoView: () => {}},
      selection: {selection: {kind: 'empty'}, selectSqlEvent: () => {}},
    } as unknown as Trace;
    const ctrl = new ComposeProfilerController(mockTrace);

    const pass = makePass({
      sliceId: 170,
      passId: 170n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 1_000_000n,
      dur: 100_000n,
      listenerOverheadNs: 40_000n,
      pausedDurationNs: 40_000n,
      realDurationNs: 100_000n,
      realStartNs: 1_000_000n,
      activeStartNs: 100_000n,
    });
    const spans: ComposeRecomposeSpanRow[] = [
      {
        sliceId: 171,
        ts: 1_000_000n,
        dur: 100_000n,
        name: 'com.example.HoverCycleRoot',
        passId: 170n,
        hostId: 1,
        compositeKeyHash: 10n,
        parentCompositeKeyHash: 0n,
        groupKey: 9101,
        isGroupless: false,
        status: 'GROUP_STATUS_RECOMPOSED',
        overheadNs: 40_000n,
        pausedDurationNs: 40_000n,
        realDurationNs: 100_000n,
        realStartNs: 1_000_000n,
        activeStartNs: 100_000n,
        dirty1: 0,
        dirty2: 0,
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
    ];
    const clockSpans: ComposeClockStateSpan[] = [
      {
        sliceId: 801,
        ts: 1_000_000n,
        dur: 60_000n,
        state: 'Running',
        trackName: 'Compose:ProfilerClock',
      },
      {
        sliceId: 802,
        ts: 1_060_000n,
        dur: 40_000n,
        state: 'Paused',
        trackName: 'Compose:ProfilerClock',
      },
    ];

    const c = ctrl as unknown as {
      passes: ComposePassRow[];
      passesLoaded: boolean;
      selectedPass?: ComposePassRow;
      subview: ProfilerSubview;
      subtractOverhead: boolean;
      loadedData?: unknown;
      rebuildTree: () => void;
    };
    c.passes = [pass];
    c.passesLoaded = true;
    c.selectedPass = pass;
    c.subview = 'recompose_stack';
    c.subtractOverhead = false;
    c.loadedData = {
      pass,
      slotSnapshot,
      postApplySlotSnapshot: slotSnapshot,
      recomposeSpans: spans,
      applySpans: [],
      uiSpans: [],
      stateEvents: [],
      clockSpans,
    };
    c.rebuildTree();

    const extractFlameAttrs = (
      node: unknown,
    ): ComposeFlameChartAttrs | undefined => {
      if (node === null || node === undefined || typeof node !== 'object') {
        return undefined;
      }
      if (Array.isArray(node)) {
        for (const item of node) {
          const hit = extractFlameAttrs(item);
          if (hit) return hit;
        }
        return undefined;
      }
      const vn = node as {
        tag?: unknown;
        attrs?: {firstPanel?: unknown} & Partial<ComposeFlameChartAttrs>;
        children?: unknown;
      };
      if (vn.tag === ComposeFlameChart) {
        return vn.attrs as ComposeFlameChartAttrs;
      }
      if (vn.attrs?.firstPanel !== undefined) {
        const hit = extractFlameAttrs(vn.attrs.firstPanel);
        if (hit) return hit;
      }
      if (vn.children !== undefined) return extractFlameAttrs(vn.children);
      return undefined;
    };

    const collectText = (node: unknown): string => {
      if (node === null || node === undefined || typeof node === 'boolean') {
        return '';
      }
      if (typeof node === 'string' || typeof node === 'number') {
        return String(node);
      }
      if (Array.isArray(node)) return node.map(collectText).join(' ');
      if (typeof node === 'object') {
        const vn = node as {text?: unknown; children?: unknown};
        return [
          vn.text !== undefined ? collectText(vn.text) : '',
          vn.children !== undefined ? collectText(vn.children) : '',
        ]
          .filter(Boolean)
          .join(' ');
      }
      return '';
    };

    const chart = new ComposeFlameChart();
    const internal = chart as unknown as {
      viewportWidth: number;
      viewportEl?: HTMLElement;
      hoverClockHit?: unknown;
      clockTooltip?: unknown;
      handlePointerMove: (e: MouseEvent) => void;
      handleDoubleClick: (e: MouseEvent) => void;
      drawFlameCanvas: (ctx: VirtualOverlayCanvasDrawContext) => void;
      visibleSpan: HighPrecisionTimeSpan;
    };
    internal.viewportWidth = 800;
    internal.viewportEl = {
      getBoundingClientRect: () => ({left: 0, top: 0, width: 800, height: 300}),
      clientHeight: 300,
      focus: () => {},
    } as unknown as HTMLElement;

    // Initial render
    const attrs1 = extractFlameAttrs(ctrl.render())!;
    chart.view({attrs: attrs1} as m.Vnode<
      ComposeFlameChartAttrs,
      ComposeFlameChart
    >);

    const origRedraw = m.redraw;
    const origRaf = globalThis.requestAnimationFrame;
    (m as unknown as {redraw: () => void}).redraw = () => {};
    (
      globalThis as unknown as {
        requestAnimationFrame: (cb: FrameRequestCallback) => number;
      }
    ).requestAnimationFrame = () => 1;
    try {
      // Hover over Paused span (~80% across 800px = x=640, y=28 inside clock strip [20..38))
      internal.handlePointerMove({clientX: 640, clientY: 28} as MouseEvent);
      expect(internal.hoverClockHit).toBeDefined();
      expect(internal.clockTooltip).toBeDefined();

      // Re-render through ctrl.render() (simulating Mithril redraw after pointermove)
      const attrs2 = extractFlameAttrs(ctrl.render())!;
      expect(attrs2.clockSpans).toBe(attrs1.clockSpans);
      const hoveredVnode = chart.view({
        attrs: attrs2,
      } as unknown as m.Vnode<ComposeFlameChartAttrs, ComposeFlameChart>);
      assertValidMithrilTree(hoveredVnode, 'ctrl:hover:clock');
      const hoveredText = collectText(hoveredVnode);
      expect(hoveredText).toContain('Compose:ProfilerClock · Paused');

      // Verify drawFlameCanvas paints the vertical Paused hover band
      const bandRects: Array<{
        x: number;
        y: number;
        w: number;
        h: number;
        fill: string;
      }> = [];
      const mockCtx = {
        font: '',
        textBaseline: 'alphabetic',
        textAlign: 'start',
        fillStyle: '#000',
        strokeStyle: '#000',
        lineWidth: 1,
        save: () => {},
        restore: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        stroke: () => {},
        fill: () => {},
        fillText: () => {},
        roundRect: () => {},
        createPattern: () => null,
        measureText: (t: string) => ({width: t.length * 6}),
        fillRect: (x: number, y: number, w: number, h: number) => {
          bandRects.push({x, y, w, h, fill: String(mockCtx.fillStyle)});
        },
        strokeRect: () => {},
      } as unknown as CanvasRenderingContext2D;
      const makeRect = (l: number, t: number, r: number, b: number) =>
        ({
          left: l,
          top: t,
          right: r,
          bottom: b,
          x: l,
          y: t,
          width: r - l,
          height: b - t,
        }) as unknown as VirtualOverlayCanvasDrawContext['viewportRect'];
      internal.drawFlameCanvas({
        ctx: mockCtx,
        dom: {} as Element,
        virtualCanvasSize: {width: 800, height: 240},
        viewportRect: makeRect(0, 0, 800, 240),
        canvasRect: makeRect(0, 0, 800, 240),
        renderer: {} as VirtualOverlayCanvasDrawContext['renderer'],
      });
      expect(
        bandRects.some(
          (r) =>
            r.fill === 'rgba(217, 48, 37, 0.12)' && r.h === 240 && r.w > 100,
        ),
      ).toBe(true);

      // Double-click on the Paused clock span zooms & clears stale hover/tooltip
      internal.handleDoubleClick({clientX: 640, clientY: 28} as MouseEvent);
      expect(internal.hoverClockHit).toBeUndefined();
      expect(internal.clockTooltip).toBeUndefined();
    } finally {
      (m as unknown as {redraw: typeof m.redraw}).redraw = origRedraw;
      (
        globalThis as unknown as {
          requestAnimationFrame: typeof requestAnimationFrame;
        }
      ).requestAnimationFrame = origRaf;
    }
  });

  test('ComposeProfilerController renders 2-row frame-grouped header, phase chips, OOF toggle, clamped outlier bars, and frame stepping', async () => {
    const selectedSlices: number[] = [];
    const mockEngine = {
      query: async () => ({
        iter: () => ({valid: () => false, next: () => {}}),
        numRows: () => 0,
      }),
      tryQuery: async () => ({
        iter: () => ({valid: () => false, next: () => {}}),
        numRows: () => 0,
        error: () => undefined,
      }),
    };
    const mockTrace = {
      engine: mockEngine,
      timeline: {panIntoView: () => {}},
      selection: {
        selection: {kind: 'empty'},
        selectSqlEvent: (_t: string, id: number) => {
          selectedSlices.push(id);
        },
      },
    } as unknown as Trace;
    const ctrl = new ComposeProfilerController(mockTrace);

    const doFrames: TraceDoFrameRow[] = [
      {
        sliceId: 901,
        upid: 1,
        ts: 10_000_000n,
        dur: 4_000_000n,
        name: 'Choreographer#doFrame 501',
        vsyncToken: 501,
        actualDurNs: 4_000_000n,
        expectedDurNs: 8_333_333n,
        jankType: 'None',
        jankTag: 'No Jank',
      },
      {
        sliceId: 902,
        upid: 1,
        ts: 40_000_000n,
        dur: 28_000_000n,
        name: 'Choreographer#doFrame 502',
        vsyncToken: 502,
        actualDurNs: 30_000_000n,
        expectedDurNs: 8_333_333n,
        jankType: 'App Deadline Missed',
        jankTag: 'Self Jank',
      },
    ];

    // Add 20 normal 2ms frames so p95 < outlier in Frame 2 (making Frame 2 both .over and .clamped)
    const fillerPasses: ComposePassRow[] = [];
    const fillerDoFrames: TraceDoFrameRow[] = [...doFrames];
    for (let i = 0; i < 20; i++) {
      const dfTs = BigInt(100 + i * 20) * 1_000_000n;
      fillerDoFrames.push({
        sliceId: 1000 + i,
        upid: 1,
        ts: dfTs,
        dur: 2_500_000n,
        name: `Choreographer#doFrame ${600 + i}`,
        vsyncToken: 600 + i,
        actualDurNs: 2_500_000n,
        expectedDurNs: 8_333_333n,
      });
      fillerPasses.push(
        makePass({
          sliceId: 1100 + i,
          passId: BigInt(1100 + i),
          passKind: 'COMPOSE_PASS_RECOMPOSE',
          ts: dfTs + 100_000n,
          dur: 2_000_000n,
          listenerOverheadNs: 0n,
          pausedDurationNs: 0n,
          realDurationNs: 2_000_000n,
        }),
      );
    }

    const frame1Recompose1 = makePass({
      sliceId: 1,
      passId: 1n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 10_100_000n,
      dur: 1_000_000n,
      listenerOverheadNs: 100_000n,
      pausedDurationNs: 100_000n,
      realDurationNs: 1_000_000n,
    });
    const frame1Recompose2 = makePass({
      sliceId: 2,
      passId: 2n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 11_200_000n,
      dur: 600_000n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 600_000n,
    });
    const frame1Measure = makePass({
      sliceId: 3,
      passId: 3n,
      passKind: 'COMPOSE_PASS_MEASURE',
      ts: 12_000_000n,
      dur: 1_500_000n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 1_500_000n,
    });
    const oofPrefetch = makePass({
      sliceId: 4,
      passId: 4n,
      passKind: 'COMPOSE_PASS_PAUSABLE_RECOMPOSE',
      name: 'compose:lazy:prefetch:measure',
      ts: 25_000_000n,
      dur: 1_200_000n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 1_200_000n,
    });
    const frame2Recompose = makePass({
      sliceId: 5,
      atraceSliceId: undefined,
      passId: 5n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 41_000_000n,
      dur: 25_000_000n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 25_000_000n,
    });

    const passes = [
      frame1Recompose1,
      frame1Recompose2,
      frame1Measure,
      oofPrefetch,
      frame2Recompose,
      ...fillerPasses,
    ];

    const c = ctrl as unknown as {
      passes: ComposePassRow[];
      doFrames: TraceDoFrameRow[];
      passesLoaded: boolean;
      selectedPass?: ComposePassRow;
      subview: ProfilerSubview;
      subtractOverhead: boolean;
      showOutOfFrame: boolean;
      loadedData?: unknown;
      rebuildTree: () => void;
    };
    c.passes = passes;
    c.doFrames = fillerDoFrames;
    c.passesLoaded = true;
    c.selectedPass = frame1Recompose1;
    c.subview = 'recompose_stack';
    c.subtractOverhead = true;
    c.loadedData = {
      pass: frame1Recompose1,
      slotSnapshot,
      postApplySlotSnapshot: slotSnapshot,
      recomposeSpans: [],
      applySpans: [],
      uiSpans: [],
      stateEvents: [],
    };
    c.rebuildTree();

    const findVnodes = (
      node: unknown,
      pred: (vn: {
        tag?: unknown;
        attrs?: Record<string, unknown>;
        children?: unknown;
      }) => boolean,
      out: Array<{
        tag?: unknown;
        attrs?: Record<string, unknown>;
        children?: unknown;
      }> = [],
    ): Array<{
      tag?: unknown;
      attrs?: Record<string, unknown>;
      children?: unknown;
    }> => {
      if (node === null || node === undefined || typeof node !== 'object') {
        return out;
      }
      if (Array.isArray(node)) {
        for (const item of node) findVnodes(item, pred, out);
        return out;
      }
      const vn = node as {
        tag?: unknown;
        attrs?: Record<string, unknown>;
        children?: unknown;
      };
      if (pred(vn)) out.push(vn);
      if (vn.children !== undefined) findVnodes(vn.children, pred, out);
      return out;
    };

    const hasClass = (
      vn: {attrs?: Record<string, unknown>},
      cls: string,
    ): boolean => {
      const cName = String(vn.attrs?.className ?? vn.attrs?.class ?? '');
      return cName.split(/\s+/).includes(cls);
    };

    const collectText = (node: unknown): string => {
      if (node === null || node === undefined || typeof node === 'boolean') {
        return '';
      }
      if (typeof node === 'string' || typeof node === 'number') {
        return String(node);
      }
      if (Array.isArray(node)) return node.map(collectText).join(' ');
      if (typeof node === 'object') {
        const vn = node as {text?: unknown; children?: unknown};
        return [
          vn.text !== undefined ? collectText(vn.text) : '',
          vn.children !== undefined ? collectText(vn.children) : '',
        ]
          .filter(Boolean)
          .join(' ');
      }
      return '';
    };

    const root1 = ctrl.render();
    assertValidMithrilTree(root1, 'ctrl:frame-grouped:1');

    const headerVnodes = findVnodes(root1, (vn) => hasClass(vn, 'cp-header'));
    const frameBarVnodes = findVnodes(root1, (vn) =>
      hasClass(vn, 'cp-frame-bar'),
    );
    expect(headerVnodes.length).toBe(1);
    expect(frameBarVnodes.length).toBe(1);

    // Picker shows total Compose active duration of Frame 1 (3.00 ms) rather than active pass (900 us)
    const pickerDur = findVnodes(root1, (vn) =>
      hasClass(vn, 'cp-picker__dur'),
    )[0]!;
    expect(collectText(pickerDur)).toContain('3.00 ms');
    expect(hasClass(pickerDur, 'cp-picker__dur--over')).toBe(false);

    // Bars contain solid normal/over+clamped bars plus striped .oof bar with phase breakdown tooltip
    const barsWrap = findVnodes(root1, (vn) =>
      hasClass(vn, 'cp-picker__bars'),
    )[0]!;
    const bars = findVnodes(barsWrap, (vn) => vn.tag === 'i');
    expect(bars.length).toBe(23);
    expect(bars.some((b) => hasClass(b, 'oof'))).toBe(true);
    expect(
      bars.some((b) => hasClass(b, 'over') && hasClass(b, 'clamped')),
    ).toBe(true);
    expect(String(bars[0]!.attrs?.title ?? '')).toContain('Recompose (×2):');
    expect(String(bars[0]!.attrs?.title ?? '')).toContain('Measure:');
    const budgetEl = findVnodes(barsWrap, (vn) =>
      hasClass(vn, 'cp-picker__budget'),
    )[0]!;
    expect(budgetEl).toBeDefined();
    const budgetBottomPx = parseInt(
      String(
        (budgetEl.attrs?.style as {bottom?: string} | undefined)?.bottom ?? '',
      ),
      10,
    );
    expect(budgetBottomPx).toBeGreaterThanOrEqual(2);
    expect(budgetBottomPx).toBeLessThanOrEqual(24);

    // Frame bar lists all 3 passes in Frame 1 with disambiguated duplicate family labels + durations
    const phaseChips = findVnodes(frameBarVnodes[0], (vn) =>
      hasClass(vn, 'cp-phase-chip'),
    );
    expect(phaseChips.length).toBe(3);
    expect(collectText(phaseChips[0])).toContain('Recompose #1');
    expect(collectText(phaseChips[0])).toContain('900.0 µs');
    expect(collectText(phaseChips[1])).toContain('Recompose #2');
    expect(collectText(phaseChips[2])).toContain('Measure');
    expect(collectText(phaseChips[2])).toContain('1.50 ms');
    expect(collectText(frameBarVnodes[0])).toContain('Frame 1/22');
    expect(collectText(frameBarVnodes[0])).toContain('#501');
    expect(collectText(frameBarVnodes[0])).toContain('doFrame 4.00 ms');

    // Out-of-frame toggle includes striped swatch and hides .oof bars when clicked
    const oofToggle = findVnodes(frameBarVnodes[0], (vn) =>
      hasClass(vn, 'cp-oof-toggle'),
    )[0]!;
    expect(
      findVnodes(oofToggle, (vn) => hasClass(vn, 'cp-oof-toggle__swatch'))
        .length,
    ).toBe(1);
    expect(collectText(oofToggle)).toContain('Out-of-frame (1)');

    const origRedraw = m.redraw;
    (m as unknown as {redraw: () => void}).redraw = () => {};
    try {
      (oofToggle.attrs?.onclick as () => void)();
      const rootHiddenOof = ctrl.render();
      assertValidMithrilTree(rootHiddenOof, 'ctrl:frame-grouped:oof-hidden');
      const hiddenBarsWrap = findVnodes(rootHiddenOof, (vn) =>
        hasClass(vn, 'cp-picker__bars'),
      )[0]!;
      const hiddenBars = findVnodes(hiddenBarsWrap, (vn) => vn.tag === 'i');
      expect(hiddenBars.length).toBe(22);
      expect(hiddenBars.some((b) => hasClass(b, 'oof'))).toBe(false);

      // Step to next frame via Next frame arrow button: selects Frame 2 Recompose (sliceId=5) & shows jank badge
      const nextBtn = findVnodes(
        rootHiddenOof,
        (vn) =>
          hasClass(vn, 'cp-picker__arrow') && vn.attrs?.title === 'Next frame',
      )[0]!;
      (nextBtn.attrs?.onclick as () => void)();
      await new Promise((r) => setTimeout(r, 10));

      expect(ctrl.getSelectedPass()?.sliceId).toBe(5);
      expect(selectedSlices).toContain(5);
      const rootFrame2 = ctrl.render();
      assertValidMithrilTree(rootFrame2, 'ctrl:frame-grouped:frame2');
      const frame2Dur = findVnodes(rootFrame2, (vn) =>
        hasClass(vn, 'cp-picker__dur'),
      )[0]!;
      expect(hasClass(frame2Dur, 'cp-picker__dur--over')).toBe(true);
      expect(collectText(rootFrame2)).toContain('App Deadline Missed');

      // When a trace has zero out-of-frame groups, the Out-of-frame toggle is hidden
      c.passes = [frame1Recompose1, frame2Recompose];
      c.doFrames = doFrames;
      c.showOutOfFrame = true;
      c.selectedPass = frame1Recompose1;
      const rootNoOof = ctrl.render();
      assertValidMithrilTree(rootNoOof, 'ctrl:frame-grouped:no-oof');
      expect(
        findVnodes(rootNoOof, (vn) => hasClass(vn, 'cp-oof-toggle')).length,
      ).toBe(0);
    } finally {
      (m as unknown as {redraw: typeof m.redraw}).redraw = origRedraw;
    }
  });

  test('loadTraceDoFrames mock engine handles resynced names, -1 tokens, dur<=0 filters, missing expected table, multi-layer jank, and distant wrapped tokens', async () => {
    const queries: string[] = [];
    const makeIterResult = <T extends Record<string, unknown>>(rows: T[]) => ({
      numRows: () => rows.length,
      iter: (spec: Record<string, unknown>) => {
        let idx = 0;
        const proxy: Record<string, unknown> = {
          valid: () => idx < rows.length,
          next: () => {
            idx++;
          },
        };
        for (const k of Object.keys(spec)) {
          Object.defineProperty(proxy, k, {
            get: () => rows[idx]?.[k] ?? null,
          });
        }
        return proxy;
      },
    });

    // Empty upids returns [] without querying
    let queriedOnEmpty = false;
    const emptyEngine = {
      query: async () => {
        queriedOnEmpty = true;
        return makeIterResult([]);
      },
    } as unknown as Engine;
    expect(await loadTraceDoFrames(emptyEngine, [])).toEqual([]);
    expect(queriedOnEmpty).toBe(false);

    const mockEngine = {
      query: async (sql: string) => {
        queries.push(sql);
        if (sql.includes('FROM slice s')) {
          return makeIterResult([
            // Should be excluded by JS guard even if engine didn't filter
            {
              slice_id: 1,
              upid: 1,
              utid: 1,
              ts: 100n,
              dur: 1_000n,
              name: 'Choreographer#doFrame - resynced 50',
            },
            // Invalid vsync (-1) -> kept as boundary, vsyncToken: undefined
            {
              slice_id: 2,
              upid: 1,
              utid: 1,
              ts: 10_000_000n,
              dur: 2_000_000n,
              name: 'Choreographer#doFrame -1',
            },
            // Valid token 301 -> matches multi-layer Self Jank + distant wrapped token rejected
            {
              slice_id: 3,
              upid: 1,
              utid: 1,
              ts: 30_000_000n,
              dur: 5_000_000n,
              name: 'Choreographer#doFrame 301',
            },
            // Valid token 302 -> only distant wrapped entry exists (>500ms away) -> stays unmatched
            {
              slice_id: 4,
              upid: 1,
              utid: 1,
              ts: 50_000_000n,
              dur: 4_000_000n,
              name: 'Choreographer#doFrame 302',
            },
          ]);
        }
        if (sql.includes('FROM actual_frame_timeline_slice')) {
          return makeIterResult([
            // Should never attach to slice_id 2 (-1 token)
            {
              upid: 1,
              surface_frame_token: -1n,
              ts: 10_000_000n,
              dur: 2_000_000n,
              jank_type: 'App Deadline Missed',
              jank_tag: 'Self Jank',
            },
            // Multi-layer token 301: closer No Jank vs slightly farther Self Jank -> Self Jank wins
            {
              upid: 1,
              surface_frame_token: 301n,
              ts: 30_000_100n,
              dur: 4_000_000n,
              jank_type: 'None',
              jank_tag: 'No Jank',
            },
            {
              upid: 1,
              surface_frame_token: 301n,
              ts: 30_005_000n,
              dur: 9_000_000n,
              jank_type: 'App Deadline Missed',
              jank_tag: 'Self Jank',
            },
            // Distant wrapped token 302 (> 500ms away)
            {
              upid: 1,
              surface_frame_token: 302n,
              ts: 900_000_000n,
              dur: 8_000_000n,
              jank_type: 'App Deadline Missed',
              jank_tag: 'Self Jank',
            },
          ]);
        }
        if (sql.includes('FROM expected_frame_timeline_slice')) {
          throw new Error('no such table: expected_frame_timeline_slice');
        }
        return makeIterResult([]);
      },
    } as unknown as Engine;

    const rows = await loadTraceDoFrames(mockEngine, [1]);
    // Verify SQL filters out resynced strings and dur <= 0 rows
    expect(queries[0]).toContain("GLOB 'Choreographer#doFrame [0-9]*'");
    expect(queries[0]).toContain("GLOB 'Choreographer#doFrame -[0-9]*'");
    expect(queries[1]).toContain('AND dur > 0');

    expect(rows.length).toBe(3);
    expect(rows[0]).toMatchObject({sliceId: 2, vsyncToken: undefined});
    expect(rows[0]!.jankType).toBeUndefined();
    expect(rows[1]).toMatchObject({
      sliceId: 3,
      vsyncToken: 301,
      actualDurNs: 9_000_000n,
      jankType: 'App Deadline Missed',
      jankTag: 'Self Jank',
    });
    expect(rows[1]!.expectedDurNs).toBeUndefined();
    expect(rows[2]).toMatchObject({sliceId: 4, vsyncToken: 302});
    expect(rows[2]!.actualDurNs).toBeUndefined();
    expect(rows[2]!.jankType).toBeUndefined();
  });

  test('ComposeProfilerController handles hidden OOF selection, all-OOF traces, suppressSelectionSliceId, centerSelectedBar, onwheel, fast-trace budget, subtractOverhead toggle, and concurrent ensurePassesLoaded', async () => {
    const selectedSlices: number[] = [];
    let currentSelection: {kind: string; eventId?: number} = {kind: 'empty'};
    let passQueryCount = 0;

    const frame1Pass = makePass({
      sliceId: 10,
      atraceSliceId: 110,
      passId: 10n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 10_100_000n,
      dur: 1_000_000n,
      listenerOverheadNs: 200_000n,
      pausedDurationNs: 200_000n,
      realDurationNs: 1_000_000n,
    });
    const oofPass = makePass({
      sliceId: 20,
      atraceSliceId: 120,
      passId: 20n,
      passKind: 'COMPOSE_PASS_PAUSABLE_RECOMPOSE',
      name: 'compose:lazy:prefetch:measure',
      ts: 20_000_000n,
      dur: 1_000_000n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 1_000_000n,
    });
    const frame2Pass = makePass({
      sliceId: 30,
      atraceSliceId: 130,
      passId: 30n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 30_100_000n,
      dur: 1_200_000n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 1_200_000n,
    });

    const doFrames: TraceDoFrameRow[] = [
      {
        sliceId: 901,
        upid: 1,
        utid: 1,
        ts: 10_000_000n,
        dur: 3_000_000n,
        name: 'Choreographer#doFrame 1',
        expectedDurNs: 8_333_333n,
      },
      {
        sliceId: 902,
        upid: 1,
        utid: 1,
        ts: 30_000_000n,
        dur: 3_000_000n,
        name: 'Choreographer#doFrame 2',
        expectedDurNs: 8_333_333n,
      },
    ];

    const emptyIterResult = {
      numRows: () => 0,
      iter: () => ({valid: () => false, next: () => {}}),
    };
    const mockEngine = {
      query: async (sql: string) => {
        if (sql.includes('FROM android_compose_passes')) {
          passQueryCount++;
          await new Promise((r) => setTimeout(r, 5));
          return {
            numRows: () => 1,
            iter: (spec: Record<string, unknown>) => {
              let done = false;
              const row: Record<string, unknown> = {
                slice_id: 10,
                track_id: 2,
                utid: 1,
                upid: 1,
                ts: 10_100_000n,
                dur: 1_000_000n,
                name: 'Compose:recompose',
                pass_id: 10n,
                pass_kind: 'COMPOSE_PASS_RECOMPOSE',
                host_id: 1,
                parent_host_id: null,
                parent_context_hash: null,
                recompose_pass_id: null,
                cancelled: 0,
                paused_duration_ns: 200_000n,
                real_duration_ns: 1_000_000n,
                real_start_ns: null,
                active_start_ns: null,
                recomposed_count: 1,
                skipped_count: 0,
                added_count: 0,
                invalidated_count: 1,
                apply_ops_count: 0,
                effects_dur_ns: 0n,
                executed_node_count: 0,
                cached_node_count: 0,
              };
              const p: Record<string, unknown> = {
                valid: () => !done,
                next: () => {
                  done = true;
                },
              };
              for (const k of Object.keys(spec)) {
                Object.defineProperty(p, k, {get: () => row[k] ?? null});
              }
              return p;
            },
          };
        }
        return emptyIterResult;
      },
      tryQuery: async () => emptyIterResult,
    } as unknown as Engine;

    const mockTrace = {
      engine: mockEngine,
      timeline: {panIntoView: () => {}},
      selection: {
        get selection() {
          return currentSelection;
        },
        selectSqlEvent: (_t: string, id: number) => {
          selectedSlices.push(id);
        },
      },
    } as unknown as Trace;

    const ctrl = new ComposeProfilerController(mockTrace);
    // Deduplicated concurrent ensurePassesLoaded() calls issue only 1 pass query
    const [pA, pB] = await Promise.all([
      ctrl.ensurePassesLoaded(),
      ctrl.ensurePassesLoaded(),
    ]);
    expect(pA.length).toBe(1);
    expect(pB).toBe(pA);
    expect(passQueryCount).toBe(1);

    const findVnodes = (
      node: unknown,
      pred: (vn: {
        tag?: unknown;
        attrs?: Record<string, unknown>;
        children?: unknown;
      }) => boolean,
      out: Array<{
        tag?: unknown;
        attrs?: Record<string, unknown>;
        children?: unknown;
      }> = [],
    ): Array<{
      tag?: unknown;
      attrs?: Record<string, unknown>;
      children?: unknown;
    }> => {
      if (node === null || node === undefined || typeof node !== 'object') {
        return out;
      }
      if (Array.isArray(node)) {
        for (const item of node) findVnodes(item, pred, out);
        return out;
      }
      const vn = node as {
        tag?: unknown;
        attrs?: Record<string, unknown>;
        children?: unknown;
      };
      if (pred(vn)) out.push(vn);
      if (vn.children !== undefined) findVnodes(vn.children, pred, out);
      return out;
    };
    const hasClass = (
      vn: {attrs?: Record<string, unknown>},
      cls: string,
    ): boolean => {
      const cName = String(vn.attrs?.className ?? vn.attrs?.class ?? '');
      return cName.split(/\s+/).includes(cls);
    };
    const collectText = (node: unknown): string => {
      if (node === null || node === undefined || typeof node === 'boolean') {
        return '';
      }
      if (typeof node === 'string' || typeof node === 'number') {
        return String(node);
      }
      if (Array.isArray(node)) return node.map(collectText).join(' ');
      if (typeof node === 'object') {
        const vn = node as {text?: unknown; children?: unknown};
        return [
          vn.text !== undefined ? collectText(vn.text) : '',
          vn.children !== undefined ? collectText(vn.children) : '',
        ]
          .filter(Boolean)
          .join(' ');
      }
      return '';
    };

    const c = ctrl as unknown as {
      passes: ComposePassRow[];
      doFrames: TraceDoFrameRow[];
      passesLoaded: boolean;
      selectedPass?: ComposePassRow;
      subview: ProfilerSubview;
      subtractOverhead: boolean;
      showOutOfFrame: boolean;
      suppressSelectionSliceId?: number;
      loadedData?: unknown;
      rebuildTree: () => void;
      toggleOverheadSubtraction: () => void;
    };
    c.passes = [frame1Pass, oofPass, frame2Pass];
    c.doFrames = doFrames;
    c.selectedPass = oofPass;
    c.showOutOfFrame = false; // active group is OOF while OOF is hidden
    c.subtractOverhead = true;
    c.loadedData = {
      pass: oofPass,
      slotSnapshot,
      postApplySlotSnapshot: slotSnapshot,
      recomposeSpans: [],
      applySpans: [],
      uiSpans: [],
      stateEvents: [],
    };
    c.rebuildTree();

    const hiddenOofTree = ctrl.render();
    assertValidMithrilTree(hiddenOofTree, 'ctrl:hidden-oof');
    // Fast trace (<0.5x of 8.33ms budget): budget line is hidden and no bar gets .long or .over
    expect(
      findVnodes(hiddenOofTree, (vn) => hasClass(vn, 'cp-picker__budget'))
        .length,
    ).toBe(0);
    const fastBars = findVnodes(
      findVnodes(hiddenOofTree, (vn) => hasClass(vn, 'cp-picker__bars'))[0],
      (vn) => vn.tag === 'i',
    );
    expect(
      fastBars.every((b) => !hasClass(b, 'long') && !hasClass(b, 'over')),
    ).toBe(true);
    // Count shows OOF / 2, and Prev/Next arrows point to Frame 1 (left) and Frame 2 (right)
    expect(
      collectText(
        findVnodes(hiddenOofTree, (vn) => hasClass(vn, 'cp-picker__count'))[0],
      ),
    ).toBe('OOF / 2');
    const prevArrow = findVnodes(
      hiddenOofTree,
      (vn) =>
        hasClass(vn, 'cp-picker__arrow') &&
        vn.attrs?.title === 'Previous frame',
    )[0]!;
    const nextArrow = findVnodes(
      hiddenOofTree,
      (vn) =>
        hasClass(vn, 'cp-picker__arrow') && vn.attrs?.title === 'Next frame',
    )[0]!;
    expect(prevArrow.attrs?.disabled).toBe(false);
    expect(nextArrow.attrs?.disabled).toBe(false);

    // centerSelectedBar does NOT lock dataset.lastSelGroupId when clientWidth === 0, then locks on clientWidth > 0
    const vpVnode = findVnodes(hiddenOofTree, (vn) =>
      hasClass(vn, 'cp-picker__bars-viewport'),
    )[0]!;
    const mockDom = {
      clientWidth: 0,
      scrollWidth: 400,
      scrollLeft: 0,
      dataset: {} as Record<string, string>,
      querySelector: () => ({offsetLeft: 180, offsetWidth: 7}),
    };
    (vpVnode.attrs?.oncreate as (v: {dom: unknown}) => void)({dom: mockDom});
    expect(mockDom.dataset.lastSelGroupId).toBeUndefined();
    mockDom.clientWidth = 100;
    (vpVnode.attrs?.onupdate as (v: {dom: unknown}) => void)({dom: mockDom});
    expect(mockDom.dataset.lastSelGroupId).toBeDefined();
    expect(mockDom.scrollLeft).toBeGreaterThan(0);

    // onwheel sets redraw = false unconditionally, scales deltaMode === 1 by 16, and leaves horizontal deltaX untouched
    let prevented = false;
    const lineWheel = {
      deltaMode: 1,
      deltaX: 0,
      deltaY: 2,
      currentTarget: mockDom,
      preventDefault: () => {
        prevented = true;
      },
      redraw: true,
    };
    const prevScroll = mockDom.scrollLeft;
    (vpVnode.attrs?.onwheel as (e: unknown) => void)(lineWheel);
    expect(lineWheel.redraw).toBe(false);
    expect(prevented).toBe(true);
    expect(mockDom.scrollLeft).toBe(prevScroll + 32);

    prevented = false;
    const horizWheel = {
      deltaMode: 0,
      deltaX: 25,
      deltaY: 5,
      currentTarget: mockDom,
      preventDefault: () => {
        prevented = true;
      },
      redraw: true,
    };
    (vpVnode.attrs?.onwheel as (e: unknown) => void)(horizWheel);
    expect(horizWheel.redraw).toBe(false);
    expect(prevented).toBe(false);

    // .cp-frame-bar__phases also prevents Mithril redraw and converts vertical wheel to horizontal scroll
    const phasesEl = findVnodes(hiddenOofTree, (vn) =>
      hasClass(vn, 'cp-frame-bar__phases'),
    )[0]!;
    expect(typeof phasesEl.attrs?.onwheel).toBe('function');
    expect(
      findVnodes(
        findVnodes(hiddenOofTree, (vn) => hasClass(vn, 'cp-frame-bar'))[0],
        (vn) => hasClass(vn, 'cp-header__spacer'),
      ).length,
    ).toBe(0);
    const phasesMockDom = {clientWidth: 200, scrollWidth: 600, scrollLeft: 10};
    let phasesPrevented = false;
    const phasesWheel = {
      deltaMode: 1,
      deltaX: 0,
      deltaY: 3,
      currentTarget: phasesMockDom,
      preventDefault: () => {
        phasesPrevented = true;
      },
      redraw: true,
    };
    (phasesEl.attrs?.onwheel as (e: unknown) => void)(phasesWheel);
    expect(phasesWheel.redraw).toBe(false);
    expect(phasesPrevented).toBe(true);
    expect(phasesMockDom.scrollLeft).toBe(58);

    const origRedraw = m.redraw;
    (m as unknown as {redraw: () => void}).redraw = () => {};
    try {
      // suppressSelectionSliceId is NOT armed when curSel already matches targetSliceId,
      // and stale suppressSelectionSliceId is cleared on unrelated slice click.
      currentSelection = {kind: 'track_event', eventId: 110};
      await ctrl.selectPass(frame1Pass, undefined, {navigateTimeline: true});
      expect(c.suppressSelectionSliceId).toBeUndefined();

      c.suppressSelectionSliceId = 9999; // stale echo
      await ctrl.syncFromSliceSelection(10); // genuine click on pass slice 10
      expect(c.suppressSelectionSliceId).toBeUndefined();

      // subtractOverhead toggle updates 2-row header durations from 800.0 µs -> 1.00 ms
      const activeTree = ctrl.render();
      expect(
        collectText(
          findVnodes(activeTree, (vn) => hasClass(vn, 'cp-picker__dur'))[0],
        ),
      ).toContain('800.0 µs');
      expect(
        collectText(
          findVnodes(activeTree, (vn) => hasClass(vn, 'cp-phase-chip__dur'))[0],
        ),
      ).toContain('800.0 µs');
      c.toggleOverheadSubtraction();
      const realTree = ctrl.render();
      expect(
        collectText(
          findVnodes(realTree, (vn) => hasClass(vn, 'cp-picker__dur'))[0],
        ),
      ).toContain('1.00 ms');
      expect(
        collectText(
          findVnodes(realTree, (vn) => hasClass(vn, 'cp-phase-chip__dur'))[0],
        ),
      ).toContain('1.00 ms');

      // Sub-budget [0.5x, 1x) frame renders budget line at budgetRatio=1.0 -> bottom=24px (strictly inside 28px box)
      const midPass = makePass({
        sliceId: 31,
        passId: 31n,
        passKind: 'COMPOSE_PASS_RECOMPOSE',
        ts: 10_200_000n,
        dur: 6_000_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 6_000_000n,
      });
      c.passes = [midPass];
      c.doFrames = [doFrames[0]!];
      c.selectedPass = midPass;
      const midTree = ctrl.render();
      const midBudget = findVnodes(midTree, (vn) =>
        hasClass(vn, 'cp-picker__budget'),
      )[0]!;
      expect(midBudget).toBeDefined();
      const midBottom = parseInt(
        String(
          (midBudget.attrs?.style as {bottom?: string} | undefined)?.bottom ??
            '',
        ),
        10,
      );
      expect(midBottom).toBeLessThanOrEqual(24);
      expect(midBottom).toBe(24);

      // All-OOF trace hides .cp-oof-toggle and keeps OOF bars visible even if showOutOfFrame === false
      c.passes = [oofPass];
      c.doFrames = [];
      c.showOutOfFrame = false;
      c.selectedPass = oofPass;
      c.loadedData = {
        pass: oofPass,
        slotSnapshot,
        postApplySlotSnapshot: slotSnapshot,
        recomposeSpans: [],
        applySpans: [],
        uiSpans: [],
        stateEvents: [],
      };
      c.rebuildTree();
      // Pass with no doFrames becomes a synthetic frame, whereas an unmatched pass alongside empty doFrames is an OOF trace
      c.doFrames = [
        {
          sliceId: 999,
          upid: 1,
          utid: 1,
          ts: 1_000_000n,
          dur: 1_000_000n,
          name: 'Choreographer#doFrame 99',
        },
      ];
      const allOofTree = ctrl.render();
      assertValidMithrilTree(allOofTree, 'ctrl:all-oof');
      expect(
        findVnodes(allOofTree, (vn) => hasClass(vn, 'cp-oof-toggle')).length,
      ).toBe(0);
      expect(
        findVnodes(
          findVnodes(allOofTree, (vn) => hasClass(vn, 'cp-picker__bars'))[0],
          (vn) => vn.tag === 'i',
        ).length,
      ).toBe(1);
    } finally {
      (m as unknown as {redraw: typeof m.redraw}).redraw = origRedraw;
    }
    void selectedSlices;
  });

  test('ComposeFlameChart and ComposeProfilerController render nested pass links, dashed bars, legend, tooltip, inspector actions, double-click drill-down, and return pill', async () => {
    const outerMeasure = makePass({
      sliceId: 100,
      atraceSliceId: 1100,
      passId: 100n,
      passKind: 'COMPOSE_PASS_MEASURE',
      name: 'Compose:measure',
      atraceName: 'Compose:measure',
      ts: 10_000_000n,
      dur: 5_000_000n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 5_000_000n,
    });
    const innerRecompose = makePass({
      sliceId: 101,
      atraceSliceId: 1101,
      passId: 101n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      name: 'Compose:recompose',
      atraceName: 'Compose:recompose',
      ts: 11_000_000n,
      dur: 1_500_000n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 1_500_000n,
      addedCount: 3,
      recomposedCount: 1,
      skippedCount: 0,
    });
    const innerApply = makePass({
      sliceId: 102,
      atraceSliceId: 1102,
      passId: 102n,
      recomposePassId: 101n,
      passKind: 'COMPOSE_PASS_APPLY',
      name: 'Compose:applyChanges',
      atraceName: 'Compose:applyChanges',
      ts: 12_700_000n,
      dur: 1_000_000n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 1_000_000n,
      applyOpsCount: 5,
    });

    const uiSpans: ComposeUiSpanRow[] = [
      {
        sliceId: 200,
        ts: 10_000_000n,
        dur: 5_000_000n,
        name: 'LayoutNodeSubcompositionsState$createMeasurePolicy$1',
        passId: 100n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_MEASURE_POLICY',
        status: 'UI_NODE_STATUS_EXECUTED',
        nodeId: 200,
        compositeKeyHash32: 20,
        overheadNs: 0n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
    ];

    const emptyIterResult = {
      numRows: () => 0,
      iter: () => ({valid: () => false, next: () => {}}),
    };
    const mockEngine = {
      query: async () => emptyIterResult,
      tryQuery: async () => emptyIterResult,
    } as unknown as Engine;
    const mockTrace = {
      engine: mockEngine,
      timeline: {panIntoView: () => {}},
      selection: {selection: {kind: 'empty'}, selectSqlEvent: () => {}},
    } as unknown as Trace;
    const ctrl = new ComposeProfilerController(mockTrace);

    const c = ctrl as unknown as {
      passes: ComposePassRow[];
      doFrames: TraceDoFrameRow[];
      passesLoaded: boolean;
      selectedPass?: ComposePassRow;
      selectedNodeId?: string;
      subview: ProfilerSubview;
      subtractOverhead: boolean;
      loadedData?: unknown;
      rebuildTree: () => void;
    };
    c.passes = [outerMeasure, innerRecompose, innerApply];
    c.doFrames = [];
    c.passesLoaded = true;
    c.selectedPass = outerMeasure;
    c.subview = 'ui_tree';
    c.subtractOverhead = true;
    c.loadedData = {
      pass: outerMeasure,
      slotSnapshot,
      postApplySlotSnapshot: slotSnapshot,
      recomposeSpans: [],
      applySpans: [],
      uiSpans,
      stateEvents: [],
    };
    c.rebuildTree();

    const findVnodes = (
      node: unknown,
      pred: (vn: {
        tag?: unknown;
        attrs?: Record<string, unknown>;
        children?: unknown;
      }) => boolean,
      out: Array<{
        tag?: unknown;
        attrs?: Record<string, unknown>;
        children?: unknown;
      }> = [],
    ): Array<{
      tag?: unknown;
      attrs?: Record<string, unknown>;
      children?: unknown;
    }> => {
      if (node === null || node === undefined || typeof node !== 'object') {
        return out;
      }
      if (Array.isArray(node)) {
        for (const item of node) findVnodes(item, pred, out);
        return out;
      }
      const vn = node as {
        tag?: unknown;
        attrs?: Record<string, unknown>;
        children?: unknown;
      };
      if (pred(vn)) out.push(vn);
      if (vn.children !== undefined) findVnodes(vn.children, pred, out);
      if (vn.attrs?.firstPanel !== undefined) {
        findVnodes(vn.attrs.firstPanel, pred, out);
      }
      if (vn.attrs?.secondPanel !== undefined) {
        findVnodes(vn.attrs.secondPanel, pred, out);
      }
      return out;
    };
    const hasClass = (
      vn: {attrs?: Record<string, unknown>},
      cls: string,
    ): boolean => {
      const cName = String(vn.attrs?.className ?? vn.attrs?.class ?? '');
      return cName.split(/\s+/).includes(cls);
    };
    const collectText = (node: unknown): string => {
      if (node === null || node === undefined || typeof node === 'boolean') {
        return '';
      }
      if (typeof node === 'string' || typeof node === 'number') {
        return String(node);
      }
      if (Array.isArray(node)) return node.map(collectText).join(' ');
      if (typeof node === 'object') {
        const vn = node as {
          text?: unknown;
          children?: unknown;
          attrs?: {firstPanel?: unknown; secondPanel?: unknown};
        };
        return [
          vn.text !== undefined ? collectText(vn.text) : '',
          vn.children !== undefined ? collectText(vn.children) : '',
          vn.attrs?.firstPanel !== undefined
            ? collectText(vn.attrs.firstPanel)
            : '',
          vn.attrs?.secondPanel !== undefined
            ? collectText(vn.attrs.secondPanel)
            : '',
        ]
          .filter(Boolean)
          .join(' ');
      }
      return '';
    };

    // Select nested Recompose node -> inspector shows nested pass card & action buttons
    c.selectedNodeId = 'nested-pass:1:101';
    const outerRendered = ctrl.render();
    assertValidMithrilTree(outerRendered, 'ctrl:nested-selected');
    const outerText = collectText(outerRendered);
    expect(outerText).toContain('Nested Recompose pass');
    expect(outerText).toContain('Open Recompose pass ↗');
    expect(outerText).toContain('Open Apply & effects ↗');
    expect(outerText).toContain(
      'LayoutNodeSubcompositionsState$createMeasurePolicy$1',
    );
    // Outer Measure pass must NOT have an enclosing return pill
    expect(
      findVnodes(outerRendered, (vn) => hasClass(vn, 'cp-enclosing-pill'))
        .length,
    ).toBe(0);

    // Verify ComposeFlameChart painting, legend, tooltip, and double-click navigation
    const chartAttrs = findVnodes(
      outerRendered,
      (vn) => vn.tag === ComposeFlameChart,
    )[0]!.attrs as unknown as ComposeFlameChartAttrs;
    let openedNestedPass: ComposePassRow | undefined;
    const chart = new ComposeFlameChart();
    const chartVnode = chart.view({
      attrs: {
        ...chartAttrs,
        onOpenNestedPass: (np: ComposePassRow) => {
          openedNestedPass = np;
        },
      },
    } as unknown as m.Vnode<ComposeFlameChartAttrs, ComposeFlameChart>);
    assertValidMithrilTree(chartVnode, 'chart:nested-pass');
    const legendText = collectText(
      findVnodes(chartVnode, (vn) => hasClass(vn, 'cp-legend'))[0],
    );
    expect(legendText).toContain('Nested Recompose ↗');
    expect(legendText).toContain('Nested Apply ↗');
    expect(legendText).not.toContain('Nested UI pass ↗');

    const drawnFills: string[] = [];
    const drawnTexts: string[] = [];
    const strokeRecords: Array<{stroke: string; dash: number[]}> = [];
    let currentDash: number[] = [];
    const mockCtx = {
      font: '',
      textBaseline: 'alphabetic',
      textAlign: 'start',
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke: () => {},
      fill: () => {},
      roundRect: () => {},
      createPattern: () => null,
      setLineDash: (segs: number[]) => {
        currentDash = [...segs];
      },
      measureText: (t: string) => ({width: t.length * 5.7}),
      fillText: (t: string) => {
        drawnTexts.push(t);
      },
      fillRect: () => {
        drawnFills.push(String(mockCtx.fillStyle));
      },
      strokeRect: () => {
        strokeRecords.push({
          stroke: String(mockCtx.strokeStyle),
          dash: [...currentDash],
        });
      },
    } as unknown as CanvasRenderingContext2D;

    const chartInternal = chart as unknown as {
      viewportWidth: number;
      viewportEl?: HTMLElement;
      drawFlameCanvas: (ctx: VirtualOverlayCanvasDrawContext) => void;
      handlePointerMove: (e: MouseEvent) => void;
      handleDoubleClick: (e: MouseEvent) => void;
      visibleSpan: HighPrecisionTimeSpan;
    };
    chartInternal.viewportWidth = 800;
    chartInternal.viewportEl = {
      getBoundingClientRect: () => ({left: 0, top: 0, width: 800, height: 240}),
      clientHeight: 240,
      focus: () => {},
    } as unknown as HTMLElement;
    const makeRect = (l: number, t: number, r: number, b: number) =>
      ({
        left: l,
        top: t,
        right: r,
        bottom: b,
        x: l,
        y: t,
        width: r - l,
        height: b - t,
      }) as unknown as VirtualOverlayCanvasDrawContext['viewportRect'];
    chartInternal.drawFlameCanvas({
      ctx: mockCtx,
      dom: {} as Element,
      virtualCanvasSize: {width: 800, height: 240},
      viewportRect: makeRect(0, 0, 800, 240),
      canvasRect: makeRect(0, 0, 800, 240),
      renderer: {} as VirtualOverlayCanvasDrawContext['renderer'],
    });
    expect(drawnFills).toContain(NESTED_RECOMPOSE_FILL);
    expect(drawnFills).toContain(NESTED_APPLY_FILL);
    expect(
      strokeRecords.some(
        (r) =>
          r.stroke === NESTED_RECOMPOSE_BORDER && r.dash.join(',') === '4,2',
      ),
    ).toBe(true);
    expect(
      strokeRecords.some(
        (r) => r.stroke === NESTED_APPLY_BORDER && r.dash.join(',') === '4,2',
      ),
    ).toBe(true);
    expect(currentDash).toEqual([]);
    expect(drawnTexts.some((t) => t.startsWith('Recompose ↗'))).toBe(true);
    expect(drawnTexts.some((t) => t.startsWith('Apply ↗'))).toBe(true);

    const origRedraw = m.redraw;
    const origRaf = globalThis.requestAnimationFrame;
    (m as unknown as {redraw: () => void}).redraw = () => {};
    (
      globalThis as unknown as {
        requestAnimationFrame: (cb: FrameRequestCallback) => number;
      }
    ).requestAnimationFrame = () => 1;
    try {
      // Hover & double-click over nested Recompose node (center x = ~35% of 800 = 280, row depth=1 -> y = 20 + 6 + 20 + 5 = 51)
      chartInternal.handlePointerMove({
        clientX: 280,
        clientY: 51,
      } as MouseEvent);
      const hoveredView = chart.view({
        attrs: {
          ...chartAttrs,
          onOpenNestedPass: (np: ComposePassRow) => {
            openedNestedPass = np;
          },
        },
      } as unknown as m.Vnode<ComposeFlameChartAttrs, ComposeFlameChart>);
      const tooltipText = collectText(
        findVnodes(hoveredView, (vn) => hasClass(vn, 'cp-tooltip'))[0],
      );
      expect(tooltipText).toContain('Nested Recompose pass ↗');
      expect(tooltipText).toContain('3 added · 1 recomposed');
      expect(tooltipText).toContain(
        'Click to inspect · Double-click to open pass',
      );

      const spanBeforeDblClick = chartInternal.visibleSpan;
      chartInternal.handleDoubleClick({
        clientX: 280,
        clientY: 51,
      } as MouseEvent);
      expect(openedNestedPass?.passId).toBe(101n);
      // Double-clicking a nested pass navigates directly instead of zooming the current chart
      expect(chartInternal.visibleSpan).toBe(spanBeforeDblClick);

      // Clicking Open Recompose pass ↗ button navigates controller to innerRecompose & shows "↖ Inside Measure" return pill
      const openBtn = findVnodes(outerRendered, (vn) =>
        hasClass(vn, 'cp-nested-pass-btn--primary'),
      )[0]!;
      (openBtn.attrs?.onclick as () => void)();
      await new Promise((r) => setTimeout(r, 15));
      expect(ctrl.getSelectedPass()?.passId).toBe(101n);

      const innerRendered = ctrl.render();
      assertValidMithrilTree(innerRendered, 'ctrl:inside-nested-recompose');
      const returnPill = findVnodes(innerRendered, (vn) =>
        hasClass(vn, 'cp-enclosing-pill'),
      )[0]!;
      expect(returnPill).toBeDefined();
      expect(collectText(returnPill)).toContain('↖ Inside Measure');

      // Clicking "↖ Inside Measure" returns seamlessly to outerMeasure
      (returnPill.attrs?.onclick as () => void)();
      await new Promise((r) => setTimeout(r, 15));
      expect(ctrl.getSelectedPass()?.passId).toBe(100n);
    } finally {
      (m as unknown as {redraw: typeof m.redraw}).redraw = origRedraw;
      (
        globalThis as unknown as {
          requestAnimationFrame: typeof requestAnimationFrame;
        }
      ).requestAnimationFrame = origRaf;
    }
  });

  test('review fixes: per-constituent linkedApplyPasses, multi-apply Open button, leaf apply op with nested pass, jump suppress, ui_requests inspector, write dimming, search by atraceName, <4px strokeColor fill, and font reset', async () => {
    const recompPass = makePass({
      sliceId: 500,
      atraceSliceId: 1500,
      passId: 500n,
      passKind: 'COMPOSE_PASS_PAUSABLE_RECOMPOSE',
      name: 'PausableComposition',
      atraceName: 'compose:lazy:prefetch:compose',
      ts: 10_000_000n,
      dur: 700_000n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 700_000n,
    });
    const recordChangesPass = makePass({
      sliceId: 501,
      atraceSliceId: 1501,
      passId: 501n,
      recomposePassId: 500n,
      passKind: 'COMPOSE_PASS_RECORD_CHANGES',
      name: 'Compose:recordChanges',
      atraceName: 'Compose:recordChanges',
      ts: 11_000_000n,
      dur: 500_000n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 500_000n,
    });
    // Intervening passes between recordChangesPass and pausedApplyPass must NOT be attached!
    const interveningLayout = makePass({
      sliceId: 502,
      atraceSliceId: 1502,
      passId: 502n,
      passKind: 'COMPOSE_PASS_LAYOUT',
      name: 'Compose:layout',
      atraceName: 'Compose:layout',
      ts: 12_000_000n,
      dur: 800_000n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 800_000n,
    });
    const interveningDraw = makePass({
      sliceId: 503,
      atraceSliceId: 1503,
      passId: 503n,
      passKind: 'COMPOSE_PASS_DRAW',
      name: 'AndroidOwner:draw',
      atraceName: 'AndroidOwner:draw',
      ts: 13_000_000n,
      dur: 700_000n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 700_000n,
    });
    const pausedApplyPass = makePass({
      sliceId: 504,
      atraceSliceId: 1504,
      passId: 504n,
      recomposePassId: 500n,
      passKind: 'COMPOSE_PASS_PAUSED_APPLY',
      name: 'PausedComposition:applyChanges',
      atraceName: 'PausedComposition:applyChanges',
      ts: 15_000_000n,
      dur: 1_500_000n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 1_500_000n,
    });
    // Nested Deactivate inside pausedApplyPass SHOULD be attached
    const nestedDeactivate = makePass({
      sliceId: 505,
      atraceSliceId: 1505,
      passId: 505n,
      passKind: 'COMPOSE_PASS_DEACTIVATE',
      name: 'Compose:unobserve',
      atraceName: 'Compose:unobserve',
      ts: 15_400_000n,
      dur: 400_000n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 400_000n,
    });

    const applySpans: ComposeApplySpanRow[] = [
      {
        sliceId: 600,
        ts: 15_000_000n,
        dur: 1_500_000n,
        name: 'Changes.execute',
        passId: 504n,
        recomposePassId: 500n,
        hostId: 1,
        kind: 'APPLY_OP_UNSPECIFIED',
        compositeKeyHash: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 1_500_000n,
      },
      {
        sliceId: 601,
        parentSliceId: 600,
        ts: 15_300_000n,
        dur: 700_000n,
        name: 'DeactivateGroup',
        passId: 504n,
        recomposePassId: 500n,
        hostId: 1,
        kind: 'APPLY_OP_DEACTIVATE_GROUP',
        compositeKeyHash: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 700_000n,
      },
      {
        sliceId: 602,
        parentSliceId: 600,
        ts: 16_100_000n,
        dur: 300_000n,
        name: 'RememberQueue',
        passId: 504n,
        recomposePassId: 500n,
        hostId: 1,
        kind: 'APPLY_OP_REMEMBER_QUEUE',
        compositeKeyHash: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 300_000n,
      },
    ];

    const emptyIterResult = {
      numRows: () => 0,
      iter: () => ({valid: () => false, next: () => {}}),
    };
    const mockEngine = {
      query: async () => emptyIterResult,
      tryQuery: async () => emptyIterResult,
    } as unknown as Engine;
    const mockTrace = {
      engine: mockEngine,
      timeline: {panIntoView: () => {}},
      selection: {selection: {kind: 'empty'}, selectSqlEvent: () => {}},
    } as unknown as Trace;
    const ctrl = new ComposeProfilerController(mockTrace);

    const findVnodes = (
      node: unknown,
      pred: (vn: {
        tag?: unknown;
        attrs?: Record<string, unknown>;
        children?: unknown;
      }) => boolean,
      out: Array<{
        tag?: unknown;
        attrs?: Record<string, unknown>;
        children?: unknown;
      }> = [],
    ): Array<{
      tag?: unknown;
      attrs?: Record<string, unknown>;
      children?: unknown;
    }> => {
      if (node === null || node === undefined || typeof node !== 'object') {
        return out;
      }
      if (Array.isArray(node)) {
        for (const item of node) findVnodes(item, pred, out);
        return out;
      }
      const vn = node as {
        tag?: unknown;
        attrs?: Record<string, unknown>;
        children?: unknown;
      };
      if (pred(vn)) out.push(vn);
      if (vn.children !== undefined) findVnodes(vn.children, pred, out);
      if (vn.attrs?.firstPanel !== undefined) {
        findVnodes(vn.attrs.firstPanel, pred, out);
      }
      if (vn.attrs?.secondPanel !== undefined) {
        findVnodes(vn.attrs.secondPanel, pred, out);
      }
      return out;
    };
    const hasClass = (
      vn: {attrs?: Record<string, unknown>},
      cls: string,
    ): boolean => {
      const cName = String(vn.attrs?.className ?? vn.attrs?.class ?? '');
      return cName.split(/\s+/).includes(cls);
    };
    const collectText = (node: unknown): string => {
      if (node === null || node === undefined || typeof node === 'boolean') {
        return '';
      }
      if (typeof node === 'string' || typeof node === 'number') {
        return String(node);
      }
      if (Array.isArray(node)) return node.map(collectText).join(' ');
      if (typeof node === 'object') {
        const vn = node as {
          text?: unknown;
          children?: unknown;
          attrs?: {firstPanel?: unknown; secondPanel?: unknown};
        };
        return [
          vn.text !== undefined ? collectText(vn.text) : '',
          vn.children !== undefined ? collectText(vn.children) : '',
          vn.attrs?.firstPanel !== undefined
            ? collectText(vn.attrs.firstPanel)
            : '',
          vn.attrs?.secondPanel !== undefined
            ? collectText(vn.attrs.secondPanel)
            : '',
        ]
          .filter(Boolean)
          .join(' ');
      }
      return '';
    };

    const c = ctrl as unknown as {
      passes: ComposePassRow[];
      doFrames: TraceDoFrameRow[];
      passesLoaded: boolean;
      selectedPass?: ComposePassRow;
      selectedNodeId?: string;
      selectedWriteKey?: string;
      subview: ProfilerSubview;
      subtractOverhead: boolean;
      fillComposablesApply: boolean;
      suppressSelectionSliceId?: number;
      cachedTree?: ReturnType<typeof buildApplyTree>;
      loadedData?: unknown;
      rebuildTree: () => void;
    };
    c.passes = [
      recompPass,
      recordChangesPass,
      interveningLayout,
      interveningDraw,
      pausedApplyPass,
      nestedDeactivate,
    ];
    c.doFrames = [];
    c.passesLoaded = true;
    c.selectedPass = recompPass;
    c.subview = 'apply_effects';
    c.subtractOverhead = false;
    c.fillComposablesApply = false;
    c.loadedData = {
      pass: recompPass,
      linkedApplyPass: recordChangesPass,
      linkedApplyPasses: [recordChangesPass, pausedApplyPass],
      enclosingPass: undefined,
      slotSnapshot,
      postApplySlotSnapshot: slotSnapshot,
      recomposeSpans: [],
      applySpans,
      uiSpans: [],
      stateEvents: [],
    };
    // Synthesize combined linkedApplyPass as selectPass would
    (c.loadedData as {linkedApplyPass: ComposePassRow}).linkedApplyPass = {
      ...recordChangesPass,
      ts: 11_000_000n,
      dur: 5_500_000n,
      realDurationNs: 5_500_000n,
    };
    c.rebuildTree();

    const applyTree = c.cachedTree!;
    // Intervening Layout/Draw must NOT appear; only nested Deactivate inside pausedApplyPass attaches
    expect(applyTree.nodeById.get('nested-pass:1:502')).toBeUndefined();
    expect(applyTree.nodeById.get('nested-pass:1:503')).toBeUndefined();
    const deactivateNode = applyTree.nodeById.get('nested-pass:1:505')!;
    expect(deactivateNode).toBeDefined();
    expect(deactivateNode.parent?.id).toBe('apply:601');

    // Selecting leaf apply op 'apply:601' whose only child is nested-pass:1:505 keeps parent Changes.execute scope!
    c.selectedNodeId = 'apply:601';
    const leafApplyRendered = ctrl.render();
    assertValidMithrilTree(leafApplyRendered, 'ctrl:leaf-apply-with-nested');
    const leafText = collectText(leafApplyRendered);
    expect(leafText).toContain('Changelist operations');
    expect(leafText).toContain('(2 in Changes.execute)');
    expect(leafText).not.toContain('(0 in DeactivateGroup)');
    expect(leafText).not.toContain('summed op dur:');

    // Multiple linkedApplies -> "Open Apply & effects ↗" opens recompPass with subview='apply_effects',
    // and "jump to slice ↗" arms suppressSelectionSliceId
    const outerForMulti = makePass({
      sliceId: 499,
      atraceSliceId: 1499,
      passId: 499n,
      passKind: 'COMPOSE_PASS_MEASURE',
      ts: 9_000_000n,
      dur: 10_000_000n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 10_000_000n,
    });
    c.passes = [
      outerForMulti,
      recompPass,
      recordChangesPass,
      interveningLayout,
      pausedApplyPass,
      nestedDeactivate,
    ];
    c.selectedPass = outerForMulti;
    c.subview = 'ui_requests';
    c.selectedWriteKey = undefined;
    const writeEvent: ComposeStateEventRow = {
      sliceId: 700,
      trackId: 1,
      ts: 9_100_000n,
      kind: 'STATE_WRITE',
      name: 'State write foo',
      hostId: 1,
      stateId: 42,
      stateDisplayName: 'fooState',
      passId: 499n,
      listenerOverheadNs: 0n,
      outgoingFlowSliceIds: [],
    };
    const readOwned: ComposeStateEventRow = {
      sliceId: 701,
      trackId: 1,
      ts: 9_500_000n,
      kind: 'STATE_READ_UI_LAYOUT',
      name: 'State read foo',
      hostId: 1,
      stateId: 42,
      stateDisplayName: 'fooState',
      passId: 499n,
      nodeId: 801,
      listenerOverheadNs: 0n,
      outgoingFlowSliceIds: [],
    };
    c.loadedData = {
      pass: outerForMulti,
      enclosingPass: undefined,
      slotSnapshot,
      postApplySlotSnapshot: slotSnapshot,
      recomposeSpans: [],
      applySpans: [],
      uiSpans: [
        {
          sliceId: 801,
          ts: 9_500_000n,
          dur: 1_300_000n,
          name: 'OwnedLayoutNode',
          passId: 499n,
          ownerId: 1,
          passKind: 'COMPOSE_PASS_MEASURE',
          role: 'UI_ROLE_LAYOUT_NODE',
          status: 'UI_NODE_STATUS_INVALIDATED',
          nodeId: 801,
          compositeKeyHash32: 0,
          overheadNs: 0n,
          causes: [],
          invalidatingStateIds: [42],
          incomingFlowSliceIds: [],
        },
        {
          sliceId: 802,
          ts: 10_900_000n,
          dur: 6_100_000n,
          name: 'UnownedLayoutNode',
          passId: 499n,
          ownerId: 1,
          passKind: 'COMPOSE_PASS_MEASURE',
          role: 'UI_ROLE_LAYOUT_NODE',
          status: 'UI_NODE_STATUS_EXECUTED',
          nodeId: 802,
          compositeKeyHash32: 0,
          overheadNs: 0n,
          causes: [],
          invalidatingStateIds: [],
          incomingFlowSliceIds: [],
        },
      ],
      stateEvents: [writeEvent, readOwned],
    };
    c.rebuildTree();

    const uiReqTree = c.cachedTree!;
    const ownedNested = uiReqTree.nodeById.get('nested-pass:1:500')!; // inside OwnedLayoutNode
    const unownedNested = uiReqTree.nodeById.get('nested-pass:1:504')!; // inside UnownedLayoutNode [15M,16.5M)
    expect(ownedNested.parent?.id).toBe('ui:801');
    expect(unownedNested.parent?.id).toBe('ui:802');

    // On ui_requests, selecting nested pass shows Nested Recompose inspector + writes list!
    c.selectedNodeId = ownedNested.id;
    const uiReqRendered = ctrl.render();
    assertValidMithrilTree(uiReqRendered, 'ctrl:ui-requests-nested');
    const uiReqText = collectText(uiReqRendered);
    expect(uiReqText).toContain('Nested Recompose pass');
    expect(uiReqText).toContain('Remeasure requests');
    expect(uiReqText).toContain('fooState');

    const origRedraw = m.redraw;
    (m as unknown as {redraw: () => void}).redraw = () => {};
    try {
      // jump to slice ↗ arms suppressSelectionSliceId
      const jumpLink = findVnodes(
        uiReqRendered,
        (vn) =>
          hasClass(vn, 'cp-navlink') && collectText(vn) === 'jump to slice ↗',
      )[0]!;
      (jumpLink.attrs?.onclick as () => void)();
      expect(c.suppressSelectionSliceId).toBe(1500);

      // Open Apply & effects ↗ with >1 linkedApplies opens recompPass with subview='apply_effects'
      const openApplyBtn = findVnodes(
        uiReqRendered,
        (vn) =>
          hasClass(vn, 'cp-nested-pass-btn') &&
          collectText(vn) === 'Open Apply & effects ↗',
      )[0]!;
      (openApplyBtn.attrs?.onclick as () => void)();
      await new Promise((r) => setTimeout(r, 15));
      expect(ctrl.getSelectedPass()?.passId).toBe(500n);
      expect(c.subview).toBe('apply_effects');
    } finally {
      (m as unknown as {redraw: typeof m.redraw}).redraw = origRedraw;
    }

    // Flamechart canvas checks on uiReqTree:
    // 1) write dimming keeps ownedNested highlighted (NESTED_RECOMPOSE_FILL) and dims unownedNested (#eceff1)
    // 2) searchQuery matching nestedPass.atraceName ('prefetch:compose') keeps ownedNested un-dimmed
    // 3) <4px wide unownedNested (when not dimmed) uses strokeColor NESTED_APPLY_BORDER as fill
    // 4) ctx.font resets from '600 ...' back to regular labelFont after nested pass text
    const chart = new ComposeFlameChart();
    const chartInternal = chart as unknown as {
      viewportWidth: number;
      drawFlameCanvas: (ctx: VirtualOverlayCanvasDrawContext) => void;
    };
    chartInternal.viewportWidth = 800;

    const runDraw = (opts: {
      selectedWriteKey?: string;
      searchQuery: string;
    }) => {
      const fills: Array<{fill: string; w: number}> = [];
      const textFonts: Array<{text: string; font: string}> = [];
      let currentFont = '';
      const mockCtx = {
        get font() {
          return currentFont;
        },
        set font(v: string) {
          currentFont = v;
        },
        textBaseline: 'alphabetic',
        textAlign: 'start',
        fillStyle: '#000',
        strokeStyle: '#000',
        lineWidth: 1,
        save: () => {},
        restore: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        stroke: () => {},
        fill: () => {},
        roundRect: () => {},
        createPattern: () => null,
        setLineDash: () => {},
        measureText: (t: string) => ({width: t.length * 5.7}),
        fillText: (t: string) => {
          textFonts.push({text: t, font: currentFont});
        },
        fillRect: (_x: number, _y: number, w: number) => {
          fills.push({fill: String(mockCtx.fillStyle), w});
        },
        strokeRect: () => {},
      } as unknown as CanvasRenderingContext2D;

      chart.view({
        attrs: {
          tree: uiReqTree,
          passKind: outerForMulti.passKind,
          subview: 'ui_requests',
          compactRows: false,
          subtractOverhead: false,
          selectedWriteKey: opts.selectedWriteKey,
          searchQuery: opts.searchQuery,
          onSelectNode: () => {},
          onSearchChange: () => {},
        },
      } as unknown as m.Vnode<ComposeFlameChartAttrs, ComposeFlameChart>);

      const makeRect = (l: number, t: number, r: number, b: number) =>
        ({
          left: l,
          top: t,
          right: r,
          bottom: b,
          x: l,
          y: t,
          width: r - l,
          height: b - t,
        }) as unknown as VirtualOverlayCanvasDrawContext['viewportRect'];
      chartInternal.drawFlameCanvas({
        ctx: mockCtx,
        dom: {} as Element,
        virtualCanvasSize: {width: 800, height: 240},
        viewportRect: makeRect(0, 0, 800, 240),
        canvasRect: makeRect(0, 0, 800, 240),
        renderer: {} as VirtualOverlayCanvasDrawContext['renderer'],
      });
      return {fills, textFonts};
    };

    const writeDraw = runDraw({
      selectedWriteKey: uiReqTree.writes[0]!.writeKey,
      searchQuery: '',
    });
    expect(writeDraw.fills.some((f) => f.fill === NESTED_RECOMPOSE_FILL)).toBe(
      true,
    );
    expect(writeDraw.fills.some((f) => f.fill === '#eceff1')).toBe(true);
    expect(writeDraw.fills.some((f) => f.fill === NESTED_APPLY_FILL)).toBe(
      false,
    );

    // Search by nestedPass.atraceName ('prefetch:compose') dims non-matching nodes and keeps ownedNested bright
    const searchDraw = runDraw({searchQuery: 'prefetch:compose'});
    expect(searchDraw.fills.some((f) => f.fill === NESTED_RECOMPOSE_FILL)).toBe(
      true,
    );
    expect(searchDraw.fills.some((f) => f.fill === NESTED_APPLY_FILL)).toBe(
      false,
    );
    // Font resets from bold (600) on nested pass back to regular labelFont for the following sibling
    const noFilterDraw = runDraw({searchQuery: ''});
    expect(
      noFilterDraw.textFonts.some(
        (tf) => tf.text.startsWith('Recompose ↗') && tf.font.startsWith('600 '),
      ),
    ).toBe(true);
    // Any sibling or later row regular node uses non-bold font
    expect(
      noFilterDraw.textFonts.some(
        (tf) => !tf.text.includes('↗') && !tf.font.startsWith('600 '),
      ),
    ).toBe(true);

    // <4px narrow nested pass uses strokeColor (NESTED_APPLY_BORDER) so it remains visible
    const tinyNestedPass = makePass({
      sliceId: 590,
      passId: 590n,
      passKind: 'COMPOSE_PASS_APPLY',
      name: 'TinyApply',
      ts: 14_600_000n,
      dur: 5_000n, // ~0.5px at 800px over 7.5ms bounds, clamped to minSlicePx=1.5 < 4
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 5_000n,
    });
    const tinyTree = buildUiTree({
      pass: outerForMulti,
      uiSpans: [
        {
          sliceId: 802,
          ts: 14_500_000n,
          dur: 2_500_000n,
          name: 'WideParent',
          passId: 499n,
          ownerId: 1,
          passKind: 'COMPOSE_PASS_MEASURE',
          role: 'UI_ROLE_LAYOUT_NODE',
          status: 'UI_NODE_STATUS_EXECUTED',
          nodeId: 802,
          compositeKeyHash32: 0,
          overheadNs: 0n,
          causes: [],
          invalidatingStateIds: [],
          incomingFlowSliceIds: [],
        },
      ],
      slotSnapshot,
      stateEvents: [],
      fillComposables: false,
      subtractOverhead: false,
      nestedPasses: [tinyNestedPass],
    });
    const tinyDraw = (() => {
      const fills: Array<{fill: string; w: number}> = [];
      const mockCtx = {
        font: '',
        textBaseline: 'alphabetic',
        textAlign: 'start',
        fillStyle: '#000',
        strokeStyle: '#000',
        lineWidth: 1,
        save: () => {},
        restore: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        stroke: () => {},
        fill: () => {},
        roundRect: () => {},
        createPattern: () => null,
        setLineDash: () => {},
        measureText: (t: string) => ({width: t.length * 5.7}),
        fillText: () => {},
        fillRect: (_x: number, _y: number, w: number) => {
          fills.push({fill: String(mockCtx.fillStyle), w});
        },
        strokeRect: () => {},
      } as unknown as CanvasRenderingContext2D;
      const tinyChart = new ComposeFlameChart();
      (tinyChart as unknown as {viewportWidth: number}).viewportWidth = 800;
      tinyChart.view({
        attrs: {
          tree: tinyTree,
          passKind: outerForMulti.passKind,
          subview: 'ui_tree',
          compactRows: false,
          subtractOverhead: false,
          searchQuery: '',
          onSelectNode: () => {},
          onSearchChange: () => {},
        },
      } as unknown as m.Vnode<ComposeFlameChartAttrs, ComposeFlameChart>);
      const makeRect = (l: number, t: number, r: number, b: number) =>
        ({
          left: l,
          top: t,
          right: r,
          bottom: b,
          x: l,
          y: t,
          width: r - l,
          height: b - t,
        }) as unknown as VirtualOverlayCanvasDrawContext['viewportRect'];
      (
        tinyChart as unknown as {
          drawFlameCanvas: (ctx: VirtualOverlayCanvasDrawContext) => void;
        }
      ).drawFlameCanvas({
        ctx: mockCtx,
        dom: {} as Element,
        virtualCanvasSize: {width: 800, height: 240},
        viewportRect: makeRect(0, 0, 800, 240),
        canvasRect: makeRect(0, 0, 800, 240),
        renderer: {} as VirtualOverlayCanvasDrawContext['renderer'],
      });
      return fills;
    })();
    expect(
      tinyDraw.some((f) => f.fill === NESTED_APPLY_BORDER && f.w < 4),
    ).toBe(true);
  });

  test('loads shared android.compose stdlib modules without duplicate DDL', async () => {
    const executedSql: string[] = [];
    const tryQueries: string[] = [];
    const mockEngine = {
      query: async (sql: string) => {
        executedSql.push(sql);
        if (sql.includes('AS has_compose')) {
          return {
            firstRow: () => ({has_compose: 1}),
          };
        }
        return {
          iter: () => ({valid: () => false, next: () => {}}),
          numRows: () => 0,
        };
      },
      tryQuery: async (sql: string) => {
        tryQueries.push(sql);
        return {numRows: () => 0};
      },
    } as unknown as Engine;

    expect(await detectComposeProfilerData(mockEngine)).toBe(true);
    expect(executedSql[0]).toContain(
      "substr(t.name, 1, 20) = 'Compose:StateReads ['",
    );

    const ok = await materializeComposeProfilerTables(mockEngine);
    expect(ok).toBe(true);
    const includePassesQueries = executedSql.filter((s) =>
      s.includes('INCLUDE PERFETTO MODULE android.compose.passes;'),
    );
    expect(includePassesQueries.length).toBe(1);
    const includeSql = includePassesQueries[0]!;
    for (const lazyModule of [
      'android.compose.clock',
      'android.compose.slot_tree',
      'android.compose.recompose',
      'android.compose.apply',
      'android.compose.ui',
      'android.compose.state',
    ]) {
      expect(includeSql).not.toContain(`INCLUDE PERFETTO MODULE ${lazyModule}`);
    }
    expect(
      executedSql.some((s) =>
        s.includes('CREATE OR REPLACE PERFETTO TABLE _compose_'),
      ),
    ).toBe(false);
    expect(tryQueries.length).toBe(0);

    await loadAllComposePasses(mockEngine);
    expect(
      executedSql.filter((s) =>
        s.includes('INCLUDE PERFETTO MODULE android.compose.passes;'),
      ).length,
    ).toBe(1);
    const passSql = executedSql.find((s) =>
      s.includes('FROM android_compose_passes'),
    );
    expect(passSql).toBeDefined();
    expect(passSql).not.toContain('listener_overhead_ns');

    await queryCallstackForSlice(mockEngine, 42);
    expect(
      executedSql.filter((s) =>
        s.includes('INCLUDE PERFETTO MODULE android.compose.state;'),
      ).length,
    ).toBe(1);
    const csSql1 = executedSql[executedSql.length - 1] ?? '';
    expect(csSql1).toContain('android_compose_callstack_for_slice(42)');

    await queryCallstackForSlice(mockEngine, 43);
    expect(
      executedSql.filter((s) =>
        s.includes('INCLUDE PERFETTO MODULE android.compose.state;'),
      ).length,
    ).toBe(1);
    const csSql2 = executedSql[executedSql.length - 1] ?? '';
    expect(csSql2).toContain('android_compose_callstack_for_slice(43)');
  });
});
