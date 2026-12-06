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

import {
  type ComposeApplySpanRow,
  type ComposeClockStateSpan,
  type ComposePassRow,
  type ComposeRecomposeSpanRow,
  type ComposeStateEventRow,
  type ComposeUiSpanRow,
  type SlotTreeEvent,
  type TraceDoFrameRow,
  alignClockSpansToTree,
  applyOpColor,
  buildApplyTree,
  buildRecomposeTree,
  buildUiTree,
  categorizeApplyOp,
  cleanUiSliceLabel,
  computePickerScaleMaxNs,
  filterClockSpansForShard,
  findEnclosingPass,
  findNestedPassesForPass,
  formatApplyOpShortLabel,
  formatFlameBarLabel,
  frameDisplayDur,
  groupPassesIntoFrames,
  nestedPassDisplayLabel,
  normalizeApplyOpKind,
  pickPassForFrame,
  reconstructSlotTreeAt,
  resolveComposableAncestry,
  resolveFrameBudgetNs,
  sumNonOverlappingPassDurations,
  summarizeApplyOps,
} from './model';
import {fitFlameLabel} from './flamechart';

function makePass(overrides: Partial<ComposePassRow> = {}): ComposePassRow {
  return {
    sliceId: 1,
    trackId: 10,
    upid: 1,
    ts: 1_000_000n,
    dur: 1_000_000n,
    name: 'Compose:recompose',
    passId: 9007199254740995n, // > 2^53 to verify 64-bit precision
    passKind: 'COMPOSE_PASS_RECOMPOSE',
    hostId: 101,
    cancelled: false,
    listenerOverheadNs: 50_000n,
    ...overrides,
  };
}

describe('ComposeProfiler model', () => {
  test('reconstructSlotTreeAt handles resets, reuse key updates, subtree removals, and host disposal', () => {
    const events: SlotTreeEvent[] = [
      {
        sliceId: 1,
        ts: 100n,
        hostId: 1,
        compositeKeyHash: 10n,
        parentCompositeKeyHash: 0n,
        compositeKeyHash32: 10,
        groupKey: 100,
        scopeId: 0,
        displayName: '',
        isFullSnapshotReset: true,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      {
        sliceId: 2,
        ts: 101n,
        hostId: 1,
        compositeKeyHash: 20n,
        parentCompositeKeyHash: 10n,
        compositeKeyHash32: 20,
        groupKey: 2000,
        scopeId: 1,
        displayName: 'com.example.Root (Root.kt:10)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      {
        sliceId: 3,
        ts: 102n,
        hostId: 1,
        compositeKeyHash: 30n,
        parentCompositeKeyHash: 20n,
        compositeKeyHash32: 30,
        groupKey: 207,
        scopeId: 0,
        displayName: '',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      {
        sliceId: 4,
        ts: 103n,
        hostId: 1,
        compositeKeyHash: 40n,
        parentCompositeKeyHash: 30n,
        compositeKeyHash32: 40,
        groupKey: 2001,
        scopeId: 2,
        nodeId: 5001,
        displayName: 'com.example.Item (Item.kt:5)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      // Reuse key update: 30n replaced by 31n (old subtree 40n is purged, new 41n emitted under 31n)
      {
        sliceId: 5,
        ts: 200n,
        hostId: 1,
        compositeKeyHash: 31n,
        parentCompositeKeyHash: 20n,
        compositeKeyHash32: 31,
        groupKey: 207,
        scopeId: 0,
        displayName: '',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
        replacedCompositeKeyHash: 30n,
      },
      {
        sliceId: 55,
        ts: 201n,
        hostId: 1,
        compositeKeyHash: 41n,
        parentCompositeKeyHash: 31n,
        compositeKeyHash32: 41,
        groupKey: 2001,
        scopeId: 2,
        nodeId: 5002,
        displayName: 'com.example.ReusedItem (Item.kt:5)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      // Later removal at ts=300n
      {
        sliceId: 6,
        ts: 300n,
        hostId: 1,
        compositeKeyHash: 31n,
        parentCompositeKeyHash: 20n,
        compositeKeyHash32: 31,
        groupKey: 207,
        scopeId: 0,
        displayName: '',
        isFullSnapshotReset: false,
        removedSubtree: true,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
    ];

    const snap250 = reconstructSlotTreeAt(events, 250n);
    expect(snap250.hosts.get(1)?.has('30')).toBe(false);
    expect(snap250.hosts.get(1)?.has('40')).toBe(false);
    expect(snap250.byNodeId.get(5001)).toBeUndefined();
    expect(snap250.hosts.get(1)?.has('31')).toBe(true);
    expect(snap250.hosts.get(1)?.get('41')?.parentCompositeKeyHash).toBe(31n);
    expect(snap250.byNodeId.get(5002)?.displayName).toBe(
      'com.example.ReusedItem (Item.kt:5)',
    );

    const snap350 = reconstructSlotTreeAt(events, 350n);
    expect(snap350.hosts.get(1)?.has('31')).toBe(false);
    expect(snap350.hosts.get(1)?.has('41')).toBe(false);
    expect(snap350.byNodeId.get(5002)).toBeUndefined();
  });

  test('buildRecomposeTree synthesizes skipped siblings, stitches spine, subtracts overhead, and attributes Apply ops', () => {
    const pass = makePass({
      ts: 1000n,
      dur: 1000n,
      passId: 100n,
      hostId: 1,
      listenerOverheadNs: 100n,
    });

    const slotEvents: SlotTreeEvent[] = [
      {
        sliceId: 1,
        ts: 100n,
        hostId: 1,
        compositeKeyHash: 9007199254740999n,
        parentCompositeKeyHash: 0n,
        compositeKeyHash32: 111,
        groupKey: 3001,
        scopeId: 1,
        displayName: 'com.example.Root (Root.kt:1)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      {
        sliceId: 2,
        ts: 101n,
        hostId: 1,
        compositeKeyHash: 9007199254741001n,
        parentCompositeKeyHash: 9007199254740999n,
        compositeKeyHash32: 222,
        groupKey: 3002,
        scopeId: 2,
        displayName: 'com.example.ChildA (ChildA.kt:12)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      {
        sliceId: 3,
        ts: 102n,
        hostId: 1,
        compositeKeyHash: 9007199254741002n,
        parentCompositeKeyHash: 9007199254740999n,
        compositeKeyHash32: 333,
        groupKey: 3003,
        scopeId: 3,
        displayName: 'com.example.UnvisitedSibling (Sibling.kt:20)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
    ];
    const slotSnapshot = reconstructSlotTreeAt(slotEvents, 2000n);

    // Notice Root is omitted from spans to verify spine stitching from SlotTree,
    // while ChildA is INVALIDATED and UnvisitedSibling is synthesized as SKIPPED.
    const spans: ComposeRecomposeSpanRow[] = [
      {
        sliceId: 50,
        ts: 1100n,
        dur: 600n,
        name: 'com.example.ChildA (ChildA.kt:12)',
        passId: 100n,
        hostId: 1,
        compositeKeyHash: 9007199254741001n,
        parentCompositeKeyHash: 9007199254740999n,
        groupKey: 3002,
        isGroupless: false,
        status: 'GROUP_STATUS_INVALIDATED',
        overheadNs: 50n,
        dirty1: 2,
        dirty2: 0,
        invalidatingStateIds: [77],
        incomingFlowSliceIds: [],
      },
    ];

    const linkedApplySpans: ComposeApplySpanRow[] = [
      {
        sliceId: 80,
        ts: 2100n,
        dur: 250n,
        name: 'UpdateNode',
        passId: 101n,
        recomposePassId: 100n,
        hostId: 1,
        kind: 'APPLY_OP_UPDATE_NODE',
        compositeKeyHash: 9007199254741001n,
      },
    ];

    const stateEvents: ComposeStateEventRow[] = [
      {
        sliceId: 40,
        trackId: 5,
        ts: 900n,
        name: 'State write',
        kind: 'STATE_WRITE',
        hostId: 1,
        stateId: 77,
        stateDisplayName: 'MutableState(value=1)@77',
        listenerOverheadNs: 0n,
        outgoingFlowSliceIds: [50],
      },
    ];

    const tree = buildRecomposeTree({
      pass,
      spans,
      slotSnapshot,
      linkedApplySpans,
      stateEvents,
      subtractOverhead: true,
    });

    // Root stitched as spine ancestor, with ChildA + synthetic UnvisitedSibling under it
    expect(tree.roots.length).toBe(1);
    const root = tree.roots[0]!;
    expect(root.label).toBe('com.example.Root');
    expect(root.isSynthetic).toBe(true);
    expect(root.children.length).toBe(2);

    const childA = root.children[0]!;
    expect(childA.label).toBe('com.example.ChildA');
    expect(childA.adjustedDurNs).toBe(550n); // 600 - 50 overhead
    expect(childA.adjustedSelfDurNs).toBe(550n);
    expect(childA.selfApplyDurNs).toBe(250n);
    expect(root.subtreeApplyDurNs).toBe(250n);

    const skippedSibling = root.children[1]!;
    expect(skippedSibling.label).toBe('com.example.UnvisitedSibling');
    expect(skippedSibling.groupStatus).toBe('GROUP_STATUS_SKIPPED');
    expect(skippedSibling.durNs).toBe(0n);
    expect(skippedSibling.badge).toBe('SKIPPED');
    expect(skippedSibling.xWidthNorm).toBeGreaterThan(0);

    // Write attribution owns ChildA, does not own SkippedSibling (though Root is spine)
    expect(tree.writes.length).toBe(1);
    expect(tree.writes[0]!.ownedNodeIds.has(childA.id)).toBe(true);
    expect(tree.writes[0]!.ownedNodeIds.has(skippedSibling.id)).toBe(false);
  });

  test('invalidating writes attribution stops at SKIPPED boundary and isolates re-entered subtrees', () => {
    const pass = makePass({ts: 0n, dur: 1000n, passId: 1n, hostId: 1});
    const slotSnapshot = reconstructSlotTreeAt([], 1000n);
    const spans: ComposeRecomposeSpanRow[] = [
      {
        sliceId: 1,
        ts: 0n,
        dur: 1000n,
        name: 'Root',
        passId: 1n,
        hostId: 1,
        compositeKeyHash: 1n,
        parentCompositeKeyHash: 0n,
        groupKey: 1,
        isGroupless: false,
        status: 'GROUP_STATUS_INVALIDATED',
        overheadNs: 0n,
        dirty1: 0,
        dirty2: 0,
        invalidatingStateIds: [10],
        incomingFlowSliceIds: [],
      },
      {
        sliceId: 2,
        parentSliceId: 1,
        ts: 100n,
        dur: 800n,
        name: 'MiddleSkip',
        passId: 1n,
        hostId: 1,
        compositeKeyHash: 2n,
        parentCompositeKeyHash: 1n,
        groupKey: 2,
        isGroupless: false,
        status: 'GROUP_STATUS_SKIPPED',
        overheadNs: 0n,
        dirty1: 0,
        dirty2: 0,
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
      {
        sliceId: 3,
        parentSliceId: 2,
        ts: 200n,
        dur: 600n,
        name: 'ReenteredChild',
        passId: 1n,
        hostId: 1,
        compositeKeyHash: 3n,
        parentCompositeKeyHash: 2n,
        groupKey: 3,
        isGroupless: false,
        status: 'GROUP_STATUS_INVALIDATED',
        overheadNs: 0n,
        dirty1: 0,
        dirty2: 0,
        invalidatingStateIds: [20],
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

    const rootNode = tree.nodeById.get('recompose:1')!;
    const skipNode = tree.nodeById.get('recompose:2')!;
    const reenteredNode = tree.nodeById.get('recompose:3')!;

    expect(rootNode.ownerWriteKeys.has('10')).toBe(true);
    expect(skipNode.isTerminationBoundary).toBe(true);
    expect(skipNode.ownerWriteKeys.size).toBe(0);
    expect(reenteredNode.ownerWriteKeys.has('20')).toBe(true);
    expect(reenteredNode.ownerWriteKeys.has('10')).toBe(false);
  });

  test('buildApplyTree Fill in composables crosses subcomposition, skips internal keys, and merges adjacent spans', () => {
    const pass = makePass({
      passId: 200n,
      passKind: 'COMPOSE_PASS_APPLY',
      ts: 5000n,
      dur: 500n,
      listenerOverheadNs: 0n,
    });

    const slotEvents: SlotTreeEvent[] = [
      // Parent host=1: OuterComposable -> internal 206 SubcomposeLayout ref
      {
        sliceId: 1,
        ts: 100n,
        hostId: 1,
        compositeKeyHash: 1000n,
        parentCompositeKeyHash: 0n,
        compositeKeyHash32: 1000,
        groupKey: 5001,
        scopeId: 1,
        displayName: 'com.example.OuterHost (Outer.kt:10)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      {
        sliceId: 2,
        ts: 101n,
        hostId: 1,
        compositeKeyHash: 1001n,
        parentCompositeKeyHash: 1000n,
        compositeKeyHash32: 1001,
        groupKey: 206, // internal runtime key -> must be skipped in ancestry
        scopeId: 0,
        displayName: '',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      // Subcomposition host=2 linked via parentHostId=1, parentContextHash=1001n
      {
        sliceId: 3,
        ts: 102n,
        hostId: 2,
        parentHostId: 1,
        parentContextHash: 1001n,
        compositeKeyHash: 2000n,
        parentCompositeKeyHash: 0n,
        compositeKeyHash32: 2000,
        groupKey: 100, // internal root key -> skipped
        scopeId: 0,
        displayName: '',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      {
        sliceId: 4,
        ts: 103n,
        hostId: 2,
        parentHostId: 1,
        parentContextHash: 1001n,
        compositeKeyHash: 2001n,
        parentCompositeKeyHash: 2000n,
        compositeKeyHash32: 2001,
        groupKey: 5002,
        scopeId: 2,
        displayName: 'com.example.LazyItem (LazyItem.kt:42)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
    ];
    const slotSnapshot = reconstructSlotTreeAt(slotEvents, 6000n);

    // Check ancestry directly skips 100 & 206 and crosses subcomposition
    const ancestry = resolveComposableAncestry(slotSnapshot, 2, 2001n);
    expect(ancestry.map((a) => a.displayName)).toEqual([
      'com.example.OuterHost (Outer.kt:10)',
      'com.example.LazyItem (LazyItem.kt:42)',
    ]);

    const applySpans: ComposeApplySpanRow[] = [
      {
        sliceId: 10,
        ts: 5000n,
        dur: 120n,
        name: 'InsertNode',
        passId: 200n,
        hostId: 2,
        kind: 'APPLY_OP_INSERT_NODE',
        compositeKeyHash: 2001n,
      },
      {
        sliceId: 11,
        ts: 5120n,
        dur: 180n,
        name: 'LaunchedEffect.onRemembered',
        passId: 200n,
        hostId: 2,
        kind: 'APPLY_OP_ON_REMEMBERED',
        compositeKeyHash: 2001n,
        launchedEffectSliceId: 999,
      },
    ];

    const tree = buildApplyTree({
      pass,
      applySpans,
      slotSnapshot,
      fillComposables: true,
      subtractOverhead: false,
    });

    // Adjacent spans sharing OuterHost -> LazyItem are merged into one OuterHost -> LazyItem chain
    expect(tree.roots.length).toBe(1);
    const outer = tree.roots[0]!;
    expect(outer.label).toBe('com.example.OuterHost');
    expect(outer.durNs).toBe(300n);
    expect(outer.children.length).toBe(1);
    const lazyItem = outer.children[0]!;
    expect(lazyItem.label).toBe('com.example.LazyItem');
    expect(lazyItem.children.length).toBe(2);
    expect(lazyItem.children[1]!.launchedEffectSliceId).toBe(999);
    expect(tree.applyCategories.length).toBe(2);
  });

  test('buildUiTree disambiguates sibling Boxes via nodeId and wraps cached stack in one amber ring', () => {
    const pass = makePass({
      passId: 300n,
      passKind: 'COMPOSE_PASS_MEASURE',
      name: 'measure',
      ts: 10000n,
      dur: 1000n,
      listenerOverheadNs: 0n,
    });

    // Two sibling Boxes inside Parent() sharing the SAME 32-bit compositeKeyHash32=777,
    // distinguished by nodeId=801 vs nodeId=802!
    const slotEvents: SlotTreeEvent[] = [
      {
        sliceId: 1,
        ts: 100n,
        hostId: 1,
        compositeKeyHash: 10n,
        parentCompositeKeyHash: 0n,
        compositeKeyHash32: 10,
        groupKey: 6001,
        scopeId: 1,
        displayName: 'com.example.Parent',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      {
        sliceId: 2,
        ts: 101n,
        hostId: 1,
        compositeKeyHash: 11n,
        parentCompositeKeyHash: 10n,
        compositeKeyHash32: 777,
        groupKey: 6002,
        scopeId: 0,
        displayName: 'com.example.FirstCard',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      {
        sliceId: 3,
        ts: 102n,
        hostId: 1,
        compositeKeyHash: 12n,
        parentCompositeKeyHash: 11n,
        compositeKeyHash32: 777,
        groupKey: 125,
        scopeId: 0,
        nodeId: 801,
        displayName: '',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      {
        sliceId: 4,
        ts: 103n,
        hostId: 1,
        compositeKeyHash: 13n,
        parentCompositeKeyHash: 10n,
        compositeKeyHash32: 777,
        groupKey: 6003,
        scopeId: 0,
        displayName: 'com.example.SecondCard',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      {
        sliceId: 5,
        ts: 104n,
        hostId: 1,
        compositeKeyHash: 14n,
        parentCompositeKeyHash: 13n,
        compositeKeyHash32: 777,
        groupKey: 125,
        scopeId: 0,
        nodeId: 802,
        displayName: '',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
    ];
    const slotSnapshot = reconstructSlotTreeAt(slotEvents, 11000n);

    const uiSpans: ComposeUiSpanRow[] = [
      {
        sliceId: 10,
        ts: 10000n,
        dur: 1000n,
        name: 'androidx.compose.ui.node.LayoutNode:measure',
        passId: 300n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_INVALIDATED',
        nodeId: 800,
        compositeKeyHash32: 10,
        overheadNs: 0n,
        causes: ['UI_CAUSE_STATE_DIRECT'],
        invalidatingStateIds: [55],
        incomingFlowSliceIds: [],
      },
      {
        sliceId: 11,
        parentSliceId: 10,
        ts: 10050n,
        dur: 400n,
        name: 'androidx.compose.ui.node.LayoutNode (Box.kt:70)',
        passId: 300n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_CACHED',
        nodeId: 801,
        parentNodeId: 800,
        compositeKeyHash32: 777,
        overheadNs: 0n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
      // Re-entered dirty descendant sits directly under CACHED node 801 (no modifier row!)
      {
        sliceId: 12,
        parentSliceId: 11,
        ts: 10100n,
        dur: 250n,
        name: 'androidx.compose.ui.node.LayoutNode',
        passId: 300n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_INVALIDATED',
        nodeId: 802,
        parentNodeId: 801,
        compositeKeyHash32: 777,
        overheadNs: 0n,
        causes: ['UI_CAUSE_STATE_DIRECT'],
        invalidatingStateIds: [56],
        incomingFlowSliceIds: [],
      },
    ];

    const tree = buildUiTree({
      pass,
      uiSpans,
      slotSnapshot,
      stateEvents: [],
      fillComposables: true,
      subtractOverhead: false,
    });

    // Check clean UI slice label stripped :measure and (Box.kt:70)
    const rootLn = tree.nodeById.get('ui:10')!;
    expect(rootLn.label).toBe('androidx.compose.ui.node.LayoutNode');
    expect(rootLn.badge).toBe('REMEASURE');

    const cachedLn = tree.nodeById.get('ui:11')!;
    expect(cachedLn.label).toBe('androidx.compose.ui.node.LayoutNode');
    expect(cachedLn.badge).toBe('CACHED');

    // Composable frame above nodeId=801 must be FirstCard (not SecondCard!)
    expect(cachedLn.parent?.label).toBe('com.example.FirstCard');
    // Unified amber cached ring wraps FirstCard + cached LayoutNode (2 rows)
    expect(tree.cachedRings.length).toBe(1);
    expect(tree.cachedRings[0]!.rowCount).toBe(2);
    expect(tree.cachedRings[0]!.topDepth).toBe(cachedLn.parent!.depth);

    // Re-entered nodeId=802 sits directly under cached LayoutNode (no modifier row in between),
    // and its composable frame is SecondCard!
    const reenteredLn = tree.nodeById.get('ui:12')!;
    expect(reenteredLn.parent?.label).toBe('com.example.SecondCard');
    expect(reenteredLn.parent?.parent).toBe(cachedLn);
  });

  test('fitFlameLabel drops leading package segments instead of clipping mid-word', () => {
    expect(
      fitFlameLabel(
        'com.android.compose.animation.ShadeLayout (Shade.kt:187)',
        500,
        5.5,
      ),
    ).toBe('com.android.compose.animation.ShadeLayout (Shade.kt:187)');
    expect(
      fitFlameLabel(
        'com.android.compose.animation.ShadeLayout (Shade.kt:187)',
        150,
        5.5,
      ),
    ).toBe('ShadeLayout (Shade.kt:187)');
    expect(
      fitFlameLabel(
        'com.android.compose.animation.ShadeLayout (Shade.kt:187)',
        70,
        5.5,
      ),
    ).toBe('ShadeLayout');
    expect(fitFlameLabel('ShadeLayout', 8, 5.5)).toBe('');
  });

  test('H8: reuseKey=207 key swap purges stale old subtree without zombie descendants', () => {
    const events: SlotTreeEvent[] = [
      {
        sliceId: 1,
        ts: 10n,
        hostId: 1,
        compositeKeyHash: 100n,
        parentCompositeKeyHash: 0n,
        compositeKeyHash32: 100,
        groupKey: 207,
        scopeId: 0,
        displayName: '',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      {
        sliceId: 2,
        ts: 11n,
        hostId: 1,
        compositeKeyHash: 101n,
        parentCompositeKeyHash: 100n,
        compositeKeyHash32: 101,
        groupKey: 5000,
        scopeId: 1,
        nodeId: 901,
        displayName: 'com.example.OldBranch (Branch.kt:1)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      {
        sliceId: 3,
        ts: 12n,
        hostId: 1,
        compositeKeyHash: 102n,
        parentCompositeKeyHash: 101n,
        compositeKeyHash32: 102,
        groupKey: 5001,
        scopeId: 2,
        nodeId: 902,
        displayName: 'com.example.OldGrandchild (Branch.kt:2)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      // Key swap 100n -> 200n without explicit removedSubtree on 101n/102n
      {
        sliceId: 4,
        ts: 50n,
        hostId: 1,
        compositeKeyHash: 200n,
        parentCompositeKeyHash: 0n,
        compositeKeyHash32: 200,
        groupKey: 207,
        scopeId: 0,
        displayName: '',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
        replacedCompositeKeyHash: 100n,
      },
      {
        sliceId: 5,
        ts: 51n,
        hostId: 1,
        compositeKeyHash: 201n,
        parentCompositeKeyHash: 200n,
        compositeKeyHash32: 201,
        groupKey: 5000,
        scopeId: 3,
        nodeId: 901,
        displayName: 'com.example.NewBranch (Branch.kt:1)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
    ];

    const snap = reconstructSlotTreeAt(events, 100n);
    expect(snap.hosts.get(1)?.has('100')).toBe(false);
    expect(snap.hosts.get(1)?.has('101')).toBe(false);
    expect(snap.hosts.get(1)?.has('102')).toBe(false);
    expect(snap.byNodeId.get(902)).toBeUndefined();
    expect(snap.hosts.get(1)?.has('200')).toBe(true);
    expect(snap.hosts.get(1)?.get('201')?.parentCompositeKeyHash).toBe(200n);
    expect(snap.byNodeId.get(901)?.displayName).toBe(
      'com.example.NewBranch (Branch.kt:1)',
    );
  });

  test('H10: DerivedState pairs leaf write + indirect read in both Recompose and UI passes without orphan indirect write', () => {
    const slotSnapshot = reconstructSlotTreeAt([], 1000n);

    // 1. Recompose pass: STATE_READ_COMPOSITION carries indirectStateId=2002; invalidatingStateIds=[1001, 2002]
    const recomposePass = makePass({
      passId: 10n,
      ts: 100n,
      dur: 500n,
      listenerOverheadNs: 0n,
    });
    const recomposeSpans: ComposeRecomposeSpanRow[] = [
      {
        sliceId: 10,
        ts: 100n,
        dur: 500n,
        name: 'com.example.DerivedConsumer',
        passId: 10n,
        hostId: 1,
        compositeKeyHash: 10n,
        parentCompositeKeyHash: 0n,
        groupKey: 2000,
        isGroupless: false,
        status: 'GROUP_STATUS_INVALIDATED',
        overheadNs: 0n,
        dirty1: 1,
        dirty2: 0,
        invalidatingStateIds: [1001, 2002],
        incomingFlowSliceIds: [],
      },
    ];
    const recomposeStateEvents: ComposeStateEventRow[] = [
      {
        sliceId: 1,
        trackId: 2,
        ts: 50n,
        name: 'write count',
        kind: 'STATE_WRITE',
        hostId: 1,
        stateId: 1001,
        stateDisplayName: 'MutableIntState(count)@1001',
        listenerOverheadNs: 0n,
        outgoingFlowSliceIds: [10],
      },
      {
        sliceId: 2,
        trackId: 2,
        ts: 120n,
        name: 'read derived',
        kind: 'STATE_READ_COMPOSITION',
        passId: 10n,
        hostId: 1,
        stateId: 1001,
        indirectStateId: 2002,
        stateDisplayName: 'derivedStateOf(isPositive)@2002',
        compositeKeyHash: 10n,
        listenerOverheadNs: 0n,
        outgoingFlowSliceIds: [],
      },
    ];
    const recompTree = buildRecomposeTree({
      pass: recomposePass,
      spans: recomposeSpans,
      slotSnapshot,
      linkedApplySpans: [],
      stateEvents: recomposeStateEvents,
      subtractOverhead: false,
    });
    expect(recompTree.writes.length).toBe(1);
    expect(recompTree.writes[0]!.stateId).toBe(1001);
    expect(recompTree.writes[0]!.indirectStateId).toBe(2002);
    expect(recompTree.writes[0]!.indirectStateName).toBe(
      'derivedStateOf(isPositive)@2002',
    );
    expect(recompTree.writes[0]!.readEvents.map((r) => r.sliceId)).toEqual([2]);

    // 2. UI pass: SnapshotStateObserver logs DerivedState as stateId=3002 on STATE_READ_UI_MEASURE
    // while invalidatingStateIds contains [3001, 3002]
    const uiPass = makePass({
      passId: 11n,
      passKind: 'COMPOSE_PASS_MEASURE',
      ts: 1000n,
      dur: 500n,
      listenerOverheadNs: 0n,
    });
    const uiSpans: ComposeUiSpanRow[] = [
      {
        sliceId: 20,
        ts: 1000n,
        dur: 500n,
        name: 'LayoutNode',
        passId: 11n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_INVALIDATED',
        nodeId: 50,
        compositeKeyHash32: 0,
        overheadNs: 0n,
        causes: ['UI_CAUSE_STATE_INDIRECT'],
        invalidatingStateIds: [3001, 3002],
        incomingFlowSliceIds: [],
      },
    ];
    const uiStateEvents: ComposeStateEventRow[] = [
      {
        sliceId: 3,
        trackId: 2,
        ts: 900n,
        name: 'write alpha',
        kind: 'STATE_WRITE',
        hostId: 1,
        stateId: 3001,
        stateDisplayName: 'MutableFloatState(alpha)@3001',
        listenerOverheadNs: 0n,
        outgoingFlowSliceIds: [20],
      },
      {
        sliceId: 4,
        trackId: 2,
        ts: 950n,
        name: 'read derivedOpacity',
        kind: 'STATE_READ_UI_MEASURE',
        hostId: 1,
        stateId: 3002,
        stateDisplayName: 'DerivedSnapshotState(opacity)@3002',
        nodeId: 50,
        modifierOrPolicyName: 'GraphicsLayerModifier',
        listenerOverheadNs: 0n,
        outgoingFlowSliceIds: [],
      },
    ];
    const uiTree = buildUiTree({
      pass: uiPass,
      uiSpans,
      slotSnapshot,
      stateEvents: uiStateEvents,
      fillComposables: false,
      subtractOverhead: false,
    });
    expect(uiTree.writes.length).toBe(1);
    expect(uiTree.writes[0]!.stateId).toBe(3001);
    expect(uiTree.writes[0]!.indirectStateId).toBe(3002);
    expect(uiTree.writes[0]!.indirectStateName).toBe(
      'DerivedSnapshotState(opacity)@3002',
    );
    expect(uiTree.writes[0]!.readEvents.map((r) => r.sliceId)).toEqual([4]);
  });

  test('H12: disjoint dirtyLayers draw and bottom-up re-measured child stay un-crushed when outside parentNodeId window', () => {
    const pass = makePass({
      passId: 400n,
      passKind: 'COMPOSE_PASS_DRAW',
      ts: 1000n,
      dur: 1000n,
      listenerOverheadNs: 0n,
    });
    const slotSnapshot = reconstructSlotTreeAt([], 2000n);
    const uiSpans: ComposeUiSpanRow[] = [
      // Earlier LayoutNode 10 [1000..1300]
      {
        sliceId: 1,
        ts: 1000n,
        dur: 300n,
        name: 'LayoutNode',
        passId: 400n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_DRAW',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_EXECUTED',
        nodeId: 10,
        compositeKeyHash32: 0,
        overheadNs: 0n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
      // Re-executed LayoutNode 10 later in same pass [1500..1900]
      {
        sliceId: 2,
        ts: 1500n,
        dur: 400n,
        name: 'LayoutNode',
        passId: 400n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_DRAW',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_EXECUTED',
        nodeId: 10,
        compositeKeyHash32: 0,
        overheadNs: 0n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
      // Child 20 inside the SECOND measurement of LayoutNode 10 [1550..1750]
      {
        sliceId: 3,
        ts: 1550n,
        dur: 200n,
        name: 'LayoutNode',
        passId: 400n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_DRAW',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_INVALIDATED',
        nodeId: 20,
        parentNodeId: 10,
        compositeKeyHash32: 0,
        overheadNs: 0n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
      // Disjoint Step-2 dirtyLayers draw on node 30 (parentNodeId=10, but ts=1800..2000 OUTSIDE 10's 1500..1900)
      {
        sliceId: 4,
        ts: 1920n,
        dur: 80n,
        name: 'LayoutNode',
        passId: 400n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_DRAW',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_INVALIDATED',
        nodeId: 30,
        parentNodeId: 10,
        compositeKeyHash32: 0,
        overheadNs: 0n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
    ];

    const tree = buildUiTree({
      pass,
      uiSpans,
      slotSnapshot,
      stateEvents: [],
      fillComposables: false,
      subtractOverhead: false,
    });

    const firstParent = tree.nodeById.get('ui:1')!;
    const secondParent = tree.nodeById.get('ui:2')!;
    const insideChild = tree.nodeById.get('ui:3')!;
    const disjointChild = tree.nodeById.get('ui:4')!;

    expect(firstParent.adjustedSelfDurNs).toBe(300n);
    expect(insideChild.parent).toBe(secondParent);
    expect(secondParent.adjustedSelfDurNs).toBe(200n); // 400 - 200
    expect(disjointChild.parent).toBeUndefined();
    expect(tree.roots).toContain(disjointChild);
    expect(disjointChild.xStartNorm).toBeCloseTo(0.92, 4);
    expect(disjointChild.xWidthNorm).toBeCloseTo(0.08, 4);
  });

  test('M1.1 & M1.2: nested APPLY_OP_MODIFIER_SIDE_EFFECT inside APPLY_OP_ON_END_CHANGES avoids double-counting and gets @Composable frames', () => {
    const pass = makePass({
      passId: 500n,
      passKind: 'COMPOSE_PASS_APPLY',
      ts: 1000n,
      dur: 500n,
      listenerOverheadNs: 0n,
    });
    const slotEvents: SlotTreeEvent[] = [
      {
        sliceId: 1,
        ts: 100n,
        hostId: 1,
        compositeKeyHash: 7000n,
        parentCompositeKeyHash: 0n,
        compositeKeyHash32: 7000,
        groupKey: 9001,
        scopeId: 1,
        displayName: 'com.example.SideEffectScreen (Screen.kt:20)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
    ];
    const slotSnapshot = reconstructSlotTreeAt(slotEvents, 2000n);
    const applySpans: ComposeApplySpanRow[] = [
      {
        sliceId: 10,
        ts: 1000n,
        dur: 400n,
        name: 'Applier.onEndChanges',
        passId: 500n,
        hostId: 1,
        kind: 'APPLY_OP_ON_END_CHANGES',
        compositeKeyHash: 0n,
      },
      {
        sliceId: 11,
        parentSliceId: 10,
        ts: 1050n,
        dur: 300n,
        name: 'Modifier.Node.sideEffect',
        passId: 500n,
        hostId: 1,
        kind: 'APPLY_OP_MODIFIER_SIDE_EFFECT',
        compositeKeyHash: 7000n,
      },
    ];

    const tree = buildApplyTree({
      pass,
      applySpans,
      slotSnapshot,
      fillComposables: true,
      subtractOverhead: false,
    });

    // Summarize must use exclusive duration: (400 - 300) + 300 = 400 (NOT 700)
    expect(tree.applyCategories.length).toBe(1);
    expect(tree.applyCategories[0]!.totalDurNs).toBe(400n);

    // Flame tree must recurse into Applier.onEndChanges and wrap child with @Composable
    expect(tree.roots.length).toBe(1);
    const onEnd = tree.roots[0]!;
    expect(onEnd.label).toBe('Applier.onEndChanges');
    expect(onEnd.children.length).toBe(1);
    expect(onEnd.children[0]!.isComposableFrame).toBe(true);
    expect(onEnd.children[0]!.label).toBe('com.example.SideEffectScreen');
    expect(onEnd.children[0]!.children[0]!.label).toBe(
      'Modifier.Node.sideEffect',
    );
  });

  test('M4: synthetic @Composable wrappers shrink in lockstep with subtractOverhead=true without inflating totalOverheadNs', () => {
    const pass = makePass({
      passId: 600n,
      passKind: 'COMPOSE_PASS_MEASURE',
      ts: 1000n,
      dur: 1000n,
      listenerOverheadNs: 200n,
    });
    const slotEvents: SlotTreeEvent[] = [
      {
        sliceId: 1,
        ts: 100n,
        hostId: 1,
        compositeKeyHash: 8001n,
        parentCompositeKeyHash: 0n,
        compositeKeyHash32: 8001,
        groupKey: 9101,
        scopeId: 1,
        nodeId: 950,
        displayName: 'com.example.Card (Card.kt:12)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
    ];
    const slotSnapshot = reconstructSlotTreeAt(slotEvents, 2000n);
    const uiSpans: ComposeUiSpanRow[] = [
      {
        sliceId: 10,
        ts: 1000n,
        dur: 800n,
        name: 'LayoutNode',
        passId: 600n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_EXECUTED',
        nodeId: 950,
        compositeKeyHash32: 8001,
        overheadNs: 120n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
    ];

    const tree = buildUiTree({
      pass,
      uiSpans,
      slotSnapshot,
      stateEvents: [],
      fillComposables: true,
      subtractOverhead: true,
    });

    expect(tree.totalOverheadNs).toBe(200n); // M4.1: not 200 + 120
    expect(tree.adjustedTotalDurNs).toBe(800n);
    const wrapper = tree.roots[0]!;
    const layoutNode = wrapper.children[0]!;
    expect(wrapper.isComposableFrame).toBe(true);
    expect(wrapper.overheadNs).toBe(120n);
    expect(wrapper.adjustedDurNs).toBe(680n); // 800 - 120
    expect(wrapper.adjustedSelfDurNs).toBe(0n); // M4.2: zero fake self time!
    expect(layoutNode.adjustedDurNs).toBe(680n);
    expect(layoutNode.adjustedSelfDurNs).toBe(680n);
  });

  test('formatFlameBarLabel and cleanUiSliceLabel strip packages, test harness Kt$, and source refs', () => {
    expect(
      cleanUiSliceLabel(
        'androidx.compose.runtime.CompositionLocalProvider (CompositionLocal.kt:456)',
      ),
    ).toBe('androidx.compose.runtime.CompositionLocalProvider');
    expect(
      cleanUiSliceLabel(
        '<anonymous> (ComposeViewContext.android.kt:552):measure',
      ),
    ).toBe('<anonymous>');
    expect(
      formatFlameBarLabel(
        'androidx.compose.ui.platform.WrappedComposition.setContent.<anonymous> (Wrapper.android.kt:122)',
      ),
    ).toBe('WrappedComposition.setContent.<anonymous>');
    expect(
      formatFlameBarLabel(
        'androidx.compose.runtime.CompositionLocalProvider (CompositionLocal.kt:456)',
      ),
    ).toBe('CompositionLocalProvider');
    expect(
      formatFlameBarLabel(
        'compose.ui.platform.ComposeViewContext.ProvideCompositionLocals',
      ),
    ).toBe('ComposeViewContext.ProvideCompositionLocals');
    expect(
      formatFlameBarLabel('ComposeUiProfilerEndToEndTraceTestKt$E2eColumn$1$1'),
    ).toBe('E2eColumn$1$1');
  });

  test('single-child zero-duration synthetic wrappers match wrapped child bounds exactly without staircase taper', () => {
    const pass = makePass({
      passId: 901n,
      passKind: 'COMPOSE_PASS_MEASURE',
      ts: 1000n,
      dur: 0n,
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
          nodeId: 960,
          displayName: 'androidx.compose.runtime.Inner (Inner.kt:20)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
      ],
      1000n,
    );
    const uiSpans: ComposeUiSpanRow[] = [
      {
        sliceId: 9600,
        ts: 1000n,
        dur: 0n,
        name: 'LayoutNode:measure',
        passId: 901n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_CACHED',
        nodeId: 960,
        compositeKeyHash32: 20,
        overheadNs: 0n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
    ];
    const tree = buildUiTree({
      pass,
      uiSpans,
      slotSnapshot,
      stateEvents: [],
      fillComposables: true,
      subtractOverhead: false,
    });
    const outer = tree.roots[0]!;
    const inner = outer.children[0]!;
    const leaf = inner.children[0]!;
    expect(outer.xStartNorm).toBe(0);
    expect(outer.xWidthNorm).toBe(1);
    expect(inner.xStartNorm).toBe(outer.xStartNorm);
    expect(inner.xWidthNorm).toBe(outer.xWidthNorm);
    expect(leaf.xStartNorm).toBe(inner.xStartNorm);
    expect(leaf.xWidthNorm).toBe(inner.xWidthNorm);
  });

  test('tight root domain normalization strips leading pass idle gap without 0.002 bloat', () => {
    const pass = makePass({
      passId: 902n,
      passKind: 'COMPOSE_PASS_MEASURE',
      ts: 1_000_000n,
      dur: 100_000_000n, // 100 ms total pass with 77.8 ms leading ART JIT / preemption gap
      listenerOverheadNs: 0n,
    });
    const slotSnapshot = reconstructSlotTreeAt([], 200_000_000n);
    const uiSpans: ComposeUiSpanRow[] = [
      {
        sliceId: 9701,
        ts: 78_800_000n, // +77.8 ms after pass start
        dur: 2_000_000n,
        name: 'LayoutNode:measure',
        passId: 902n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_INVALIDATED',
        nodeId: 11,
        compositeKeyHash32: 0,
        overheadNs: 0n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
      {
        sliceId: 9702,
        ts: 95_800_000n,
        dur: 5_000_000n, // ends at 100_800_000n -> total active span = 22_000_000n
        name: 'LayoutNode:measure',
        passId: 902n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_EXECUTED',
        nodeId: 12,
        compositeKeyHash32: 0,
        overheadNs: 0n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
      {
        sliceId: 9703,
        parentSliceId: 9702,
        ts: 95_800_000n,
        dur: 1_000n, // 1_000 / 5_000_000 = 0.0002 (< previous 0.002 min bloat)
        name: 'Modifier.padding:measure',
        passId: 902n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_MODIFIER_NODE',
        status: 'UI_NODE_STATUS_EXECUTED',
        nodeId: 12,
        compositeKeyHash32: 0,
        overheadNs: 0n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
    ];
    const tree = buildUiTree({
      pass,
      uiSpans,
      slotSnapshot,
      stateEvents: [],
      fillComposables: false,
      subtractOverhead: false,
    });
    expect(tree.boundsStartTs).toBe(78_800_000n);
    expect(tree.boundsDurNs).toBe(22_000_000n);
    expect(tree.roots.length).toBe(2);
    expect(tree.roots[0]!.xStartNorm).toBe(0);
    expect(tree.roots[1]!.xStartNorm + tree.roots[1]!.xWidthNorm).toBeCloseTo(
      1,
      6,
    );
    const tinyMod = tree.roots[1]!.children[0]!;
    expect(tinyMod.xWidthNorm).toBeLessThan(0.001 * tree.roots[1]!.xWidthNorm);
  });

  test('adjacent UI siblings merge shared synthetic @Composable ancestors without gap self-time and preserve cachedRings', () => {
    const pass = makePass({
      passId: 903n,
      passKind: 'COMPOSE_PASS_MEASURE',
      ts: 1000n,
      dur: 5000n,
      listenerOverheadNs: 0n,
    });
    const slotSnapshot = reconstructSlotTreeAt(
      [
        {
          sliceId: 1,
          ts: 100n,
          hostId: 1,
          compositeKeyHash: 100n,
          parentCompositeKeyHash: 0n,
          compositeKeyHash32: 100,
          groupKey: 8001,
          scopeId: 1,
          displayName: 'com.example.SystemShadeDemo (Shade.kt:10)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
        {
          sliceId: 2,
          ts: 110n,
          hostId: 1,
          compositeKeyHash: 200n,
          parentCompositeKeyHash: 100n,
          compositeKeyHash32: 200,
          groupKey: 8002,
          scopeId: 2,
          displayName: 'com.example.ShadeLayout (Shade.kt:20)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
        {
          sliceId: 3,
          ts: 120n,
          hostId: 1,
          compositeKeyHash: 301n,
          parentCompositeKeyHash: 200n,
          compositeKeyHash32: 301,
          groupKey: 8003,
          scopeId: 3,
          nodeId: 301,
          displayName: 'com.example.Header (Header.kt:30)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
        {
          sliceId: 4,
          ts: 130n,
          hostId: 1,
          compositeKeyHash: 302n,
          parentCompositeKeyHash: 200n,
          compositeKeyHash32: 302,
          groupKey: 8004,
          scopeId: 4,
          nodeId: 302,
          displayName: 'com.example.Body (Body.kt:40)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
        {
          sliceId: 5,
          ts: 140n,
          hostId: 1,
          compositeKeyHash: 303n,
          parentCompositeKeyHash: 200n,
          compositeKeyHash32: 303,
          groupKey: 8005,
          scopeId: 5,
          nodeId: 303,
          displayName: 'com.example.Footer (Footer.kt:50)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
      ],
      1000n,
    );
    const uiSpans: ComposeUiSpanRow[] = [
      {
        sliceId: 1,
        ts: 2000n,
        dur: 200n,
        name: 'LayoutNode:measure',
        passId: 903n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_EXECUTED',
        nodeId: 301,
        compositeKeyHash32: 301,
        overheadNs: 0n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
      {
        sliceId: 2,
        ts: 2500n, // 300ns gap between siblings
        dur: 300n,
        name: 'LayoutNode:measure',
        passId: 903n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_EXECUTED',
        nodeId: 302,
        compositeKeyHash32: 302,
        overheadNs: 0n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
      {
        sliceId: 3,
        ts: 2900n,
        dur: 100n,
        name: 'LayoutNode:measure',
        passId: 903n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_CACHED',
        nodeId: 303,
        compositeKeyHash32: 303,
        overheadNs: 0n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
    ];
    const tree = buildUiTree({
      pass,
      uiSpans,
      slotSnapshot,
      stateEvents: [],
      fillComposables: true,
      subtractOverhead: false,
    });
    // The two uncached siblings merge under one SystemShadeDemo -> ShadeLayout,
    // while the CACHED sibling keeps its own cachedRingGroupId intact!
    const uncachedRoot = tree.roots[0]!;
    expect(uncachedRoot.label).toContain('SystemShadeDemo');
    expect(uncachedRoot.durNs).toBe(800n); // spans [2000..2800] visually
    expect(uncachedRoot.adjustedDurNs).toBe(500n); // 200 + 300 without counting 300ns gap
    expect(uncachedRoot.adjustedSelfDurNs).toBe(0n);
    const shadeLayout = uncachedRoot.children[0]!;
    expect(shadeLayout.label).toContain('ShadeLayout');
    expect(shadeLayout.children.length).toBe(2);
    expect(tree.cachedRings.length).toBe(1);
    expect(tree.roots.length).toBe(2); // uncached merged root + cached branch root
  });

  test('resolveComposableAncestry filters Compose host/CompositionLocal bootstrap frames with empty-chain fallback', () => {
    const snap = reconstructSlotTreeAt(
      [
        {
          sliceId: 1,
          ts: 10n,
          hostId: 1,
          compositeKeyHash: 1n,
          parentCompositeKeyHash: 0n,
          compositeKeyHash32: 1,
          groupKey: 7001,
          scopeId: 1,
          displayName: 'WrappedComposition.setContent (Wrapper.android.kt:110)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
        {
          sliceId: 2,
          ts: 11n,
          hostId: 1,
          compositeKeyHash: 2n,
          parentCompositeKeyHash: 1n,
          compositeKeyHash32: 2,
          groupKey: 7002,
          scopeId: 2,
          displayName: '<anonymous> (Wrapper.android.kt:134)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
        {
          sliceId: 3,
          ts: 12n,
          hostId: 1,
          compositeKeyHash: 3n,
          parentCompositeKeyHash: 2n,
          compositeKeyHash32: 3,
          groupKey: 7003,
          scopeId: 3,
          displayName:
            'androidx.compose.runtime.CompositionLocalProvider (CompositionLocal.kt:384)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
        {
          sliceId: 4,
          ts: 13n,
          hostId: 1,
          compositeKeyHash: 4n,
          parentCompositeKeyHash: 3n,
          compositeKeyHash32: 4,
          groupKey: 7004,
          scopeId: 4,
          displayName:
            'androidx.compose.ui.platform.ProvideCommonCompositionLocals (CompositionLocal.kt:212)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
        {
          sliceId: 5,
          ts: 14n,
          hostId: 1,
          compositeKeyHash: 5n,
          parentCompositeKeyHash: 4n,
          compositeKeyHash32: 5,
          groupKey: 7005,
          scopeId: 5,
          displayName:
            'ProfilerShowcaseActivity.onCreate.<anonymous>.<anonymous>.<anonymous> (ProfilerShowcaseActivity.kt:22)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
        {
          sliceId: 7,
          ts: 14n,
          hostId: 1,
          compositeKeyHash: 7n,
          parentCompositeKeyHash: 5n,
          compositeKeyHash32: 7,
          groupKey: 7007,
          scopeId: 7,
          displayName: '<anonymous> (MainActivity.kt:24)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
        {
          sliceId: 6,
          ts: 15n,
          hostId: 1,
          compositeKeyHash: 6n,
          parentCompositeKeyHash: 7n,
          compositeKeyHash32: 6,
          groupKey: 7006,
          scopeId: 6,
          nodeId: 99,
          displayName: 'com.android.systemui.SystemShadeDemo (Shade.kt:44)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
      ],
      100n,
    );
    const filtered = resolveComposableAncestry(snap, 1, 6n, 99);
    expect(filtered.map((n) => n.displayName)).toEqual([
      'com.android.systemui.SystemShadeDemo (Shade.kt:44)',
    ]);

    // Host-only branch must return [] (never restore host CompositionLocalProvider wrappers)
    const hostOnly = resolveComposableAncestry(snap, 1, 3n);
    expect(hostOnly).toEqual([]);

    // User <anonymous>-only fallback (zero host wrappers) still preserves the user <anonymous> frame
    const userAnonSnap = reconstructSlotTreeAt(
      [
        {
          sliceId: 10,
          ts: 10n,
          hostId: 1,
          compositeKeyHash: 10n,
          parentCompositeKeyHash: 0n,
          compositeKeyHash32: 10,
          groupKey: 8001,
          scopeId: 10,
          displayName:
            'androidx.compose.runtime.CompositionLocalProvider (CompositionLocal.kt:384)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
        {
          sliceId: 11,
          ts: 11n,
          hostId: 1,
          compositeKeyHash: 11n,
          parentCompositeKeyHash: 10n,
          compositeKeyHash32: 11,
          groupKey: 8002,
          scopeId: 11,
          nodeId: 201,
          displayName: '<anonymous> (UserWidget.kt:42)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
      ],
      100n,
    );
    expect(
      resolveComposableAncestry(userAnonSnap, 1, 11n, 201).map(
        (n) => n.displayName,
      ),
    ).toEqual(['<anonymous> (UserWidget.kt:42)']);
  });

  it('strips leading non-invalidated host-bootstrap roots in buildRecomposeTree while keeping invalidated onCreate', () => {
    const pass = makePass({passId: 1n, ts: 1000n, dur: 1000n});
    const slotSnap = reconstructSlotTreeAt([], 2000n);
    const tree = buildRecomposeTree({
      pass,
      spans: [
        {
          sliceId: 1,
          ts: 1000n,
          dur: 1000n,
          name: 'CompositionLocalProvider',
          upid: 1,
          passId: 1n,
          hostId: 1,
          compositeKeyHash: 1n,
          parentCompositeKeyHash: 0n,
          groupKey: 200,
          isGroupless: false,
          status: 'GROUP_STATUS_ADDED',
          displayName:
            'androidx.compose.runtime.CompositionLocalProvider (CompositionLocal.kt:384)',
          overheadNs: 0n,
          dirtyFlags1: 0,
          dirtyFlags2: 0,
          invalidatingStateIds: [],
          incomingFlowSliceIds: [],
        },
        {
          sliceId: 2,
          parentSliceId: 1,
          ts: 1050n,
          dur: 900n,
          name: 'onCreate.<anonymous>',
          upid: 1,
          passId: 1n,
          hostId: 1,
          compositeKeyHash: 2n,
          parentCompositeKeyHash: 1n,
          groupKey: 300,
          isGroupless: false,
          status: 'GROUP_STATUS_INVALIDATED',
          displayName:
            'ProfilerShowcaseActivity.onCreate.<anonymous> (MainActivity.kt:22)',
          overheadNs: 0n,
          dirtyFlags1: 0,
          dirtyFlags2: 0,
          invalidatingStateIds: [],
          incomingFlowSliceIds: [],
        },
        {
          sliceId: 3,
          parentSliceId: 2,
          ts: 1100n,
          dur: 800n,
          name: 'SystemShadeDemo',
          upid: 1,
          passId: 1n,
          hostId: 1,
          compositeKeyHash: 3n,
          parentCompositeKeyHash: 2n,
          groupKey: 400,
          isGroupless: false,
          status: 'GROUP_STATUS_ADDED',
          displayName: 'SystemShadeDemo (Shade.kt:10)',
          overheadNs: 0n,
          dirtyFlags1: 0,
          dirtyFlags2: 0,
          invalidatingStateIds: [],
          incomingFlowSliceIds: [],
        },
      ],
      slotSnapshot: slotSnap,
      linkedApplySpans: [],
      stateEvents: [],
      subtractOverhead: false,
    });
    expect(tree.roots.length).toBe(1);
    expect(tree.roots[0]!.label).toContain('onCreate.<anonymous>');
    expect(tree.roots[0]!.children[0]!.label).toBe('SystemShadeDemo');
  });

  test('new ComposeApplyOpKind 19..23 categorize, color, normalize, and summarize without double-counting containers', () => {
    expect(normalizeApplyOpKind('19')).toBe('APPLY_OP_SLOT_WRITE');
    expect(normalizeApplyOpKind('20')).toBe('APPLY_OP_APPLIER_NAV');
    expect(normalizeApplyOpKind('21')).toBe('APPLY_OP_SLOT_NAV');
    expect(normalizeApplyOpKind('22')).toBe('APPLY_OP_REMEMBER_QUEUE');
    expect(normalizeApplyOpKind('23')).toBe('APPLY_OP_APPLY_CHANGELIST');

    expect(categorizeApplyOp('APPLY_OP_SLOT_WRITE')).toBe('Slot Writes');
    expect(categorizeApplyOp('APPLY_OP_APPLIER_NAV')).toBe('Cursor Navigation');
    expect(categorizeApplyOp('APPLY_OP_SLOT_NAV')).toBe('Cursor Navigation');
    expect(categorizeApplyOp('APPLY_OP_REMEMBER_QUEUE')).toBe(
      'Remember / Effect Queue',
    );
    expect(categorizeApplyOp('APPLY_OP_APPLY_CHANGELIST')).toBe(
      'Slot Insert / Group / Movable',
    );

    expect(applyOpColor(undefined, true)).toBe('#4a7fb5');
    expect(applyOpColor('APPLY_OP_UPDATE_NODE', false)).toBe('#2f7d4f');
    expect(applyOpColor('APPLY_OP_SLOT_WRITE', false)).toBe('#2c7a8c');
    expect(applyOpColor('APPLY_OP_APPLY_CHANGELIST', false)).toBe('#2c7a8c');
    expect(applyOpColor('APPLY_OP_APPLIER_NAV', false)).toBe('#6e7b8b');
    expect(applyOpColor('APPLY_OP_SLOT_NAV', false)).toBe('#6e7b8b');
    expect(applyOpColor('APPLY_OP_REMEMBER_QUEUE', false)).toBe('#9c8221');

    const ops: ComposeApplySpanRow[] = [
      {
        sliceId: 100,
        ts: 1000n,
        dur: 1000n,
        name: 'InsertSlotsWithFixups',
        passId: 1n,
        hostId: 1,
        kind: 'APPLY_OP_APPLY_CHANGELIST',
        compositeKeyHash: 10n,
      },
      {
        sliceId: 101,
        parentSliceId: 100,
        ts: 1100n,
        dur: 300n,
        name: 'InsertNode',
        passId: 1n,
        hostId: 1,
        kind: 'APPLY_OP_INSERT_NODE',
        compositeKeyHash: 20n,
      },
      {
        sliceId: 102,
        parentSliceId: 100,
        ts: 1400n,
        dur: 200n,
        name: 'UpdateValue(slot=2, CombinedModifier)',
        passId: 1n,
        hostId: 1,
        kind: 'APPLY_OP_SLOT_WRITE',
        compositeKeyHash: 20n,
      },
      {
        sliceId: 103,
        parentSliceId: 100,
        ts: 1600n,
        dur: 100n,
        name: 'Downs(1, LayoutNode)',
        passId: 1n,
        hostId: 1,
        kind: 'APPLY_OP_APPLIER_NAV',
        compositeKeyHash: 10n,
      },
      {
        sliceId: 104,
        parentSliceId: 100,
        ts: 1700n,
        dur: 200n,
        name: 'Remember(LaunchedEffectImpl)',
        passId: 1n,
        hostId: 1,
        kind: 'APPLY_OP_REMEMBER_QUEUE',
        compositeKeyHash: 20n,
      },
    ];
    const summary = summarizeApplyOps(ops, 1000n);
    const totalSummaryNs = summary.reduce((acc, s) => acc + s.totalDurNs, 0n);
    // Container (1000 - 800 = 200) + children (300 + 200 + 100 + 200 = 800) == 1000
    expect(totalSummaryNs).toBe(1000n);
    expect(
      summary.find((s) => s.category === 'Slot Insert / Group / Movable')
        ?.totalDurNs,
    ).toBe(200n);
    expect(
      summary.find((s) => s.category === 'Node Insert/Attach')?.totalDurNs,
    ).toBe(300n);
    expect(summary.find((s) => s.category === 'Slot Writes')?.totalDurNs).toBe(
      200n,
    );
    expect(
      summary.find((s) => s.category === 'Cursor Navigation')?.totalDurNs,
    ).toBe(100n);
    expect(
      summary.find((s) => s.category === 'Remember / Effect Queue')?.totalDurNs,
    ).toBe(200n);
  });

  test('formatApplyOpShortLabel strips synthetic lambdas while keeping named setters', () => {
    expect(
      formatApplyOpShortLabel(
        'UpdateNode(CombinedModifier, androidx.compose.ui.node.ComposeUiNode$Companion$$ExternalSyntheticLambda1)',
      ),
    ).toBe('UpdateNode(CombinedModifier)');
    expect(
      formatApplyOpShortLabel('UpdateNode(CombinedModifier, SetModifier)'),
    ).toBe('UpdateNode(CombinedModifier, SetModifier)');
    expect(
      formatApplyOpShortLabel(
        'Remember(androidx.compose.runtime.LaunchedEffectImpl)',
      ),
    ).toBe('Remember(LaunchedEffectImpl)');
    expect(
      formatApplyOpShortLabel('Downs(1, androidx.compose.ui.node.LayoutNode)'),
    ).toBe('Downs(1, LayoutNode)');
  });

  test('buildApplyTree(fillComposables: true) wraps nested InsertSlotsWithFixups fixups in deeper @Composables without duplicating outer frames', () => {
    const pass = makePass({
      passId: 888n,
      passKind: 'COMPOSE_PASS_APPLY',
      name: 'Compose:applyChanges',
      ts: 1_000_000n,
      dur: 2_000_000n,
      listenerOverheadNs: 0n,
    });
    const slotEvents: SlotTreeEvent[] = [
      {
        sliceId: 1,
        ts: 100n,
        hostId: 1,
        compositeKeyHash: 10n,
        parentCompositeKeyHash: 0n,
        compositeKeyHash32: 10,
        groupKey: 9301,
        scopeId: 1,
        displayName: 'com.example.SystemShadeDemo (Shade.kt:10)',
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
        groupKey: 9302,
        scopeId: 2,
        displayName: 'com.example.ShadeLayout (Shade.kt:20)',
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
        parentCompositeKeyHash: 20n,
        compositeKeyHash32: 30,
        groupKey: 9303,
        scopeId: 3,
        displayName: 'com.example.QuickSettingsGrid (Qs.kt:10)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      {
        sliceId: 4,
        ts: 130n,
        hostId: 1,
        compositeKeyHash: 40n,
        parentCompositeKeyHash: 30n,
        compositeKeyHash32: 40,
        groupKey: 9304,
        scopeId: 4,
        displayName: 'com.example.QuickSettingTile (Qs.kt:30)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      {
        sliceId: 5,
        ts: 140n,
        hostId: 1,
        compositeKeyHash: 50n,
        parentCompositeKeyHash: 40n,
        compositeKeyHash32: 50,
        groupKey: 9305,
        scopeId: 5,
        displayName: 'androidx.compose.material3.Text (Text.kt:40)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
      {
        sliceId: 6,
        ts: 150n,
        hostId: 1,
        compositeKeyHash: 60n,
        parentCompositeKeyHash: 50n,
        compositeKeyHash32: 60,
        groupKey: 9306,
        scopeId: 6,
        nodeId: 600,
        displayName:
          'androidx.compose.foundation.text.BasicText (BasicText.kt:50)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
    ];
    const slotSnapshot = reconstructSlotTreeAt(slotEvents, 5_000_000n);
    const applySpans: ComposeApplySpanRow[] = [
      {
        sliceId: 1000,
        ts: 1_000_000n,
        dur: 2_000_000n,
        name: 'Changes.execute',
        passId: 888n,
        hostId: 1,
        kind: 'APPLY_OP_UNSPECIFIED',
        compositeKeyHash: 0n,
      },
      {
        sliceId: 1001,
        parentSliceId: 1000,
        ts: 1_100_000n,
        dur: 1_500_000n,
        name: 'InsertSlotsWithFixups',
        passId: 888n,
        hostId: 1,
        kind: 'APPLY_OP_APPLY_CHANGELIST',
        compositeKeyHash: 20n, // ShadeLayout
      },
      {
        sliceId: 1002,
        parentSliceId: 1001,
        ts: 1_150_000n,
        dur: 200_000n,
        name: 'InsertNode',
        passId: 888n,
        hostId: 1,
        kind: 'APPLY_OP_INSERT_NODE',
        compositeKeyHash: 60n, // BasicText
        nodeId: 600,
      },
      {
        sliceId: 1003,
        parentSliceId: 1001,
        ts: 1_360_000n,
        dur: 200_000n,
        name: 'UpdateNode(CombinedModifier, ComposeUiNode$Companion$$ExternalSyntheticLambda1)',
        passId: 888n,
        hostId: 1,
        kind: 'APPLY_OP_UPDATE_NODE',
        compositeKeyHash: 60n,
        nodeId: 600,
      },
      {
        sliceId: 1004,
        parentSliceId: 1001,
        ts: 1_570_000n,
        dur: 100_000n,
        name: 'UpdateAnchoredValue(slot=1)',
        passId: 888n,
        hostId: 1,
        kind: 'APPLY_OP_SLOT_WRITE',
        compositeKeyHash: 60n,
        nodeId: 600,
      },
      {
        sliceId: 1005,
        parentSliceId: 1001,
        ts: 1_680_000n,
        dur: 150_000n,
        name: 'PostInsertNodeFixup(LayoutNode, index=0)',
        passId: 888n,
        hostId: 1,
        kind: 'APPLY_OP_ATTACH_NODE',
        compositeKeyHash: 60n,
        nodeId: 600,
      },
      {
        sliceId: 1006,
        parentSliceId: 1001,
        ts: 1_900_000n,
        dur: 600_000n,
        name: 'InsertSlots',
        passId: 888n,
        hostId: 1,
        kind: 'APPLY_OP_INSERT_SLOTS',
        compositeKeyHash: 20n, // ShadeLayout
      },
      {
        sliceId: 1007,
        parentSliceId: 1000,
        ts: 2_650_000n,
        dur: 50_000n,
        name: 'AdvanceSlotsBy(3)',
        passId: 888n,
        hostId: 1,
        kind: 'APPLY_OP_SLOT_NAV',
        compositeKeyHash: 20n,
      },
      {
        sliceId: 1008,
        parentSliceId: 1000,
        ts: 2_710_000n,
        dur: 50_000n,
        name: 'Downs(1, LayoutNode)',
        passId: 888n,
        hostId: 1,
        kind: 'APPLY_OP_APPLIER_NAV',
        compositeKeyHash: 60n,
        nodeId: 600,
      },
      {
        sliceId: 1009,
        parentSliceId: 1000,
        ts: 2_770_000n,
        dur: 60_000n,
        name: 'UpdateValue(slot=2, CombinedModifier)',
        passId: 888n,
        hostId: 1,
        kind: 'APPLY_OP_SLOT_WRITE',
        compositeKeyHash: 60n,
        nodeId: 600,
      },
      {
        sliceId: 1010,
        parentSliceId: 1000,
        ts: 2_840_000n,
        dur: 40_000n,
        name: 'Ups(1)',
        passId: 888n,
        hostId: 1,
        kind: 'APPLY_OP_APPLIER_NAV',
        compositeKeyHash: 20n,
      },
      {
        sliceId: 1011,
        parentSliceId: 1000,
        ts: 2_890_000n,
        dur: 50_000n,
        name: 'Remember(LaunchedEffectImpl)',
        passId: 888n,
        hostId: 1,
        kind: 'APPLY_OP_REMEMBER_QUEUE',
        compositeKeyHash: 30n,
      },
      {
        sliceId: 1012,
        parentSliceId: 1000,
        ts: 2_950_000n,
        dur: 40_000n,
        name: 'QueueSideEffect(SideEffect)',
        passId: 888n,
        hostId: 1,
        kind: 'APPLY_OP_REMEMBER_QUEUE',
        compositeKeyHash: 30n,
      },
    ];

    const tree = buildApplyTree({
      pass,
      applySpans,
      slotSnapshot,
      fillComposables: true,
      subtractOverhead: false,
    });

    expect(tree.roots.length).toBe(1);
    const changesExec = tree.roots[0]!;
    expect(changesExec.label).toBe('Changes.execute');
    expect(changesExec.applyOpsCount).toBe(13);
    expect(changesExec.subtreeApplyDurNs).toBe(2_000_000n);

    // Outer SystemShadeDemo wraps ShadeLayout (merged across InsertSlotsWithFixups + AdvanceSlotsBy/Downs/UpdateValue/Ups/Remember/QueueSideEffect)
    expect(changesExec.children.length).toBe(1);
    const sysWrapper = changesExec.children[0]!;
    expect(sysWrapper.isComposableFrame).toBe(true);
    expect(sysWrapper.label).toBe('com.example.SystemShadeDemo');
    expect(sysWrapper.children.length).toBe(1);
    const shadeWrapper = sysWrapper.children[0]!;
    expect(shadeWrapper.label).toBe('com.example.ShadeLayout');

    // Inside ShadeLayout, InsertSlotsWithFixups should exist without duplicate SystemShadeDemo/ShadeLayout inside it
    const fixupsNode = shadeWrapper.children.find(
      (c) => c.label === 'InsertSlotsWithFixups',
    );
    expect(fixupsNode).toBeDefined();
    const innerShadeDupes = fixupsNode!.children.filter(
      (c) =>
        c.isComposableFrame &&
        (c.label.includes('ShadeLayout') ||
          c.label.includes('SystemShadeDemo')),
    );
    expect(innerShadeDupes.length).toBe(0);

    // Deeper fixup ops (1002..1005) are merged under QuickSettingsGrid -> QuickSettingTile -> Text -> BasicText
    const qsWrapper = fixupsNode!.children.find(
      (c) => c.isComposableFrame && c.label.includes('QuickSettingsGrid'),
    );
    expect(qsWrapper).toBeDefined();
    const tileWrapper = qsWrapper!.children[0]!;
    expect(tileWrapper.label).toContain('QuickSettingTile');
    const textWrapper = tileWrapper.children[0]!;
    expect(textWrapper.label).toContain('Text');
    const basicTextWrapper = textWrapper.children[0]!;
    expect(basicTextWrapper.label).toContain('BasicText');
    expect(basicTextWrapper.children.map((c) => c.sliceId)).toEqual([
      1002, 1003, 1004, 1005,
    ]);

    // InsertSlots inside InsertSlotsWithFixups sits directly under InsertSlotsWithFixups without duplicate ShadeLayout
    const insertSlotsChild = fixupsNode!.children.find(
      (c) => c.sliceId === 1006,
    );
    expect(insertSlotsChild).toBeDefined();

    // Strict parent-child timestamp & normalized layout containment across all nodes
    for (const n of tree.allNodes) {
      expect(n.xStartNorm).toBeGreaterThanOrEqual(0);
      expect(n.xWidthNorm).toBeGreaterThan(0);
      expect(n.xStartNorm + n.xWidthNorm).toBeLessThanOrEqual(1.00001);
      if (n.parent) {
        expect(n.ts).toBeGreaterThanOrEqual(n.parent.ts);
        expect(n.ts + n.durNs).toBeLessThanOrEqual(
          n.parent.ts + n.parent.durNs,
        );
        expect(n.xStartNorm).toBeGreaterThanOrEqual(n.parent.xStartNorm - 1e-9);
        expect(n.xStartNorm + n.xWidthNorm).toBeLessThanOrEqual(
          n.parent.xStartNorm + n.parent.xWidthNorm + 1e-9,
        );
      }
    }
  });

  test('ComposeProfilerClock (realStartNs, realDurationNs, pausedDurationNs, activeStartNs) filters overhead in slice tree geometry & durations across Recompose, Apply, and UI', () => {
    const slotSnap = reconstructSlotTreeAt(
      [
        {
          sliceId: 1,
          ts: 100n,
          hostId: 1,
          compositeKeyHash: 10n,
          parentCompositeKeyHash: 0n,
          compositeKeyHash32: 10,
          groupKey: 9501,
          scopeId: 1,
          nodeId: 901,
          displayName: 'com.example.ClockParent (Clock.kt:10)',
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
          groupKey: 9502,
          scopeId: 2,
          nodeId: 902,
          displayName: 'com.example.ClockChild (Clock.kt:20)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
      ],
      200_000n,
    );

    // 1. Recompose pass: ChildA inflated by 40 us paused stacktrace capture; ChildB has 9.5 us real = active
    // Real parent: [100_000, 150_000] (50 us real, 40 us paused -> 10 us active)
    // Active parent: [1_000, 11_000] (10 us active)
    // ChildA: real [100_000, 140_500] (40.5 us real, 40 us paused -> 0.5 us active) -> active [1_000, 1_500] (5% width!)
    // ChildB: real [140_500, 150_000] (9.5 us real, 0 paused -> 9.5 us active) -> active [1_500, 11_000] (95% width!)
    const recomposePass = makePass({
      passId: 901n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 500_000n,
      dur: 50_000n,
      listenerOverheadNs: 40_000n,
      pausedDurationNs: 40_000n,
      realDurationNs: 50_000n,
      realStartNs: 100_000n,
      activeStartNs: 1_000n,
    });
    const recomposeSpans: ComposeRecomposeSpanRow[] = [
      {
        sliceId: 10,
        ts: 500_000n,
        dur: 50_000n,
        name: 'com.example.ClockParent',
        passId: 901n,
        hostId: 1,
        compositeKeyHash: 10n,
        parentCompositeKeyHash: 0n,
        groupKey: 9501,
        isGroupless: false,
        status: 'GROUP_STATUS_RECOMPOSED',
        overheadNs: 40_000n,
        pausedDurationNs: 40_000n,
        realDurationNs: 50_000n,
        realStartNs: 100_000n,
        activeStartNs: 1_000n,
        dirty1: 0,
        dirty2: 0,
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
      {
        sliceId: 11,
        parentSliceId: 10,
        ts: 500_000n,
        dur: 40_500n,
        name: 'com.example.ClockChild',
        passId: 901n,
        hostId: 1,
        compositeKeyHash: 20n,
        parentCompositeKeyHash: 10n,
        groupKey: 9502,
        isGroupless: false,
        status: 'GROUP_STATUS_INVALIDATED',
        overheadNs: 40_000n,
        pausedDurationNs: 40_000n,
        realDurationNs: 40_500n,
        realStartNs: 100_000n,
        activeStartNs: 1_000n,
        dirty1: 1,
        dirty2: 0,
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
      {
        sliceId: 12,
        parentSliceId: 10,
        ts: 540_500n,
        dur: 9_500n,
        name: 'com.example.SiblingWork',
        passId: 901n,
        hostId: 1,
        compositeKeyHash: 30n,
        parentCompositeKeyHash: 10n,
        groupKey: 9503,
        isGroupless: false,
        status: 'GROUP_STATUS_ADDED',
        overheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 9_500n,
        realStartNs: 140_500n,
        activeStartNs: 1_500n,
        dirty1: 0,
        dirty2: 0,
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
    ];

    const recompActive = buildRecomposeTree({
      pass: recomposePass,
      spans: recomposeSpans,
      slotSnapshot: slotSnap,
      linkedApplySpans: [],
      stateEvents: [],
      subtractOverhead: true,
    });
    expect(recompActive.totalRealDurNs).toBe(50_000n);
    expect(recompActive.totalPausedDurNs).toBe(40_000n);
    expect(recompActive.totalActiveDurNs).toBe(10_000n);
    expect(recompActive.adjustedTotalDurNs).toBe(10_000n);
    expect(recompActive.boundsStartTs).toBe(1_000n);
    expect(recompActive.boundsDurNs).toBe(10_000n);

    const rParentAct = recompActive.nodeById.get('recompose:10')!;
    const rChildAct = recompActive.nodeById.get('recompose:11')!;
    const rSibAct = recompActive.nodeById.get('recompose:12')!;
    expect(rParentAct.traceTs).toBe(500_000n);
    expect(rChildAct.adjustedDurNs).toBe(500n);
    expect(rChildAct.realDurNs).toBe(40_500n);
    expect(rChildAct.pausedDurNs).toBe(40_000n);
    expect(rChildAct.xStartNorm).toBeCloseTo(0, 6);
    expect(rChildAct.xWidthNorm).toBeCloseTo(0.05, 5); // 500 / 10_000 = 5% (NOT 81%!)
    expect(rSibAct.xStartNorm).toBeCloseTo(0.05, 5);
    expect(rSibAct.xWidthNorm).toBeCloseTo(0.95, 5);

    const recompReal = buildRecomposeTree({
      pass: recomposePass,
      spans: recomposeSpans,
      slotSnapshot: slotSnap,
      linkedApplySpans: [],
      stateEvents: [],
      subtractOverhead: false,
    });
    expect(recompReal.adjustedTotalDurNs).toBe(50_000n);
    expect(recompReal.boundsStartTs).toBe(100_000n);
    expect(recompReal.boundsDurNs).toBe(50_000n);
    const rChildReal = recompReal.nodeById.get('recompose:11')!;
    expect(rChildReal.adjustedDurNs).toBe(40_500n);
    expect(rChildReal.pausedDurNs).toBe(40_000n);
    expect(rChildReal.xWidthNorm).toBeCloseTo(0.81, 5); // 40_500 / 50_000 = 81%

    // 2. Apply pass: paused inter-op gap collapses to 0, 0ns executed Ups(1) stays at exact chronological position
    const applyPass = makePass({
      passId: 902n,
      passKind: 'COMPOSE_PASS_APPLY',
      name: 'Compose:applyChanges',
      ts: 600_000n,
      dur: 12_000n,
      listenerOverheadNs: 6_000n,
      pausedDurationNs: 6_000n,
      realDurationNs: 12_000n,
      realStartNs: 200_000n,
      activeStartNs: 10_000n,
    });
    const applySpans: ComposeApplySpanRow[] = [
      {
        sliceId: 20,
        ts: 600_000n,
        dur: 12_000n,
        name: 'Changes.execute',
        passId: 902n,
        hostId: 1,
        kind: 'APPLY_OP_UNSPECIFIED',
        compositeKeyHash: 0n,
        pausedDurationNs: 6_000n,
        realDurationNs: 12_000n,
        realStartNs: 200_000n,
        activeStartNs: 10_000n,
      },
      {
        sliceId: 21,
        parentSliceId: 20,
        ts: 600_500n,
        dur: 4_000n,
        name: 'UpdateNode(reconcile)',
        passId: 902n,
        hostId: 1,
        kind: 'APPLY_OP_UPDATE_NODE',
        compositeKeyHash: 20n,
        pausedDurationNs: 2_000n,
        realDurationNs: 4_000n,
        realStartNs: 200_500n,
        activeStartNs: 10_000n,
      },
      // 3 us paused instrumentation gap between op21 and op22 collapses cleanly in activeStartNs!
      {
        sliceId: 22,
        parentSliceId: 20,
        ts: 607_500n,
        dur: 0n,
        name: 'Ups(1)',
        passId: 902n,
        hostId: 1,
        kind: 'APPLY_OP_APPLIER_NAV',
        compositeKeyHash: 10n,
        pausedDurationNs: 0n,
        realDurationNs: 0n,
        realStartNs: 207_500n,
        activeStartNs: 12_000n, // exactly 2000ns into 6000ns active pass (33.3%!)
      },
      {
        sliceId: 23,
        parentSliceId: 20,
        ts: 608_000n,
        dur: 4_000n,
        name: 'UpdateValue(slot=1, Int)',
        passId: 902n,
        hostId: 1,
        kind: 'APPLY_OP_SLOT_WRITE',
        compositeKeyHash: 20n,
        pausedDurationNs: 0n,
        realDurationNs: 4_000n,
        realStartNs: 208_000n,
        activeStartNs: 12_000n,
      },
    ];

    const applyActive = buildApplyTree({
      pass: applyPass,
      applySpans,
      slotSnapshot: slotSnap,
      fillComposables: false,
      subtractOverhead: true,
    });
    expect(applyActive.boundsStartTs).toBe(10_000n);
    expect(applyActive.boundsDurNs).toBe(6_000n);
    const op21 = applyActive.nodeById.get('apply:21')!;
    const op22 = applyActive.nodeById.get('apply:22')!; // 0 ns executed Ups(1)
    const op23 = applyActive.nodeById.get('apply:23')!;
    expect(op21.xStartNorm).toBeCloseTo(0, 6);
    expect(op21.xWidthNorm).toBeCloseTo(2 / 6, 5);
    // Ups(1) with 0 ns stays chronologically right between op21 and op23 at xStartNorm = 2/6!
    expect(op22.ts).toBe(12_000n);
    expect(op22.durNs).toBe(0n);
    expect(op22.xStartNorm).toBeCloseTo(2 / 6, 5);
    expect(op23.ts).toBe(12_000n);
    expect(op23.xStartNorm).toBeCloseTo(2 / 6, 5);
    expect(op23.xWidthNorm).toBeCloseTo(4 / 6, 5);
    expect(
      applyActive.applyCategories.find((c) => c.category === 'Node Update')
        ?.totalDurNs,
    ).toBe(2_000n);
    expect(
      applyActive.applyCategories.find((c) => c.category === 'Slot Writes')
        ?.totalDurNs,
    ).toBe(4_000n);

    // 3. UI pass: both activeStartNs path and legacy compaction path work cleanly
    const uiPass = makePass({
      passId: 903n,
      passKind: 'COMPOSE_PASS_MEASURE',
      ts: 700_000n,
      dur: 20_000n,
      listenerOverheadNs: 10_000n,
      pausedDurationNs: 10_000n,
      realDurationNs: 20_000n,
      realStartNs: 300_000n,
      activeStartNs: 20_000n,
    });
    const uiSpans: ComposeUiSpanRow[] = [
      {
        sliceId: 30,
        ts: 700_000n,
        dur: 20_000n,
        name: 'LayoutNode',
        passId: 903n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_EXECUTED',
        nodeId: 901,
        compositeKeyHash32: 10,
        overheadNs: 10_000n,
        pausedDurationNs: 10_000n,
        realDurationNs: 20_000n,
        realStartNs: 300_000n,
        activeStartNs: 20_000n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
      {
        sliceId: 31,
        ts: 701_000n,
        dur: 15_000n,
        name: 'LayoutNode',
        passId: 903n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_EXECUTED',
        nodeId: 902,
        parentNodeId: 901,
        compositeKeyHash32: 20,
        overheadNs: 10_000n,
        pausedDurationNs: 10_000n,
        realDurationNs: 15_000n,
        realStartNs: 301_000n,
        activeStartNs: 21_000n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
    ];
    const uiActive = buildUiTree({
      pass: uiPass,
      uiSpans,
      slotSnapshot: slotSnap,
      stateEvents: [],
      fillComposables: true,
      subtractOverhead: true,
    });
    const uiChild = uiActive.nodeById.get('ui:31')!;
    expect(uiChild.parent?.label).toBe('com.example.ClockChild');
    expect(uiChild.adjustedDurNs).toBe(5_000n);
    expect(uiChild.xWidthNorm).toBeCloseTo(0.5, 5); // 5_000 / 10_000 = 50% (NOT 75%!)

    const uiReal = buildUiTree({
      pass: uiPass,
      uiSpans,
      slotSnapshot: slotSnap,
      stateEvents: [],
      fillComposables: true,
      subtractOverhead: false,
    });
    const uiChildReal = uiReal.nodeById.get('ui:31')!;
    expect(uiChildReal.adjustedDurNs).toBe(15_000n);
    expect(uiChildReal.xWidthNorm).toBeCloseTo(0.75, 5);
  });

  test('traceToBoundsOffsetNs, alignClockSpansToTree, and filterClockSpansForShard handle suspend offsets, clipping, and thread shards', () => {
    const slotSnap = reconstructSlotTreeAt([], 0n);
    // Simulated device suspend between boot and trace: trace ts=500_000..550_000, realStartNs=100_000..150_000 => offset = -400_000n
    const pass = makePass({
      passId: 910n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 500_000n,
      dur: 50_000n,
      listenerOverheadNs: 20_000n,
      pausedDurationNs: 20_000n,
      realDurationNs: 50_000n,
      realStartNs: 100_000n,
      activeStartNs: 1_000n,
    });
    const spans: ComposeRecomposeSpanRow[] = [
      {
        sliceId: 10,
        ts: 500_000n,
        dur: 50_000n,
        name: 'com.example.RootComp',
        passId: 910n,
        hostId: 1,
        compositeKeyHash: 10n,
        parentCompositeKeyHash: 0n,
        groupKey: 9501,
        isGroupless: false,
        status: 'GROUP_STATUS_RECOMPOSED',
        overheadNs: 20_000n,
        pausedDurationNs: 20_000n,
        realDurationNs: 50_000n,
        realStartNs: 100_000n,
        activeStartNs: 1_000n,
        dirty1: 0,
        dirty2: 0,
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
    ];

    const activeTree = buildRecomposeTree({
      pass,
      spans,
      slotSnapshot: slotSnap,
      linkedApplySpans: [],
      stateEvents: [],
      subtractOverhead: true,
    });
    expect(activeTree.traceToBoundsOffsetNs).toBe(0n);

    const realTree = buildRecomposeTree({
      pass,
      spans,
      slotSnapshot: slotSnap,
      linkedApplySpans: [],
      stateEvents: [],
      subtractOverhead: false,
    });
    expect(realTree.boundsStartTs).toBe(100_000n);
    expect(realTree.boundsDurNs).toBe(50_000n);
    expect(realTree.traceToBoundsOffsetNs).toBe(-400_000n);

    // Fallback when pass.realStartNs is undefined: computes offset from first real node
    const passNoReal = makePass({
      passId: 910n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 500_000n,
      dur: 50_000n,
      realStartNs: undefined,
      realDurationNs: undefined,
    });
    const fallbackTree = buildRecomposeTree({
      pass: passNoReal,
      spans,
      slotSnapshot: slotSnap,
      linkedApplySpans: [],
      stateEvents: [],
      subtractOverhead: false,
    });
    expect(fallbackTree.traceToBoundsOffsetNs).toBe(-400_000n);

    // Zero offset when traceTs == realStartNs
    const zeroOffsetPass = makePass({
      passId: 911n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 100_000n,
      dur: 50_000n,
      realDurationNs: 50_000n,
      realStartNs: 100_000n,
    });
    const zeroTree = buildRecomposeTree({
      pass: zeroOffsetPass,
      spans: [{...spans[0]!, ts: 100_000n, passId: 911n}],
      slotSnapshot: slotSnap,
      linkedApplySpans: [],
      stateEvents: [],
      subtractOverhead: false,
    });
    expect(zeroTree.traceToBoundsOffsetNs).toBe(0n);

    // alignClockSpansToTree: maps via traceToBoundsOffsetNs, clips edges, filters out-of-window, sorts
    const rawClockSpans: ComposeClockStateSpan[] = [
      {sliceId: 1, ts: 480_000n, dur: 15_000n, state: 'Running'}, // [80_000, 95_000) -> before window
      {sliceId: 2, ts: 495_000n, dur: 25_000n, state: 'Running'}, // [95_000, 120_000) -> clipped [100_000, 120_000)
      {sliceId: 4, ts: 540_000n, dur: 20_000n, state: 'Running'}, // [140_000, 160_000) -> clipped [140_000, 150_000)
      {sliceId: 3, ts: 520_000n, dur: 20_000n, state: 'Paused'}, // [120_000, 140_000) -> inside window
      {sliceId: 5, ts: 555_000n, dur: 10_000n, state: 'Paused'}, // [155_000, 165_000) -> after window
    ];
    const aligned = alignClockSpansToTree(rawClockSpans, realTree);
    expect(aligned.map((s) => s.sliceId)).toEqual([2, 3, 4]);
    expect(aligned[0]).toMatchObject({
      startNs: 100_000n,
      endNs: 120_000n,
      durNs: 20_000n,
      fullStartNs: 95_000n,
      fullDurNs: 25_000n,
      state: 'Running',
    });
    expect(aligned[1]).toMatchObject({
      startNs: 120_000n,
      endNs: 140_000n,
      durNs: 20_000n,
      state: 'Paused',
    });
    expect(aligned[2]).toMatchObject({
      startNs: 140_000n,
      endNs: 150_000n,
      durNs: 10_000n,
      fullStartNs: 140_000n,
      fullDurNs: 20_000n,
      state: 'Running',
    });

    // filterClockSpansForShard: single track (unsharded or undefined preferred), multi-thread suffix match, strict conflict, unsharded preference
    const singleTrack: ComposeClockStateSpan[] = [
      {
        sliceId: 10,
        ts: 100n,
        dur: 50n,
        state: 'Running',
        trackName: 'Compose:ProfilerClock',
      },
      {
        sliceId: 11,
        ts: 150n,
        dur: 50n,
        state: 'Paused',
        trackName: 'Compose:ProfilerClock',
      },
    ];
    expect(
      filterClockSpansForShard(singleTrack, 'Compose:RecomposeDetails'),
    ).toHaveLength(2);
    expect(filterClockSpansForShard(singleTrack, undefined)).toHaveLength(2);
    // Strict shard conflict even when only 1 non-matching track exists
    expect(
      filterClockSpansForShard(singleTrack, 'Compose:RecomposeDetails [bg]'),
    ).toEqual([]);

    const multiShard: ComposeClockStateSpan[] = [
      {
        sliceId: 20,
        ts: 100n,
        dur: 50n,
        state: 'Running',
        trackName: 'Compose:ProfilerClock [main]',
      },
      {
        sliceId: 21,
        ts: 100n,
        dur: 50n,
        state: 'Paused',
        trackName: 'Compose:ProfilerClock [bg-1]',
      },
      {
        sliceId: 22,
        ts: 150n,
        dur: 50n,
        state: 'Running',
        trackName: 'Compose:ProfilerClock [bg-1]',
      },
    ];
    const bgFiltered = filterClockSpansForShard(
      multiShard,
      'Compose:RecomposeDetails [bg-1]',
    );
    expect(bgFiltered.map((s) => s.sliceId)).toEqual([21, 22]);

    // Strict shard conflict: [10] must return [] when only [main] and [bg-1] exist
    expect(
      filterClockSpansForShard(multiShard, 'Compose:RecomposeDetails [10]'),
    ).toEqual([]);

    // Unsharded preference: prefers unsharded Compose:ProfilerClock when present alongside shards
    const mixedWithUnsharded: ComposeClockStateSpan[] = [
      {
        sliceId: 30,
        ts: 100n,
        dur: 50n,
        state: 'Running',
        trackName: 'Compose:ProfilerClock [bg-1]',
      },
      {
        sliceId: 31,
        ts: 100n,
        dur: 50n,
        state: 'Paused',
        trackName: 'Compose:ProfilerClock',
      },
    ];
    expect(
      filterClockSpansForShard(
        mixedWithUnsharded,
        'Compose:RecomposeDetails',
      ).map((s) => s.sliceId),
    ).toEqual([31]);

    // Unsharded preference when only multiple sharded tracks exist returns []
    expect(
      filterClockSpansForShard(multiShard, 'Compose:RecomposeDetails'),
    ).toEqual([]);

    // Undefined preferredTrackName falls back to first track when multiple shards exist
    const fallbackFiltered = filterClockSpansForShard(multiShard, undefined);
    expect(fallbackFiltered.map((s) => s.sliceId)).toEqual([20]);

    // 0-dur pass & node fallback for traceToBoundsOffsetNs when allHaveRealStart=true
    const zeroDurPass = makePass({
      passId: 912n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 500_000n,
      dur: 0n,
      realDurationNs: 0n,
      realStartNs: 100_000n,
    });
    const zeroDurTree = buildRecomposeTree({
      pass: zeroDurPass,
      spans: [{...spans[0]!, dur: 0n, realDurationNs: 0n, passId: 912n}],
      slotSnapshot: slotSnap,
      linkedApplySpans: [],
      stateEvents: [],
      subtractOverhead: false,
    });
    expect(zeroDurTree.traceToBoundsOffsetNs).toBe(-400_000n);
  });

  test('sumNonOverlappingPassDurations deduplicates nested subcompose passes and handles partial overlaps and zero-dur instants', () => {
    // Disjoint passes
    const disjointA = makePass({
      sliceId: 1,
      passId: 1n,
      ts: 1_000_000n,
      dur: 500_000n,
      listenerOverheadNs: 100_000n,
      pausedDurationNs: 100_000n,
      realDurationNs: 500_000n,
    });
    const disjointB = makePass({
      sliceId: 2,
      passId: 2n,
      passKind: 'COMPOSE_PASS_LAYOUT',
      ts: 2_000_000n,
      dur: 300_000n,
      listenerOverheadNs: 50_000n,
      pausedDurationNs: 50_000n,
      realDurationNs: 300_000n,
    });
    expect(sumNonOverlappingPassDurations([disjointA, disjointB])).toEqual({
      realDurNs: 800_000n,
      activeDurNs: 650_000n,
      pausedDurNs: 150_000n,
    });

    // Nested pass (RECOMPOSE fully inside MEASURE): must not double-count
    const outerMeasure = makePass({
      sliceId: 3,
      passId: 3n,
      passKind: 'COMPOSE_PASS_MEASURE',
      ts: 5_000_000n,
      dur: 1_000_000n,
      listenerOverheadNs: 200_000n,
      pausedDurationNs: 200_000n,
      realDurationNs: 1_000_000n,
    });
    const innerRecompose = makePass({
      sliceId: 4,
      passId: 4n,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 5_200_000n,
      dur: 400_000n,
      listenerOverheadNs: 100_000n,
      pausedDurationNs: 100_000n,
      realDurationNs: 400_000n,
    });
    expect(
      sumNonOverlappingPassDurations([outerMeasure, innerRecompose]),
    ).toEqual({
      realDurNs: 1_000_000n,
      activeDurNs: 800_000n,
      pausedDurNs: 200_000n,
    });

    // Partial overlap: [1000..2000] (50% active) and [1500..2500] (80% active)
    // Exposed segments: [1000..2000] -> 1000 real (500 active), [2000..2500] -> 500 real (400 active)
    const partialA = makePass({
      sliceId: 5,
      passId: 5n,
      ts: 1_000n,
      dur: 1_000n,
      listenerOverheadNs: 500n,
      pausedDurationNs: 500n,
      realDurationNs: 1_000n,
    });
    const partialB = makePass({
      sliceId: 6,
      passId: 6n,
      ts: 1_500n,
      dur: 1_000n,
      listenerOverheadNs: 200n,
      pausedDurationNs: 200n,
      realDurationNs: 1_000n,
    });
    expect(sumNonOverlappingPassDurations([partialA, partialB])).toEqual({
      realDurNs: 1_500n,
      activeDurNs: 900n,
      pausedDurNs: 600n,
    });

    // Non-divisible partial overlap must keep activeDurNs + pausedDurNs === realDurNs
    const ndA = makePass({
      sliceId: 90,
      passId: 90n,
      ts: 100_000n,
      dur: 300n,
      listenerOverheadNs: 100n,
      pausedDurationNs: 100n,
      realDurationNs: 300n,
    });
    const ndB = makePass({
      sliceId: 91,
      passId: 91n,
      ts: 200n,
      dur: 300n,
      listenerOverheadNs: 100n,
      pausedDurationNs: 100n,
      realDurationNs: 300n,
    });
    const ndSum = sumNonOverlappingPassDurations([ndA, ndB]);
    expect(ndSum.activeDurNs + ndSum.pausedDurNs).toBe(ndSum.realDurNs);

    // Negative / unfinished dur (-1n) and zero-dur instant handling
    const negDurA = makePass({
      sliceId: 92,
      passId: 92n,
      ts: 200_000n,
      dur: -1n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 0n,
    });
    expect(sumNonOverlappingPassDurations([negDurA])).toEqual({
      realDurNs: 0n,
      activeDurNs: 0n,
      pausedDurNs: 0n,
    });

    // Two zero-dur synthetic passes at identical ts still preserve their individual durations
    const zeroA = makePass({
      sliceId: 7,
      passId: 7n,
      ts: 10_000n,
      dur: 0n,
      listenerOverheadNs: 100n,
      pausedDurationNs: 100n,
      realDurationNs: 400n,
    });
    const zeroB = makePass({
      sliceId: 8,
      passId: 8n,
      ts: 10_000n,
      dur: 0n,
      listenerOverheadNs: 50n,
      pausedDurationNs: 50n,
      realDurationNs: 200n,
    });
    expect(sumNonOverlappingPassDurations([zeroA, zeroB])).toEqual({
      realDurNs: 600n,
      activeDurNs: 450n,
      pausedDurNs: 150n,
    });
  });

  test('groupPassesIntoFrames correlates doFrame slices, SurfaceFrame jank, and splits out-of-frame clusters cleanly', () => {
    const doFrames: TraceDoFrameRow[] = [
      {
        sliceId: 100,
        upid: 1,
        ts: 10_000_000n,
        dur: 6_000_000n,
        name: 'Choreographer#doFrame 101',
        vsyncToken: 101,
        actualDurNs: 7_000_000n,
        expectedDurNs: 8_333_333n,
        jankType: 'None',
        jankTag: 'No Jank',
      },
      {
        sliceId: 101,
        upid: 1,
        ts: 30_000_000n,
        dur: 12_000_000n,
        name: 'Choreographer#doFrame 102',
        vsyncToken: 102,
        actualDurNs: 13_000_000n,
        expectedDurNs: 8_333_333n,
        jankType: 'App Deadline Missed',
        jankTag: 'Self Jank',
      },
      // Frame with no Compose work should be omitted from groups, yet still split adjacent OOF clusters
      {
        sliceId: 102,
        upid: 1,
        ts: 46_000_000n,
        dur: 2_000_000n,
        name: 'Choreographer#doFrame 103',
        vsyncToken: 103,
        expectedDurNs: 8_333_333n,
      },
    ];

    const passes: ComposePassRow[] = [
      // Other process ignored when grouping upid=1
      makePass({
        sliceId: 999,
        passId: 999n,
        upid: 2,
        ts: 10_500_000n,
        dur: 1_000_000n,
      }),
      // Frame 1 passes (including nested RECOMPOSE inside MEASURE)
      makePass({
        sliceId: 1,
        passId: 1n,
        passKind: 'COMPOSE_PASS_RECOMPOSE',
        ts: 10_200_000n,
        dur: 1_000_000n,
        listenerOverheadNs: 200_000n,
        pausedDurationNs: 200_000n,
        realDurationNs: 1_000_000n,
      }),
      makePass({
        sliceId: 2,
        passId: 2n,
        passKind: 'COMPOSE_PASS_MEASURE',
        ts: 11_500_000n,
        dur: 2_000_000n,
        listenerOverheadNs: 100_000n,
        pausedDurationNs: 100_000n,
        realDurationNs: 2_000_000n,
      }),
      makePass({
        sliceId: 3,
        passId: 3n,
        passKind: 'COMPOSE_PASS_RECOMPOSE',
        ts: 12_000_000n,
        dur: 500_000n,
        listenerOverheadNs: 50_000n,
        pausedDurationNs: 50_000n,
        realDurationNs: 500_000n,
      }),
      // OOF Prefetch cluster between Frame 1 and Frame 2 (2 small passes within 4ms)
      makePass({
        sliceId: 4,
        passId: 4n,
        passKind: 'COMPOSE_PASS_PAUSABLE_RECOMPOSE',
        name: 'compose:lazy:prefetch:measure',
        ts: 20_000_000n,
        dur: 800_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 800_000n,
      }),
      makePass({
        sliceId: 5,
        passId: 5n,
        passKind: 'COMPOSE_PASS_RECORD_CHANGES',
        ts: 21_500_000n,
        dur: 400_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 400_000n,
      }),
      // Frame 2 (janky)
      makePass({
        sliceId: 6,
        passId: 6n,
        passKind: 'COMPOSE_PASS_LAYOUT',
        ts: 31_000_000n,
        dur: 9_000_000n,
        listenerOverheadNs: 500_000n,
        pausedDurationNs: 500_000n,
        realDurationNs: 9_000_000n,
      }),
      // OOF cluster A: Layer params before empty doFrame 103
      makePass({
        sliceId: 7,
        passId: 7n,
        passKind: 'COMPOSE_PASS_LAYER_PARAMS',
        ts: 44_000_000n,
        dur: 300_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 300_000n,
      }),
      // OOF cluster B: Cleanup immediately after empty doFrame 103 (< 4ms after 44.3ms, must still split across doFrame 103)
      makePass({
        sliceId: 8,
        passId: 8n,
        passKind: 'COMPOSE_PASS_DEACTIVATE',
        ts: 48_100_000n,
        dur: 200_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 200_000n,
      }),
      // OOF cluster C: > 4ms gap after cluster B
      makePass({
        sliceId: 9,
        passId: 9n,
        passKind: 'COMPOSE_PASS_APPLY',
        atraceName: 'AndroidOwner:outOfFrameExecutor',
        ts: 55_000_000n,
        dur: 500_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 500_000n,
      }),
    ];

    const groups = groupPassesIntoFrames(passes, doFrames, 1);
    expect(groups.length).toBe(6);

    expect(groups[0]).toMatchObject({
      kind: 'frame',
      frameNumber: 1,
      overallIndex: 0,
      label: 'Frame 1',
      vsyncToken: 101,
      doFrameDurNs: 6_000_000n,
      expectedBudgetNs: 8_333_333n,
      isAppJank: false,
      isAnyJank: false,
      totalRealDurNs: 3_000_000n,
      totalActiveDurNs: 2_700_000n,
      totalPausedDurNs: 300_000n,
    });
    expect(groups[0]!.passes.map((p) => p.sliceId)).toEqual([1, 2, 3]);
    expect(groups[0]!.phaseSummaries.map((s) => s.familyLabel)).toEqual([
      'Recompose',
      'Measure',
    ]);

    expect(groups[1]).toMatchObject({
      kind: 'out_of_frame',
      overallIndex: 1,
      label: 'Prefetch',
      isAppJank: false,
      totalActiveDurNs: 1_200_000n,
    });
    expect(groups[1]!.frameNumber).toBeUndefined();

    expect(groups[2]).toMatchObject({
      kind: 'frame',
      frameNumber: 2,
      overallIndex: 2,
      label: 'Frame 2',
      vsyncToken: 102,
      jankType: 'App Deadline Missed',
      jankTag: 'Self Jank',
      isAppJank: true,
      isAnyJank: true,
    });

    expect(groups[3]).toMatchObject({
      kind: 'out_of_frame',
      label: 'Layer params',
    });
    expect(groups[4]).toMatchObject({
      kind: 'out_of_frame',
      label: 'Cleanup',
    });
    expect(groups[5]).toMatchObject({
      kind: 'out_of_frame',
      label: 'Out-of-frame',
    });
  });

  test('groupPassesIntoFrames synthetic fallback without doFrames, plus budget, scale clamping, and pickPassForFrame', () => {
    const passes: ComposePassRow[] = [
      // Synthetic Frame 1: Measure + nested Recompose + Apply + Draw
      makePass({
        sliceId: 10,
        passId: 10n,
        passKind: 'COMPOSE_PASS_MEASURE',
        ts: 1_000_000n,
        dur: 4_000_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 4_000_000n,
      }),
      makePass({
        sliceId: 11,
        passId: 11n,
        passKind: 'COMPOSE_PASS_RECOMPOSE',
        ts: 2_000_000n,
        dur: 1_000_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 1_000_000n,
      }),
      makePass({
        sliceId: 12,
        passId: 12n,
        passKind: 'COMPOSE_PASS_APPLY',
        ts: 5_200_000n,
        dur: 1_000_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 1_000_000n,
      }),
      makePass({
        sliceId: 13,
        passId: 13n,
        passKind: 'COMPOSE_PASS_DRAW',
        ts: 6_300_000n,
        dur: 1_000_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 1_000_000n,
      }),
      // Synthetic Frame 2 starts right after Draw (< 2ms gap, splits because prevRank === 7)
      makePass({
        sliceId: 14,
        passId: 14n,
        passKind: 'COMPOSE_PASS_RECOMPOSE',
        ts: 7_500_000n,
        dur: 2_000_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 2_000_000n,
      }),
      // Synthetic Frame 3 starts after > 2ms gap without preceding Draw
      makePass({
        sliceId: 15,
        passId: 15n,
        passKind: 'COMPOSE_PASS_LAYOUT',
        ts: 13_000_000n,
        dur: 30_000_000n, // huge startup outlier
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 30_000_000n,
      }),
    ];

    const groups = groupPassesIntoFrames(passes, [], 1);
    expect(groups.length).toBe(3);
    expect(groups[0]!.passes.map((p) => p.sliceId)).toEqual([10, 11, 12, 13]);
    expect(groups[0]!.totalActiveDurNs).toBe(6_000_000n);
    expect(groups[1]!.passes.map((p) => p.sliceId)).toEqual([14]);
    expect(groups[2]!.passes.map((p) => p.sliceId)).toEqual([15]);

    // Fallback budget when no expected durations exist -> 120 Hz
    expect(resolveFrameBudgetNs(groups, [])).toBe(8_333_333n);

    // Median budget from doFrames
    const medianBudget = resolveFrameBudgetNs(
      [],
      [
        {
          sliceId: 1,
          upid: 1,
          ts: 0n,
          dur: 1n,
          name: 'df',
          expectedDurNs: 16_666_666n,
        },
        {
          sliceId: 2,
          upid: 1,
          ts: 1n,
          dur: 1n,
          name: 'df',
          expectedDurNs: 8_333_333n,
        },
        {
          sliceId: 3,
          upid: 1,
          ts: 2n,
          dur: 1n,
          name: 'df',
          expectedDurNs: 16_666_666n,
        },
      ],
    );
    expect(medianBudget).toBe(16_666_666n);

    // Cold-start outlier clamping: small frame list with 1 huge outlier clamps at max(2x budget, p95)
    // Add 20 normal 3ms frames so p95 < outlier and outlier gets clamped below 30ms
    const manyPasses: ComposePassRow[] = [];
    for (let i = 0; i < 20; i++) {
      manyPasses.push(
        makePass({
          sliceId: 200 + i,
          passId: BigInt(200 + i),
          passKind: 'COMPOSE_PASS_RECOMPOSE',
          ts: BigInt(i + 1) * 20_000_000n,
          dur: 3_000_000n,
          listenerOverheadNs: 0n,
          pausedDurationNs: 0n,
          realDurationNs: 3_000_000n,
        }),
      );
    }
    manyPasses.push(
      makePass({
        sliceId: 299,
        passId: 299n,
        passKind: 'COMPOSE_PASS_RECOMPOSE',
        ts: 500_000_000n,
        dur: 40_000_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 40_000_000n,
      }),
    );
    const manyGroups = groupPassesIntoFrames(manyPasses, [], 1);
    const scaleMax = computePickerScaleMaxNs(manyGroups, true, 8_333_333n);
    expect(scaleMax).toBe(8_333_333n * 2n);
    expect(frameDisplayDur(manyGroups[manyGroups.length - 1]!, true)).toBe(
      40_000_000n,
    );

    // pickPassForFrame preserves matching phase family and falls back to heaviest pass
    const multiRecomposeGroup: (typeof groups)[0] = {
      ...groups[0]!,
      passes: [
        makePass({
          sliceId: 301,
          passId: 301n,
          passKind: 'COMPOSE_PASS_MEASURE',
          dur: 500_000n,
          listenerOverheadNs: 0n,
          pausedDurationNs: 0n,
          realDurationNs: 500_000n,
        }),
        makePass({
          sliceId: 302,
          passId: 302n,
          passKind: 'COMPOSE_PASS_RECOMPOSE',
          dur: 100_000n,
          listenerOverheadNs: 0n,
          pausedDurationNs: 0n,
          realDurationNs: 100_000n,
        }),
        makePass({
          sliceId: 303,
          passId: 303n,
          passKind: 'COMPOSE_PASS_RECOMPOSE',
          dur: 900_000n,
          listenerOverheadNs: 0n,
          pausedDurationNs: 0n,
          realDurationNs: 900_000n,
        }),
      ],
    };
    expect(
      pickPassForFrame(multiRecomposeGroup, 'COMPOSE_PASS_RECOMPOSE', true)
        .sliceId,
    ).toBe(303);
    expect(
      pickPassForFrame(multiRecomposeGroup, 'COMPOSE_PASS_DRAW', true).sliceId,
    ).toBe(303);
    expect(
      pickPassForFrame(groups[0]!, 'COMPOSE_PASS_APPLY', true).sliceId,
    ).toBe(12);
  });

  test('groupPassesIntoFrames isolates concurrent utids, enforces half-open zero-dur matching, zero-gap DRAW split, prefetch atraceName, fast-trace scales, and jank variants', () => {
    const doFrames: TraceDoFrameRow[] = [
      {
        sliceId: 500,
        upid: 1,
        utid: 1,
        ts: 10_000_000n,
        dur: 5_000_000n,
        name: 'Choreographer#doFrame 201',
        vsyncToken: 201,
        expectedDurNs: 8_333_333n,
        jankType: 'Buffer Stuffing',
        jankTag: 'SurfaceFlinger',
      },
      {
        sliceId: 501,
        upid: 1,
        utid: 1,
        ts: 25_000_000n,
        dur: 5_000_000n,
        name: 'Choreographer#doFrame 202',
        vsyncToken: 202,
        expectedDurNs: 8_333_333n,
        jankType: 'App Resynced Jitter',
        jankTag: 'Other',
      },
    ];
    const passes: ComposePassRow[] = [
      // Main thread utid=1 inside doFrame 201
      makePass({
        sliceId: 1,
        passId: 1n,
        utid: 1,
        passKind: 'COMPOSE_PASS_RECOMPOSE',
        ts: 11_000_000n,
        dur: 1_000_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 1_000_000n,
      }),
      // Background thread utid=2 overlapping doFrame 201 in wall time must NOT join Frame 1
      makePass({
        sliceId: 2,
        passId: 2n,
        utid: 2,
        passKind: 'COMPOSE_PASS_RECOMPOSE',
        atraceName: 'compose:lazy:prefetch',
        ts: 11_500_000n,
        dur: 800_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 800_000n,
      }),
      // Zero-dur pass at exact df.end (15_000_000n) must NOT match half-open doFrame [10M, 15M)
      makePass({
        sliceId: 3,
        passId: 3n,
        utid: 1,
        passKind: 'COMPOSE_PASS_DEACTIVATE',
        ts: 15_000_000n,
        dur: 0n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 100_000n,
      }),
      // Main thread utid=1 inside doFrame 202 (App Resynced Jitter)
      makePass({
        sliceId: 4,
        passId: 4n,
        utid: 1,
        passKind: 'COMPOSE_PASS_DRAW',
        ts: 26_000_000n,
        dur: 1_200_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 1_200_000n,
      }),
    ];

    const groups = groupPassesIntoFrames(passes, doFrames, 1);
    expect(groups.length).toBe(4);
    expect(groups[0]).toMatchObject({
      kind: 'frame',
      isAppJank: false,
      isAnyJank: true,
      jankType: 'Buffer Stuffing',
    });
    expect(groups[0]!.passes.map((p) => p.sliceId)).toEqual([1]);
    // utid=2 pass with atraceName='compose:lazy:prefetch' stays out-of-frame and gets 'Prefetch' label
    expect(groups[1]).toMatchObject({
      kind: 'out_of_frame',
      label: 'Prefetch',
    });
    expect(groups[1]!.passes.map((p) => p.sliceId)).toEqual([2]);
    // Zero-dur at exact dfEnd stays out-of-frame
    expect(groups[2]).toMatchObject({
      kind: 'out_of_frame',
      label: 'Cleanup',
    });
    // App Resynced Jitter counts as app jank
    expect(groups[3]).toMatchObject({
      kind: 'frame',
      isAppJank: true,
      isAnyJank: true,
      jankType: 'App Resynced Jitter',
    });

    // Synthetic zero-gap DRAW -> RECOMPOSE splits cleanly at exact boundary (gap === 0n),
    // while zero-gap MEASURE -> RECOMPOSE stays in the same synthetic frame.
    const synthPasses: ComposePassRow[] = [
      makePass({
        sliceId: 10,
        passId: 10n,
        upid: 7,
        passKind: 'COMPOSE_PASS_MEASURE',
        ts: 1_000_000n,
        dur: 1_000_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 1_000_000n,
      }),
      makePass({
        sliceId: 11,
        passId: 11n,
        upid: 7,
        passKind: 'COMPOSE_PASS_RECOMPOSE',
        ts: 2_000_000n, // gap === 0n after MEASURE
        dur: 500_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 500_000n,
      }),
      makePass({
        sliceId: 12,
        passId: 12n,
        upid: 7,
        passKind: 'COMPOSE_PASS_DRAW',
        ts: 2_500_000n, // gap === 0n after RECOMPOSE
        dur: 500_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 500_000n,
      }),
      makePass({
        sliceId: 13,
        passId: 13n,
        upid: 7,
        passKind: 'COMPOSE_PASS_RECOMPOSE',
        ts: 3_000_000n, // gap === 0n right at DRAW end -> must split into Frame 2
        dur: 800_000n,
        listenerOverheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 800_000n,
      }),
    ];
    const synthGroups = groupPassesIntoFrames(synthPasses, [], 7);
    expect(synthGroups.length).toBe(2);
    expect(synthGroups[0]!.id).toBe('synth-frame:7:1');
    expect(synthGroups[0]!.passes.map((p) => p.sliceId)).toEqual([10, 11, 12]);
    expect(synthGroups[1]!.id).toBe('synth-frame:7:2');
    expect(synthGroups[1]!.passes.map((p) => p.sliceId)).toEqual([13]);

    // computePickerScaleMaxNs branches:
    // 1) < 0.5x budget (1ms vs 8.33ms): scaleMax === maxDur (1ms)
    const fastGroups = groupPassesIntoFrames(
      [
        makePass({
          ts: 1_000_000n,
          dur: 1_000_000n,
          listenerOverheadNs: 0n,
          pausedDurationNs: 0n,
          realDurationNs: 1_000_000n,
        }),
      ],
      [],
      1,
    );
    expect(computePickerScaleMaxNs(fastGroups, true, 8_333_333n)).toBe(
      1_000_000n,
    );

    // 2) [0.5x budget, 1.0x budget) (6ms vs 8.33ms): scaleMax === budgetNs (8.33ms)
    const midGroups = groupPassesIntoFrames(
      [
        makePass({
          ts: 1_000_000n,
          dur: 6_000_000n,
          listenerOverheadNs: 0n,
          pausedDurationNs: 0n,
          realDurationNs: 6_000_000n,
        }),
      ],
      [],
      1,
    );
    expect(computePickerScaleMaxNs(midGroups, true, 8_333_333n)).toBe(
      8_333_333n,
    );

    // 3) [budget, 2x budget] (12ms vs 8.33ms): scaleMax === maxDur (12ms)
    const overGroups = groupPassesIntoFrames(
      [
        makePass({
          ts: 1_000_000n,
          dur: 12_000_000n,
          listenerOverheadNs: 0n,
          pausedDurationNs: 0n,
          realDurationNs: 12_000_000n,
        }),
      ],
      [],
      1,
    );
    expect(computePickerScaleMaxNs(overGroups, true, 8_333_333n)).toBe(
      12_000_000n,
    );
  });

  test('findNestedPassesForPass, findEnclosingPass, and nested pass tree attachment handle subcomposition, grandchild filtering, and self-time subtraction', () => {
    const outerMeasure = makePass({
      sliceId: 100,
      passId: 100n,
      upid: 1,
      utid: 10,
      passKind: 'COMPOSE_PASS_MEASURE',
      name: 'Compose:measure',
      ts: 10_000_000n,
      dur: 5_000_000n,
      listenerOverheadNs: 500_000n,
      pausedDurationNs: 500_000n,
      realDurationNs: 5_000_000n,
      realStartNs: 10_000_000n,
      activeStartNs: 1_000_000n,
    });
    const innerRecompose = makePass({
      sliceId: 101,
      passId: 101n,
      upid: 1,
      utid: 10,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      name: 'Compose:recompose',
      ts: 11_500_000n,
      dur: 1_000_000n,
      listenerOverheadNs: 200_000n,
      pausedDurationNs: 200_000n,
      realDurationNs: 1_000_000n,
      realStartNs: 11_500_000n,
      activeStartNs: 2_300_000n,
      addedCount: 4,
      recomposedCount: 2,
    });
    const innerApply = makePass({
      sliceId: 102,
      passId: 102n,
      upid: 1,
      utid: 10,
      recomposePassId: 101n,
      passKind: 'COMPOSE_PASS_APPLY',
      name: 'Compose:applyChanges',
      ts: 12_600_000n,
      dur: 1_200_000n,
      listenerOverheadNs: 100_000n,
      pausedDurationNs: 100_000n,
      realDurationNs: 1_200_000n,
      realStartNs: 12_600_000n,
      activeStartNs: 3_200_000n,
      applyOpsCount: 8,
    });
    // Grandchild Deactivate inside innerApply -> must NOT appear directly inside outerMeasure
    const grandchildDeactivate = makePass({
      sliceId: 103,
      passId: 103n,
      upid: 1,
      utid: 10,
      passKind: 'COMPOSE_PASS_DEACTIVATE',
      name: 'Compose:deactivate',
      ts: 12_900_000n,
      dur: 400_000n,
      listenerOverheadNs: 0n,
      pausedDurationNs: 0n,
      realDurationNs: 400_000n,
      realStartNs: 12_900_000n,
      activeStartNs: 3_500_000n,
    });
    // Different utid, different upid, and dur <= 0n must all be excluded
    const otherThread = makePass({
      sliceId: 104,
      passId: 104n,
      upid: 1,
      utid: 99,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 11_000_000n,
      dur: 500_000n,
    });
    const otherProc = makePass({
      sliceId: 105,
      passId: 105n,
      upid: 2,
      utid: 10,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 11_000_000n,
      dur: 500_000n,
    });
    const zeroDurPass = makePass({
      sliceId: 106,
      passId: 106n,
      upid: 1,
      utid: 10,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 11_000_000n,
      dur: 0n,
    });
    const allPasses = [
      outerMeasure,
      innerRecompose,
      innerApply,
      grandchildDeactivate,
      otherThread,
      otherProc,
      zeroDurPass,
    ];

    const nestedInMeasure = findNestedPassesForPass(outerMeasure, allPasses);
    expect(nestedInMeasure.map((p) => p.passId)).toEqual([101n, 102n]);
    expect(
      findNestedPassesForPass(innerApply, allPasses).map((p) => p.passId),
    ).toEqual([103n]);
    expect(findNestedPassesForPass(zeroDurPass, allPasses)).toEqual([]);

    expect(findEnclosingPass(outerMeasure, allPasses)).toBeUndefined();
    expect(findEnclosingPass(innerRecompose, allPasses)?.passId).toBe(100n);
    expect(findEnclosingPass(grandchildDeactivate, allPasses)?.passId).toBe(
      102n,
    );
    expect(nestedPassDisplayLabel(grandchildDeactivate)).toBe('Deactivate');
    expect(nestedPassDisplayLabel(innerRecompose)).toBe('Recompose');
    expect(nestedPassDisplayLabel(innerApply)).toBe('Apply');

    const slotEvents: SlotTreeEvent[] = [
      {
        sliceId: 1,
        ts: 100n,
        hostId: 1,
        compositeKeyHash: 10n,
        parentCompositeKeyHash: 0n,
        compositeKeyHash32: 10,
        groupKey: 9601,
        scopeId: 1,
        nodeId: 901,
        displayName: 'com.example.LazyFeed (Feed.kt:10)',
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
        groupKey: 9602,
        scopeId: 2,
        nodeId: 902,
        displayName: 'com.example.FeedItem (Feed.kt:40)',
        isFullSnapshotReset: false,
        removedSubtree: false,
        deactivatedSubtree: false,
        hostDisposed: false,
      },
    ];
    const snap = reconstructSlotTreeAt(slotEvents, 20_000_000n);
    const uiSpans: ComposeUiSpanRow[] = [
      {
        sliceId: 200,
        ts: 10_000_000n,
        dur: 5_000_000n,
        name: 'androidx.compose.ui.node.LayoutNode',
        passId: 100n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_INVALIDATED',
        nodeId: 901,
        compositeKeyHash32: 10,
        overheadNs: 500_000n,
        pausedDurationNs: 500_000n,
        realDurationNs: 5_000_000n,
        realStartNs: 10_000_000n,
        activeStartNs: 1_000_000n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
      {
        sliceId: 201,
        parentSliceId: 200,
        ts: 10_100_000n,
        dur: 4_800_000n,
        name: 'LayoutNodeSubcompositionsState$createMeasurePolicy$1',
        passId: 100n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_MEASURE_POLICY',
        status: 'UI_NODE_STATUS_EXECUTED',
        nodeId: 901,
        compositeKeyHash32: 10,
        overheadNs: 500_000n,
        pausedDurationNs: 500_000n,
        realDurationNs: 4_800_000n,
        realStartNs: 10_100_000n,
        activeStartNs: 1_100_000n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
      // Sibling item #1 before nested passes
      {
        sliceId: 202,
        parentSliceId: 201,
        ts: 10_200_000n,
        dur: 1_000_000n,
        name: 'androidx.compose.ui.node.LayoutNode',
        passId: 100n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_EXECUTED',
        nodeId: 902,
        parentNodeId: 901,
        compositeKeyHash32: 20,
        overheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 1_000_000n,
        realStartNs: 10_200_000n,
        activeStartNs: 1_200_000n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
      // Sibling item #2 after nested passes
      {
        sliceId: 203,
        parentSliceId: 201,
        ts: 14_000_000n,
        dur: 700_000n,
        name: 'androidx.compose.ui.node.LayoutNode',
        passId: 100n,
        ownerId: 1,
        passKind: 'COMPOSE_PASS_MEASURE',
        role: 'UI_ROLE_LAYOUT_NODE',
        status: 'UI_NODE_STATUS_EXECUTED',
        nodeId: 902,
        parentNodeId: 901,
        compositeKeyHash32: 20,
        overheadNs: 0n,
        pausedDurationNs: 0n,
        realDurationNs: 700_000n,
        realStartNs: 14_000_000n,
        activeStartNs: 4_500_000n,
        causes: [],
        invalidatingStateIds: [],
        incomingFlowSliceIds: [],
      },
    ];

    for (const fillComposables of [false, true]) {
      for (const subtractOverhead of [false, true]) {
        const tree = buildUiTree({
          pass: outerMeasure,
          uiSpans,
          slotSnapshot: snap,
          stateEvents: [],
          fillComposables,
          subtractOverhead,
          nestedPasses: nestedInMeasure,
        });
        expect(tree.stats.totalUiNodes).toBe(3);

        const policyNode = tree.nodeById.get('ui:201')!;
        expect(policyNode).toBeDefined();
        // Chronological order: item #1, nested Recompose, nested Apply, item #2
        const childKinds = policyNode.children.map(
          (c) => c.nestedPass?.passId ?? c.sliceId,
        );
        expect(childKinds).toEqual([
          fillComposables ? undefined : 202,
          101n,
          102n,
          fillComposables ? undefined : 203,
        ]);
        // MeasurePolicy self-time subtracts nested passes + sibling LayoutNodes
        // Active: policy=4_300_000 - (1_000_000 + 800_000 + 1_100_000 + 700_000) = 700_000
        // Real: policy=4_800_000 - (1_000_000 + 1_000_000 + 1_200_000 + 700_000) = 900_000
        expect(policyNode.adjustedSelfDurNs).toBe(
          subtractOverhead ? 700_000n : 900_000n,
        );

        const nestedRecompNode = tree.nodeById.get('nested-pass:1:101')!;
        expect(nestedRecompNode.label).toBe('Recompose');
        expect(nestedRecompNode.isComposableFrame).toBe(false);
        expect(nestedRecompNode.parent).toBe(policyNode);
        expect(nestedRecompNode.adjustedDurNs).toBe(
          subtractOverhead ? 800_000n : 1_000_000n,
        );
        expect(nestedRecompNode.xStartNorm).toBeGreaterThan(0);
        expect(nestedRecompNode.xWidthNorm).toBeGreaterThan(0);
        expect(
          nestedRecompNode.xStartNorm + nestedRecompNode.xWidthNorm,
        ).toBeLessThanOrEqual(1.0);
      }
    }

    // Apply tree with nested Deactivate pass excludes nested pass from applyOpsCount
    const applyTree = buildApplyTree({
      pass: innerApply,
      applySpans: [
        {
          sliceId: 300,
          ts: 12_600_000n,
          dur: 1_200_000n,
          name: 'Changes.execute',
          passId: 102n,
          hostId: 1,
          kind: 'APPLY_OP_UNSPECIFIED',
          compositeKeyHash: 10n,
          pausedDurationNs: 100_000n,
          realDurationNs: 1_200_000n,
          realStartNs: 12_600_000n,
          activeStartNs: 3_200_000n,
        },
      ],
      slotSnapshot: snap,
      fillComposables: true,
      subtractOverhead: true,
      nestedPasses: [grandchildDeactivate],
    });
    const applyRoot = applyTree.nodeById.get('apply:300')!;
    expect(applyRoot.applyOpsCount).toBe(1);
    expect(applyRoot.adjustedSelfDurNs).toBe(700_000n); // 1_100_000 - 400_000
    expect(applyTree.nodeById.get('nested-pass:1:103')?.label).toBe(
      'Deactivate',
    );

    // Recompose tree with nested pass excludes nested pass from stats.totalGroups & counts
    const recompTree = buildRecomposeTree({
      pass: innerRecompose,
      spans: [
        {
          sliceId: 400,
          ts: 11_500_000n,
          dur: 1_000_000n,
          name: 'com.example.LazyFeed',
          passId: 101n,
          hostId: 1,
          compositeKeyHash: 10n,
          parentCompositeKeyHash: 0n,
          groupKey: 9601,
          isGroupless: false,
          status: 'GROUP_STATUS_RECOMPOSED',
          overheadNs: 200_000n,
          pausedDurationNs: 200_000n,
          realDurationNs: 1_000_000n,
          realStartNs: 11_500_000n,
          activeStartNs: 2_300_000n,
          dirty1: 0,
          dirty2: 0,
          invalidatingStateIds: [],
          incomingFlowSliceIds: [],
        },
      ],
      slotSnapshot: snap,
      linkedApplySpans: [],
      stateEvents: [],
      subtractOverhead: true,
      nestedPasses: [
        makePass({
          sliceId: 401,
          passId: 401n,
          upid: 1,
          utid: 10,
          passKind: 'COMPOSE_PASS_DEACTIVATE',
          ts: 11_700_000n,
          dur: 200_000n,
          listenerOverheadNs: 0n,
          pausedDurationNs: 0n,
          realDurationNs: 200_000n,
          realStartNs: 11_700_000n,
          activeStartNs: 2_500_000n,
        }),
      ],
    });
    expect(recompTree.stats.totalGroups).toBe(2);
    expect(recompTree.stats.recomposedCount).toBe(1);
    expect(recompTree.stats.skippedCount).toBe(1);
    expect(recompTree.nodeById.get('recompose:400')!.adjustedSelfDurNs).toBe(
      600_000n,
    );
  });

  test('findNestedPassesForPass boundary cases, root-level fallback, synthetic spine recursion, and mixed clock metadata clamping', () => {
    const outer = makePass({
      sliceId: 100,
      passId: 100n,
      upid: 1,
      utid: 1,
      passKind: 'COMPOSE_PASS_MEASURE',
      ts: 10_000n,
      dur: 1_000n,
      realDurationNs: 1_000n,
      realStartNs: 10_000n,
      activeStartNs: 1_000n,
      listenerOverheadNs: 200n,
      pausedDurationNs: 200n,
    });
    // Partial overlap left & right -> excluded
    const partialLeft = makePass({
      sliceId: 101,
      passId: 101n,
      upid: 1,
      utid: 1,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 9_900n,
      dur: 300n,
    });
    const partialRight = makePass({
      sliceId: 102,
      passId: 102n,
      upid: 1,
      utid: 1,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 10_800n,
      dur: 300n,
    });
    // Equal duration -> excluded
    const equalDur = makePass({
      sliceId: 103,
      passId: 103n,
      upid: 1,
      utid: 1,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 10_000n,
      dur: 1_000n,
    });
    // Nested siblings A [10_100, 10_400), grandchild B [10_150, 10_250),
    // overlapping sibling C [10_300, 10_600), grandchild D [10_350, 10_550), E [10_650, 10_900)
    const sibA = makePass({
      sliceId: 104,
      passId: 104n,
      upid: 1,
      utid: 1,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 10_100n,
      dur: 300n,
    });
    const grandB = makePass({
      sliceId: 105,
      passId: 105n,
      upid: 1,
      utid: 1,
      passKind: 'COMPOSE_PASS_APPLY',
      ts: 10_150n,
      dur: 100n,
    });
    const sibC = makePass({
      sliceId: 106,
      passId: 106n,
      upid: 1,
      utid: 1,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 10_300n,
      dur: 300n,
    });
    const grandD = makePass({
      sliceId: 107,
      passId: 107n,
      upid: 1,
      utid: 1,
      passKind: 'COMPOSE_PASS_DEACTIVATE',
      ts: 10_350n,
      dur: 200n,
    });
    const sibE = makePass({
      sliceId: 108,
      passId: 108n,
      upid: 1,
      utid: 1,
      passKind: 'COMPOSE_PASS_APPLY',
      ts: 10_650n,
      dur: 250n,
    });

    const nested = findNestedPassesForPass(outer, [
      outer,
      partialLeft,
      partialRight,
      equalDur,
      sibA,
      grandB,
      sibC,
      grandD,
      sibE,
    ]);
    expect(nested.map((p) => p.passId)).toEqual([104n, 106n, 108n]);
    expect(findEnclosingPass(grandB, [outer, sibA, grandB])?.passId).toBe(104n);
    expect(
      findEnclosingPass({...grandB, dur: 0n}, [outer, sibA]),
    ).toBeUndefined();
    // Equal-duration enclosing passes break ties by smaller sliceId
    expect(findEnclosingPass(sibA, [outer, equalDur])?.sliceId).toBe(100);

    // Root-level fallback when UI pass has no enclosing spans
    const emptyUiTree = buildUiTree({
      pass: outer,
      uiSpans: [],
      slotSnapshot: reconstructSlotTreeAt([], 20_000n),
      stateEvents: [],
      fillComposables: true,
      subtractOverhead: true,
      nestedPasses: [sibA, sibE],
    });
    expect(emptyUiTree.roots.map((r) => r.nestedPass?.passId)).toEqual([
      104n,
      108n,
    ]);

    // Synthetic spine recursion in buildRecomposeTree + mixed clock metadata (nestedPass lacks activeStartNs/realStartNs)
    const slotSnap = reconstructSlotTreeAt(
      [
        {
          sliceId: 1,
          ts: 100n,
          hostId: 1,
          compositeKeyHash: 11n,
          parentCompositeKeyHash: 0n,
          compositeKeyHash32: 11,
          groupKey: 8011,
          scopeId: 1,
          displayName: 'com.example.SpineParent (Test.kt:10)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
        {
          sliceId: 2,
          ts: 110n,
          hostId: 1,
          compositeKeyHash: 22n,
          parentCompositeKeyHash: 11n,
          compositeKeyHash32: 22,
          groupKey: 8022,
          scopeId: 2,
          displayName: 'com.example.SpineChild (Test.kt:20)',
          isFullSnapshotReset: false,
          removedSubtree: false,
          deactivatedSubtree: false,
          hostDisposed: false,
        },
      ],
      20_000n,
    );
    const outerRecomp = makePass({
      sliceId: 200,
      passId: 200n,
      upid: 1,
      utid: 1,
      passKind: 'COMPOSE_PASS_RECOMPOSE',
      ts: 10_000n,
      dur: 2_000n,
      listenerOverheadNs: 400n,
      pausedDurationNs: 400n,
      realDurationNs: 2_000n,
      realStartNs: 10_000n,
      activeStartNs: 2_000n,
    });
    const unalignedNested = makePass({
      sliceId: 201,
      passId: 201n,
      upid: 1,
      utid: 1,
      passKind: 'COMPOSE_PASS_DEACTIVATE',
      ts: 10_800n,
      dur: 300n,
      listenerOverheadNs: 50n,
      pausedDurationNs: 50n,
      realDurationNs: 300n,
      // Explicitly omit realStartNs and activeStartNs!
      realStartNs: undefined,
      activeStartNs: undefined,
    });
    const spineChildSpan: ComposeRecomposeSpanRow = {
      sliceId: 210,
      ts: 10_500n,
      dur: 1_000n,
      name: 'com.example.SpineChild (Test.kt:20)',
      passId: 200n,
      hostId: 1,
      compositeKeyHash: 22n,
      parentCompositeKeyHash: 11n,
      groupKey: 8022,
      isGroupless: false,
      status: 'GROUP_STATUS_RECOMPOSED',
      overheadNs: 200n,
      pausedDurationNs: 200n,
      realDurationNs: 1_000n,
      realStartNs: 10_500n,
      activeStartNs: 2_400n,
      dirty1: 0,
      dirty2: 0,
      invalidatingStateIds: [],
      incomingFlowSliceIds: [],
    };

    for (const subtractOverhead of [true, false]) {
      const mixedTree = buildRecomposeTree({
        pass: outerRecomp,
        spans: [spineChildSpan],
        slotSnapshot: slotSnap,
        linkedApplySpans: [],
        stateEvents: [],
        subtractOverhead,
        nestedPasses: [unalignedNested],
      });
      const spineNode = mixedTree.roots[0]!;
      const realChildNode = mixedTree.nodeById.get('recompose:210')!;
      const nestedNode = mixedTree.nodeById.get('nested-pass:1:201')!;

      expect(spineNode.label).toContain('SpineParent');
      expect(spineNode.isSynthetic).toBe(true);
      // Nested node recursed through synthetic SpineParent and attached under SpineChild!
      expect(nestedNode.parent).toBe(realChildNode);
      // Outer primary node kept exact clock alignment rather than falling back to legacy compaction!
      expect(realChildNode.ts).toBe(subtractOverhead ? 2_400n : 10_500n);
      expect(realChildNode.durNs).toBe(subtractOverhead ? 800n : 1_000n);
      // Nested node interpolated & clamped strictly inside realChildNode bounds
      expect(nestedNode.ts).toBeGreaterThanOrEqual(realChildNode.ts);
      expect(nestedNode.ts + nestedNode.durNs).toBeLessThanOrEqual(
        realChildNode.ts + realChildNode.durNs,
      );
      expect(nestedNode.xStartNorm).toBeGreaterThanOrEqual(
        realChildNode.xStartNorm,
      );
      expect(nestedNode.xStartNorm + nestedNode.xWidthNorm).toBeLessThanOrEqual(
        realChildNode.xStartNorm + realChildNode.xWidthNorm + 1e-9,
      );
    }
  });
});
