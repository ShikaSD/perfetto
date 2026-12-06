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

import m from 'mithril';
import {Time} from '../../base/time';
import type {Trace} from '../../public/trace';
import {Spinner} from '../../widgets/spinner';
import {EmptyState} from '../../widgets/empty_state';
import {SplitPanel} from '../../widgets/split_panel';
import {ComposeFlameChart} from './flamechart';
import {
  type ApplyCategorySummary,
  type ApplyOpCategory,
  type CallstackFrame,
  type ComposeApplyOpKind,
  type ComposeApplySpanRow,
  type ComposeClockStateSpan,
  type ComposeFrameGroup,
  type ComposePassRow,
  type ComposeStateEventRow,
  FRAME_BUDGET_120HZ_NS,
  type ProfilerSubview,
  type ProfilerTreeNode,
  type ProfilerTreeResult,
  type SlotTreeEvent,
  type StateWriteAttribution,
  type TraceDoFrameRow,
  applyOpColor,
  buildApplyTree,
  buildRecomposeTree,
  buildUiTree,
  cleanUiSliceLabel,
  computePickerScaleMaxNs,
  filterClockSpansForShard,
  findEnclosingPass,
  findNestedPassesForPass,
  formatApplyOpShortLabel,
  formatFlameBarLabel,
  formatNs,
  frameDisplayDur,
  groupPassesIntoFrames,
  isApplyPass,
  isRecomposePass,
  isUiPass,
  nestedPassDisplayLabel,
  passKindFamilyLabel,
  pickPassForFrame,
  reconstructSlotTreeAt,
  resolveComposableAncestry,
  resolveFrameBudgetNs,
  rowActiveDur,
  rowPausedDur,
  rowRealDur,
  splitNameAndLocation,
  uiSubtabLabels,
} from './model';
import {
  findPassForSelectedSlice,
  findUserVisibleComposableSlice,
  loadAllComposePasses,
  loadApplySpansForPass,
  loadClockStateSpansForRanges,
  loadRecomposeSpansForPass,
  loadSlotTreeEventsUpTo,
  loadStateEventsForPass,
  loadTraceDoFrames,
  loadUiSpansForPass,
  queryCallstackForSlice,
} from './sql_loader';

interface LoadedPassData {
  readonly pass: ComposePassRow;
  readonly linkedApplyPass?: ComposePassRow;
  readonly linkedApplyPasses?: ReadonlyArray<ComposePassRow>;
  readonly enclosingPass?: ComposePassRow;
  readonly slotSnapshot: ReturnType<typeof reconstructSlotTreeAt>;
  readonly postApplySlotSnapshot: ReturnType<typeof reconstructSlotTreeAt>;
  readonly recomposeSpans: Awaited<
    ReturnType<typeof loadRecomposeSpansForPass>
  >;
  readonly applySpans: ComposeApplySpanRow[];
  readonly uiSpans: Awaited<ReturnType<typeof loadUiSpansForPass>>;
  readonly stateEvents: ComposeStateEventRow[];
  readonly clockSpans?: ReadonlyArray<ComposeClockStateSpan>;
}

function safeDurNs(d: bigint): bigint {
  return d > 0n ? d : 0n;
}

function handleHorizontalWheel(e: WheelEvent): void {
  (e as unknown as {redraw?: boolean}).redraw = false;
  const el = e.currentTarget as HTMLElement;
  if (
    el.scrollWidth > el.clientWidth &&
    Math.abs(e.deltaY) >= Math.abs(e.deltaX) &&
    e.deltaY !== 0
  ) {
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    el.scrollLeft += dy;
    e.preventDefault();
  }
}

function synthesizeCombinedApplyPass(
  linkedPasses: ReadonlyArray<ComposePassRow>,
): ComposePassRow | undefined {
  if (linkedPasses.length === 0) return undefined;
  if (linkedPasses.length === 1) return linkedPasses[0]!;
  let minTs = linkedPasses[0]!.ts;
  let maxEnd = linkedPasses[0]!.ts + safeDurNs(linkedPasses[0]!.dur);
  let pausedSum = 0n;
  let cancelled = false;
  let allHaveReal = true;
  let allHaveActive = true;
  let minRealStart = 0n;
  let maxRealEnd = 0n;
  let minActiveStart = 0n;
  let maxActiveEnd = 0n;
  const names: string[] = [];
  for (let i = 0; i < linkedPasses.length; i++) {
    const p = linkedPasses[i]!;
    if (p.ts < minTs) minTs = p.ts;
    const end = p.ts + safeDurNs(p.dur);
    if (end > maxEnd) maxEnd = end;
    pausedSum += rowPausedDur(p);
    if (p.realStartNs !== undefined) {
      const rEnd = p.realStartNs + rowRealDur(p);
      if (i === 0 || p.realStartNs < minRealStart) minRealStart = p.realStartNs;
      if (i === 0 || rEnd > maxRealEnd) maxRealEnd = rEnd;
    } else {
      allHaveReal = false;
    }
    if (p.activeStartNs !== undefined) {
      const aEnd = p.activeStartNs + rowActiveDur(p);
      if (i === 0 || p.activeStartNs < minActiveStart) {
        minActiveStart = p.activeStartNs;
      }
      if (i === 0 || aEnd > maxActiveEnd) maxActiveEnd = aEnd;
    } else {
      allHaveActive = false;
    }
    if (p.cancelled) cancelled = true;
    if (p.name.length > 0 && !names.includes(p.name)) {
      names.push(p.name);
    }
  }
  const realDurationNs =
    allHaveReal && maxRealEnd >= minRealStart
      ? maxRealEnd - minRealStart
      : undefined;
  const activeSpan =
    allHaveActive && maxActiveEnd >= minActiveStart
      ? maxActiveEnd - minActiveStart
      : undefined;
  const combinedPaused =
    realDurationNs !== undefined &&
    activeSpan !== undefined &&
    realDurationNs >= activeSpan
      ? realDurationNs - activeSpan
      : pausedSum;
  const first = linkedPasses[0]!;
  const preferredAtrace =
    linkedPasses.find((p) => p.atraceName === 'Compose:applyChanges') ??
    linkedPasses.find((p) => p.atraceSliceId !== undefined) ??
    first;
  return {
    ...first,
    ts: minTs,
    dur: maxEnd > minTs ? maxEnd - minTs : 0n,
    name: names.length > 0 ? names.join(' + ') : first.name,
    cancelled,
    listenerOverheadNs: combinedPaused,
    pausedDurationNs: combinedPaused,
    realDurationNs,
    realStartNs: allHaveReal ? minRealStart : undefined,
    activeStartNs: allHaveActive ? minActiveStart : undefined,
    atraceSliceId: preferredAtrace.atraceSliceId,
    atraceTrackId: preferredAtrace.atraceTrackId,
    atraceName: preferredAtrace.atraceName,
  };
}

function applyKindsForEffectPhaseName(
  phaseName: string,
): ReadonlyArray<ComposeApplyOpKind> {
  switch (phaseName) {
    case 'Compose:onRemembered':
      return ['APPLY_OP_ON_REMEMBERED'];
    case 'Compose:onForgotten':
      return ['APPLY_OP_ON_FORGOTTEN'];
    case 'Compose:sideeffects':
      return ['APPLY_OP_SIDE_EFFECT', 'APPLY_OP_MODIFIER_SIDE_EFFECT'];
    case 'Compose:abandons':
      return ['APPLY_OP_ON_ABANDONED'];
    case 'Compose:unobserve':
      return ['APPLY_OP_DEACTIVATE_GROUP', 'APPLY_OP_REMOVE_GROUP'];
    default:
      return [];
  }
}

export class ComposeProfilerController {
  private passes: ComposePassRow[] = [];
  private doFrames: TraceDoFrameRow[] = [];
  private passesLoaded = false;
  private passesLoadPromise?: Promise<ComposePassRow[]>;
  private readonly frameGroupsByUpid = new Map<number, ComposeFrameGroup[]>();
  private readonly budgetNsByUpid = new Map<number, bigint>();
  private lastGroupedPassesRef?: ReadonlyArray<ComposePassRow>;
  private lastGroupedDoFramesRef?: ReadonlyArray<TraceDoFrameRow>;
  private lastGroupedPassesLen = -1;
  private lastGroupedDoFramesLen = -1;
  private showOutOfFrame = true;
  private readonly slotEventsByUpid = new Map<number, SlotTreeEvent[]>();

  private selectedPass?: ComposePassRow;
  private loadedData?: LoadedPassData;
  private cachedTree?: ProfilerTreeResult;
  private cachedClockSpans: ReadonlyArray<ComposeClockStateSpan> = [];
  private cachedEnclosingPass?: ComposePassRow;
  private isLoading = false;
  private loadSeq = 0;

  private subview: ProfilerSubview = 'recompose_stack';
  private fillComposablesUi = true;
  private fillComposablesApply = true;
  private subtractOverhead = true;
  private selectedNodeId?: string;
  private selectedWriteKey?: string;
  private applyListScopeNodeId?: string;
  private showAllApplyOps = false;
  private focusRequestSeq = 0;
  private focusRequestMode: 'scroll' | 'zoom' = 'scroll';
  private searchQuery = '';

  private readonly callstackCache = new Map<number, CallstackFrame[]>();
  private readonly loadingCallstacks = new Set<number>();
  private readonly expandedCallstacks = new Set<string>();
  private readonly expandedCategories = new Set<ApplyOpCategory>();

  private lastHandledSelectionKey?: string;
  private suppressSelectionSliceId?: number;

  constructor(private readonly trace: Trace) {}

  private rebuildFrameGroupsCache(): void {
    this.frameGroupsByUpid.clear();
    this.budgetNsByUpid.clear();
    this.lastGroupedPassesRef = this.passes;
    this.lastGroupedDoFramesRef = this.doFrames;
    this.lastGroupedPassesLen = this.passes.length;
    this.lastGroupedDoFramesLen = this.doFrames.length;
    const upids = new Set<number>();
    for (const p of this.passes) upids.add(p.upid);
    for (const upid of upids) {
      const groups = groupPassesIntoFrames(this.passes, this.doFrames, upid);
      this.frameGroupsByUpid.set(upid, groups);
      const procDoFrames = this.doFrames.filter((df) => df.upid === upid);
      this.budgetNsByUpid.set(upid, resolveFrameBudgetNs(groups, procDoFrames));
    }
  }

  private ensureFrameGroupsCache(): void {
    if (
      this.lastGroupedPassesRef !== this.passes ||
      this.lastGroupedDoFramesRef !== this.doFrames ||
      this.lastGroupedPassesLen !== this.passes.length ||
      this.lastGroupedDoFramesLen !== this.doFrames.length
    ) {
      this.rebuildFrameGroupsCache();
    }
  }

  getFrameGroupsForUpid(upid: number): ReadonlyArray<ComposeFrameGroup> {
    this.ensureFrameGroupsCache();
    return this.frameGroupsByUpid.get(upid) ?? [];
  }

  getBudgetNsForUpid(upid: number): bigint {
    this.ensureFrameGroupsCache();
    return this.budgetNsByUpid.get(upid) ?? FRAME_BUDGET_120HZ_NS;
  }

  async ensurePassesLoaded(): Promise<ComposePassRow[]> {
    if (this.passesLoaded) return this.passes;
    if (!this.passesLoadPromise) {
      this.passesLoadPromise = (async () => {
        try {
          this.passes = await loadAllComposePasses(this.trace.engine);
          const uniqueUpids = Array.from(
            new Set(this.passes.map((p) => p.upid)),
          );
          try {
            this.doFrames = await loadTraceDoFrames(
              this.trace.engine,
              uniqueUpids,
            );
          } catch {
            this.doFrames = [];
          }
          this.passesLoaded = true;
          this.rebuildFrameGroupsCache();
          return this.passes;
        } finally {
          this.passesLoadPromise = undefined;
        }
      })();
    }
    return this.passesLoadPromise;
  }

  getPasses(): ReadonlyArray<ComposePassRow> {
    return this.passes;
  }

  getSelectedPass(): ComposePassRow | undefined {
    return this.selectedPass;
  }

  async openDefaultPass(): Promise<void> {
    const all = await this.ensurePassesLoaded();
    if (all.length === 0) return;
    if (this.selectedPass === undefined) {
      const recomposePasses = all.filter((p) => isRecomposePass(p.passKind));
      const richCandidates = recomposePasses.filter(
        (p) => (p.invalidatedCount ?? 0) > 0 && (p.skippedCount ?? 0) > 0,
      );
      const pool = richCandidates.length > 0 ? richCandidates : recomposePasses;
      let best: ComposePassRow | undefined;
      if (pool.length > 0) {
        best = pool.reduce((a, b) => {
          const scoreA =
            (a.recomposedCount ?? 0) +
            (a.skippedCount ?? 0) +
            (a.addedCount ?? 0);
          const scoreB =
            (b.recomposedCount ?? 0) +
            (b.skippedCount ?? 0) +
            (b.addedCount ?? 0);
          if (scoreB !== scoreA) return scoreB > scoreA ? b : a;
          return safeDurNs(b.dur) > safeDurNs(a.dur) ? b : a;
        });
      }
      await this.selectPass(best ?? all[0]!);
    }
  }

  async syncFromSliceSelection(
    sliceId: number,
    expectedTrackIds?: ReadonlyArray<number>,
  ): Promise<boolean> {
    const cacheKey = `${expectedTrackIds?.join(',') ?? ''}:${sliceId}`;
    if (this.suppressSelectionSliceId === sliceId) {
      this.suppressSelectionSliceId = undefined;
      this.lastHandledSelectionKey = cacheKey;
      return this.selectedPass !== undefined;
    }
    this.suppressSelectionSliceId = undefined;
    if (
      this.lastHandledSelectionKey === cacheKey &&
      this.selectedPass !== undefined
    ) {
      return true;
    }
    await this.ensurePassesLoaded();
    const hit = await findPassForSelectedSlice(
      this.trace.engine,
      sliceId,
      expectedTrackIds,
      this.passes,
    );
    const matchedPass = hit.primaryPass ?? hit.pass;
    if (!matchedPass) {
      return false;
    }
    this.lastHandledSelectionKey = cacheKey;

    const fallbackSubview: ProfilerSubview | undefined =
      hit.stateWriteSliceId !== undefined ||
      hit.focusStateId !== undefined ||
      hit.focusDirectSliceId !== undefined
        ? isUiPass(matchedPass.passKind)
          ? 'ui_requests'
          : 'invalidating_writes'
        : undefined;

    await this.selectPass(matchedPass, hit.preferredSubview ?? fallbackSubview);

    if (this.cachedTree !== undefined) {
      if (
        hit.stateWriteSliceId !== undefined ||
        hit.focusDirectSliceId !== undefined ||
        hit.focusStateId !== undefined
      ) {
        const write =
          this.cachedTree.writes.find(
            (w) =>
              (hit.stateWriteSliceId !== undefined &&
                w.writeEvent?.sliceId === hit.stateWriteSliceId) ||
              (hit.focusDirectSliceId !== undefined &&
                w.writeEvent?.sliceId === hit.focusDirectSliceId),
          ) ??
          (hit.focusStateId !== undefined
            ? this.cachedTree.writes.find((w) => w.stateId === hit.focusStateId)
            : undefined);
        if (write) {
          this.selectedWriteKey = write.writeKey;
          if (write.regions.length > 0) {
            this.selectedNodeId = write.regions[0]!.nodeId;
          }
        }
      } else if (hit.focusApplyPhaseName !== undefined) {
        const targetKinds = new Set(
          applyKindsForEffectPhaseName(hit.focusApplyPhaseName),
        );
        const matchNode = this.cachedTree.allNodes.find(
          (n) => n.applyKind !== undefined && targetKinds.has(n.applyKind),
        );
        if (matchNode) {
          this.selectedNodeId = matchNode.id;
        }
        for (const cat of this.cachedTree.applyCategories) {
          if (cat.items.some((it) => targetKinds.has(it.kind))) {
            this.expandedCategories.add(cat.category);
          }
        }
      } else if (hit.focusComposableName !== undefined) {
        const targetClean = cleanUiSliceLabel(hit.focusComposableName);
        const targetShort = formatFlameBarLabel(hit.focusComposableName);
        const cStart = hit.focusComposableTs ?? 0n;
        const cEnd =
          cStart +
          (hit.focusComposableDur !== undefined && hit.focusComposableDur > 0n
            ? hit.focusComposableDur
            : 0n);

        let bestNode: ProfilerTreeNode | undefined;
        let bestScore = -1;
        for (const n of this.cachedTree.allNodes) {
          if (n.nestedPass !== undefined) continue;
          const nClean = cleanUiSliceLabel(n.label);
          const nShort = formatFlameBarLabel(n.label);
          let score = 0;
          if (nClean === targetClean || n.label === hit.focusComposableName) {
            score += 100;
          } else if (nShort === targetShort) {
            score += 80;
          } else if (
            targetShort.length > 0 &&
            (n.label.includes(targetShort) || targetClean.includes(nShort))
          ) {
            score += 40;
          } else {
            continue;
          }
          if (hit.focusComposableTs !== undefined) {
            const nEnd = n.ts + safeDurNs(n.durNs);
            if (n.ts <= cEnd + 50_000n && nEnd + 50_000n >= cStart) {
              score += 50;
            }
          }
          if (score > bestScore) {
            bestScore = score;
            bestNode = n;
          }
        }
        if (bestNode) {
          this.selectedNodeId = bestNode.id;
        }
      } else if (hit.selectedNodeSliceId !== undefined) {
        const node = this.cachedTree.allNodes.find(
          (n) => n.sliceId === hit.selectedNodeSliceId,
        );
        if (node) {
          this.selectedNodeId = node.id;
        }
      }
    }
    m.redraw();
    return true;
  }

  async selectPass(
    pass: ComposePassRow,
    forcedSubview?: ProfilerSubview,
    options?: {
      readonly navigateTimeline?: boolean;
    },
  ): Promise<void> {
    const alreadyLoaded =
      this.selectedPass !== undefined &&
      this.selectedPass.upid === pass.upid &&
      this.selectedPass.passId === pass.passId &&
      this.loadedData !== undefined &&
      !this.isLoading;
    const seq = ++this.loadSeq;
    const prevPassKind = this.selectedPass?.passKind;
    this.selectedPass = pass;
    this.selectedNodeId = undefined;
    this.selectedWriteKey = undefined;
    this.applyListScopeNodeId = undefined;
    this.showAllApplyOps = false;
    this.expandedCallstacks.clear();

    if (forcedSubview !== undefined) {
      this.subview = forcedSubview;
    } else if (
      prevPassKind === undefined ||
      passKindFamilyLabel(prevPassKind) !== passKindFamilyLabel(pass.passKind)
    ) {
      if (isRecomposePass(pass.passKind)) this.subview = 'recompose_stack';
      else if (isApplyPass(pass.passKind)) this.subview = 'apply_effects';
      else this.subview = 'ui_tree';
    }

    if (options?.navigateTimeline) {
      const targetSliceId = pass.atraceSliceId ?? pass.sliceId;
      this.jumpToTimelineSliceWithSuppress(targetSliceId, pass.ts);
    } else {
      this.suppressSelectionSliceId = undefined;
    }

    if (alreadyLoaded) {
      this.rebuildTree();
      m.redraw();
      return;
    }

    this.isLoading = true;
    m.redraw();

    let slotEvents = this.slotEventsByUpid.get(pass.upid);
    if (!slotEvents) {
      const maxTs = this.passes.reduce(
        (acc, p) => {
          if (p.upid !== pass.upid) return acc;
          const end = p.ts + safeDurNs(p.dur);
          return end > acc ? end : acc;
        },
        pass.ts + safeDurNs(pass.dur),
      );
      slotEvents = await loadSlotTreeEventsUpTo(
        this.trace.engine,
        maxTs,
        pass.upid,
      );
      this.slotEventsByUpid.set(pass.upid, slotEvents);
    }

    const passEnd = pass.ts + safeDurNs(pass.dur);
    const slotSnapshot = reconstructSlotTreeAt(slotEvents, passEnd);

    const linkedApplyPasses = isRecomposePass(pass.passKind)
      ? this.passes.filter(
          (p) =>
            isApplyPass(p.passKind) &&
            p.upid === pass.upid &&
            p.recomposePassId === pass.passId,
        )
      : [];
    const linkedApplyPass = synthesizeCombinedApplyPass(linkedApplyPasses);

    const clockRanges: Array<{startTs: bigint; endTs: bigint}> = [
      {
        startTs: pass.ts > 50_000n ? pass.ts - 50_000n : 0n,
        endTs: passEnd + 50_000n,
      },
    ];
    if (linkedApplyPass !== undefined) {
      clockRanges.push({
        startTs:
          linkedApplyPass.ts > 50_000n ? linkedApplyPass.ts - 50_000n : 0n,
        endTs: linkedApplyPass.ts + safeDurNs(linkedApplyPass.dur) + 50_000n,
      });
    }

    const [
      recomposeSpans,
      applySpans,
      uiSpans,
      stateEvents,
      initialClockSpans,
    ] = await Promise.all([
      isRecomposePass(pass.passKind)
        ? loadRecomposeSpansForPass(this.trace.engine, pass.passId, pass.upid)
        : Promise.resolve([]),
      isApplyPass(pass.passKind)
        ? loadApplySpansForPass(
            this.trace.engine,
            pass.passId,
            false,
            pass.upid,
          )
        : isRecomposePass(pass.passKind)
          ? loadApplySpansForPass(
              this.trace.engine,
              pass.passId,
              true,
              pass.upid,
            )
          : Promise.resolve([]),
      isUiPass(pass.passKind)
        ? loadUiSpansForPass(this.trace.engine, pass.passId, pass.upid)
        : Promise.resolve([]),
      loadStateEventsForPass(this.trace.engine, pass),
      loadClockStateSpansForRanges(this.trace.engine, pass.upid, clockRanges),
    ]);

    if (seq !== this.loadSeq) return;

    const spanBounds = (
      rows: ReadonlyArray<{readonly ts: bigint; readonly dur: bigint}>,
    ): {startTs: bigint; endTs: bigint} | undefined => {
      if (rows.length === 0) return undefined;
      let minTs = rows[0]!.ts;
      let maxEnd = rows[0]!.ts + safeDurNs(rows[0]!.dur);
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i]!;
        if (r.ts < minTs) minTs = r.ts;
        const end = r.ts + safeDurNs(r.dur);
        if (end > maxEnd) maxEnd = end;
      }
      return {startTs: minTs, endTs: maxEnd};
    };

    const isCovered = (
      startTs: bigint,
      endTs: bigint,
      ranges: ReadonlyArray<{readonly startTs: bigint; readonly endTs: bigint}>,
    ): boolean => {
      const sorted = ranges
        .filter((r) => r.endTs > r.startTs)
        .slice()
        .sort((a, b) =>
          a.startTs < b.startTs ? -1 : a.startTs > b.startTs ? 1 : 0,
        );
      let curStart = startTs;
      for (const r of sorted) {
        if (r.endTs <= curStart) continue;
        if (r.startTs > curStart) return false;
        if (r.endTs >= endTs) return true;
        curStart = r.endTs;
      }
      return curStart >= endTs;
    };

    const extraClockRanges: Array<{startTs: bigint; endTs: bigint}> = [];
    const candidateBounds: Array<{startTs: bigint; endTs: bigint}> = [];
    const applyBounds = spanBounds(applySpans);
    if (applyBounds) candidateBounds.push(applyBounds);
    if (pass.dur <= 0n) {
      const recBounds = spanBounds(recomposeSpans);
      if (recBounds) candidateBounds.push(recBounds);
      const uiBounds = spanBounds(uiSpans);
      if (uiBounds) candidateBounds.push(uiBounds);
    }
    for (const b of candidateBounds) {
      if (!isCovered(b.startTs, b.endTs, clockRanges)) {
        extraClockRanges.push({
          startTs: b.startTs > 50_000n ? b.startTs - 50_000n : 0n,
          endTs: b.endTs + 50_000n,
        });
      }
    }

    let clockSpans = initialClockSpans;
    if (extraClockRanges.length > 0) {
      const extraSpans = await loadClockStateSpansForRanges(
        this.trace.engine,
        pass.upid,
        extraClockRanges,
      );
      if (seq !== this.loadSeq) return;
      if (extraSpans.length > 0) {
        const byId = new Map<number, ComposeClockStateSpan>();
        for (const s of initialClockSpans) byId.set(s.sliceId, s);
        for (const s of extraSpans) byId.set(s.sliceId, s);
        clockSpans = Array.from(byId.values()).sort((a, b) =>
          a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.sliceId - b.sliceId,
        );
      }
    }

    let maxApplyEnd = passEnd;
    if (linkedApplyPass !== undefined) {
      const linkedEnd = linkedApplyPass.ts + safeDurNs(linkedApplyPass.dur);
      if (linkedEnd > maxApplyEnd) maxApplyEnd = linkedEnd;
    }
    for (const op of applySpans) {
      const opEnd = op.ts + safeDurNs(op.dur);
      if (opEnd > maxApplyEnd) maxApplyEnd = opEnd;
    }
    const postApplySlotSnapshot =
      maxApplyEnd > passEnd
        ? reconstructSlotTreeAt(slotEvents, maxApplyEnd)
        : slotSnapshot;

    const enclosingPass = findEnclosingPass(pass, this.passes);

    this.loadedData = {
      pass,
      linkedApplyPass,
      linkedApplyPasses,
      enclosingPass,
      slotSnapshot,
      postApplySlotSnapshot,
      recomposeSpans,
      applySpans,
      uiSpans,
      stateEvents,
      clockSpans,
    };
    this.rebuildTree();
    this.isLoading = false;
    m.redraw();
  }

  private rebuildTree(): void {
    if (!this.loadedData) {
      this.cachedTree = undefined;
      this.cachedClockSpans = [];
      this.cachedEnclosingPass = undefined;
      return;
    }
    const d = this.loadedData;
    this.cachedEnclosingPass =
      'enclosingPass' in d
        ? d.enclosingPass
        : findEnclosingPass(d.pass, this.passes);
    const preferredTrackName =
      (this.subview === 'apply_effects' || isApplyPass(d.pass.passKind)
        ? d.applySpans[0]?.trackName
        : isRecomposePass(d.pass.passKind)
          ? d.recomposeSpans[0]?.trackName
          : d.uiSpans[0]?.trackName) ??
      d.recomposeSpans.find((s) => Boolean(s.trackName))?.trackName ??
      d.applySpans.find((s) => Boolean(s.trackName))?.trackName ??
      d.uiSpans.find((s) => Boolean(s.trackName))?.trackName;
    this.cachedClockSpans = filterClockSpansForShard(
      d.clockSpans ?? [],
      preferredTrackName,
    );
    if (this.subview === 'apply_effects') {
      const passForApply = d.linkedApplyPass ?? d.pass;
      const constituentApplyPasses =
        d.linkedApplyPasses ??
        (d.linkedApplyPass !== undefined
          ? this.passes.filter(
              (p) =>
                isApplyPass(p.passKind) &&
                p.upid === d.pass.upid &&
                p.recomposePassId === d.pass.passId,
            )
          : []);
      let nestedPasses: ComposePassRow[];
      if (constituentApplyPasses.length > 0) {
        const constituentKeys = new Set(
          constituentApplyPasses.map((p) => `${p.upid}:${p.passId.toString()}`),
        );
        const candidatePasses = this.passes.filter(
          (p) => !constituentKeys.has(`${p.upid}:${p.passId.toString()}`),
        );
        const seenNested = new Map<string, ComposePassRow>();
        for (const lp of constituentApplyPasses) {
          for (const np of findNestedPassesForPass(lp, candidatePasses)) {
            seenNested.set(`${np.upid}:${np.passId.toString()}`, np);
          }
        }
        nestedPasses = Array.from(seenNested.values()).sort((a, b) =>
          a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.sliceId - b.sliceId,
        );
      } else {
        nestedPasses = findNestedPassesForPass(passForApply, this.passes);
      }
      this.cachedTree = buildApplyTree({
        pass: passForApply,
        applySpans: d.applySpans,
        slotSnapshot: d.postApplySlotSnapshot,
        fillComposables: this.fillComposablesApply,
        subtractOverhead: this.subtractOverhead,
        nestedPasses,
      });
    } else if (isRecomposePass(d.pass.passKind)) {
      const nestedPasses = findNestedPassesForPass(d.pass, this.passes);
      this.cachedTree = buildRecomposeTree({
        pass: d.pass,
        spans: d.recomposeSpans,
        slotSnapshot: d.slotSnapshot,
        applySlotSnapshot: d.postApplySlotSnapshot,
        linkedApplySpans: d.applySpans,
        stateEvents: d.stateEvents,
        subtractOverhead: this.subtractOverhead,
        nestedPasses,
      });
    } else if (isApplyPass(d.pass.passKind)) {
      const nestedPasses = findNestedPassesForPass(d.pass, this.passes);
      this.cachedTree = buildApplyTree({
        pass: d.pass,
        applySpans: d.applySpans,
        slotSnapshot: d.postApplySlotSnapshot,
        fillComposables: this.fillComposablesApply,
        subtractOverhead: this.subtractOverhead,
        nestedPasses,
      });
    } else {
      const nestedPasses = findNestedPassesForPass(d.pass, this.passes);
      this.cachedTree = buildUiTree({
        pass: d.pass,
        uiSpans: d.uiSpans,
        slotSnapshot: d.slotSnapshot,
        stateEvents: d.stateEvents,
        fillComposables: this.fillComposablesUi,
        subtractOverhead: this.subtractOverhead,
        nestedPasses,
      });
    }

    if (
      this.cachedTree.writes.length > 0 &&
      (this.selectedWriteKey === undefined ||
        this.selectedWriteKey.length === 0)
    ) {
      this.selectedWriteKey = this.cachedTree.writes[0]!.writeKey;
    }
    if (
      this.cachedTree.allNodes.length > 0 &&
      (this.selectedNodeId === undefined || this.selectedNodeId.length === 0)
    ) {
      // Default to first invalidated root or root node
      const defaultNode =
        this.cachedTree.allNodes.find((n) => n.isInvalidationRoot) ??
        this.cachedTree.roots[0];
      this.selectedNodeId = defaultNode?.id;
    }
  }

  private setSubview(next: ProfilerSubview): void {
    if (this.subview === next) return;
    this.subview = next;
    this.selectedNodeId = undefined;
    this.applyListScopeNodeId = undefined;
    this.showAllApplyOps = false;
    this.rebuildTree();
    m.redraw();
  }

  private toggleFillComposables(): void {
    if (!this.selectedPass) return;
    if (
      this.subview === 'apply_effects' ||
      isApplyPass(this.selectedPass.passKind)
    ) {
      this.fillComposablesApply = !this.fillComposablesApply;
    } else {
      this.fillComposablesUi = !this.fillComposablesUi;
    }
    this.selectedNodeId = undefined;
    this.applyListScopeNodeId = undefined;
    this.showAllApplyOps = false;
    this.rebuildTree();
    m.redraw();
  }

  private toggleOverheadSubtraction(): void {
    this.subtractOverhead = !this.subtractOverhead;
    this.rebuildTree();
    m.redraw();
  }

  private jumpToTimelineSlice(sliceId: number, ts?: bigint): void {
    if (ts !== undefined) {
      this.trace.timeline.panIntoView(Time.fromRaw(ts), {align: 'center'});
    }
    this.trace.selection.selectSqlEvent('slice', sliceId, {
      scrollToSelection: true,
      switchToCurrentSelectionTab: false,
    });
  }

  private jumpToTimelineSliceWithSuppress(sliceId: number, ts?: bigint): void {
    const curSel = this.trace.selection?.selection as
      {readonly kind?: string; readonly eventId?: number} | undefined;
    const alreadyOnTimeline =
      curSel?.kind === 'track_event' && curSel.eventId === sliceId;
    this.suppressSelectionSliceId = alreadyOnTimeline ? undefined : sliceId;
    this.jumpToTimelineSlice(sliceId, ts);
  }

  private async jumpToComposableSlice(
    pass: ComposePassRow,
    node: ProfilerTreeNode,
  ): Promise<void> {
    const hit = await findUserVisibleComposableSlice(
      this.trace.engine,
      pass,
      node.label,
      node.traceTs,
      node.realDurNs,
    );
    if (hit) {
      this.jumpToTimelineSlice(hit.sliceId, hit.ts);
    } else {
      const fallbackId = pass.atraceSliceId ?? pass.sliceId;
      this.jumpToTimelineSlice(fallbackId, pass.ts);
    }
  }

  private renderPausedSubline(node: ProfilerTreeNode): m.Children {
    if (node.pausedDurNs <= 0n) return null;
    return m(
      '.cp-kv__muted',
      this.subtractOverhead
        ? `real ${formatNs(node.realDurNs)} · paused ${formatNs(node.pausedDurNs)}`
        : `active ${formatNs(node.activeDurNs)} · paused ${formatNs(node.pausedDurNs)}`,
    );
  }

  private toggleCallstack(key: string, sliceId: number): void {
    if (this.expandedCallstacks.has(key)) {
      this.expandedCallstacks.delete(key);
      m.redraw();
      return;
    }
    this.expandedCallstacks.add(key);
    if (
      !this.callstackCache.has(sliceId) &&
      !this.loadingCallstacks.has(sliceId)
    ) {
      this.loadingCallstacks.add(sliceId);
      queryCallstackForSlice(this.trace.engine, sliceId)
        .then((frames) => {
          this.callstackCache.set(sliceId, frames);
        })
        .catch(() => {
          this.callstackCache.set(sliceId, []);
        })
        .finally(() => {
          this.loadingCallstacks.delete(sliceId);
          m.redraw();
        });
    }
    m.redraw();
  }

  private openNestedPass(targetPass: ComposePassRow): void {
    const defaultSub: ProfilerSubview = isRecomposePass(targetPass.passKind)
      ? 'recompose_stack'
      : isApplyPass(targetPass.passKind)
        ? 'apply_effects'
        : 'ui_tree';
    void this.selectPass(targetPass, defaultSub, {navigateTimeline: true});
  }

  private async selectFrameGroup(group: ComposeFrameGroup): Promise<void> {
    const targetPass = pickPassForFrame(
      group,
      this.selectedPass?.passKind,
      this.subtractOverhead,
    );
    await this.selectPass(targetPass, undefined, {navigateTimeline: true});
  }

  render(): m.Children {
    if (this.isLoading) {
      return m(
        '.cp-panel.cp-panel--loading',
        m(Spinner, {easing: true}),
        m('span', ' Loading Compose Profiler data…'),
      );
    }

    if (!this.selectedPass || !this.loadedData || !this.cachedTree) {
      return m(
        EmptyState,
        {
          fillHeight: true,
          title: 'No Compose Profiler pass selected',
        },
        'Select a Compose pass slice or State write event on the timeline, or pick a pass if available.',
      );
    }

    const pass = this.selectedPass;
    const tree = this.cachedTree;
    const allGroups = this.getFrameGroupsForUpid(pass.upid);
    const activeGroup =
      allGroups.find((g) =>
        g.passes.some((p) => p.upid === pass.upid && p.passId === pass.passId),
      ) ?? groupPassesIntoFrames([pass], this.doFrames, pass.upid)[0]!;
    const renderedGroups = allGroups.filter((g) => g.kind === 'frame');
    const totalRenderedFrames =
      renderedGroups.length > 0
        ? renderedGroups.length
        : activeGroup.kind === 'frame'
          ? 1
          : 0;
    const outOfFrameCount = allGroups.reduce(
      (acc, g) => acc + (g.kind === 'out_of_frame' ? 1 : 0),
      0,
    );
    const effectiveShowOutOfFrame =
      this.showOutOfFrame || totalRenderedFrames === 0;
    const visibleGroups = effectiveShowOutOfFrame
      ? allGroups
      : allGroups.filter((g) => g.kind === 'frame');
    const budgetNs = this.getBudgetNsForUpid(pass.upid);

    const selectedNode =
      this.selectedNodeId !== undefined && this.selectedNodeId.length > 0
        ? tree.nodeById.get(this.selectedNodeId)
        : undefined;

    const showFillToggle =
      this.subview === 'apply_effects' ||
      isApplyPass(pass.passKind) ||
      isUiPass(pass.passKind);
    const fillChecked =
      this.subview === 'apply_effects' || isApplyPass(pass.passKind)
        ? this.fillComposablesApply
        : this.fillComposablesUi;

    const compactRows = isUiPass(pass.passKind) && this.fillComposablesUi;

    return m(
      '.cp-panel',
      this.renderHeader(
        pass,
        tree,
        activeGroup,
        visibleGroups,
        budgetNs,
        selectedNode,
        showFillToggle,
        fillChecked,
      ),
      this.renderFrameBar(
        pass,
        activeGroup,
        totalRenderedFrames,
        outOfFrameCount,
      ),
      m(SplitPanel, {
        direction: 'horizontal',
        initialSplit: {percent: 65},
        minSize: 260,
        className: 'cp-body',
        firstPanel: m(ComposeFlameChart, {
          tree,
          passKind: pass.passKind,
          subview: this.subview,
          compactRows,
          subtractOverhead: this.subtractOverhead,
          clockSpans: this.cachedClockSpans,
          selectedNodeId: this.selectedNodeId,
          selectedWriteKey: this.selectedWriteKey,
          searchQuery: this.searchQuery,
          focusRequestSeq: this.focusRequestSeq,
          focusRequestMode: this.focusRequestMode,
          onSelectNode: (node) => {
            this.selectedNodeId = node.id;
            if (this.subview === 'apply_effects') {
              this.applyListScopeNodeId = undefined;
              this.showAllApplyOps = false;
            }
            m.redraw();
          },
          onOpenNestedPass: (np) => this.openNestedPass(np),
          onSearchChange: (q) => {
            this.searchQuery = q;
            m.redraw();
          },
        }),
        secondPanel: m(
          '.cp-side',
          this.renderInspector(pass, this.loadedData, tree, selectedNode),
        ),
      }),
    );
  }

  private renderHeader(
    pass: ComposePassRow,
    tree: ProfilerTreeResult,
    activeGroup: ComposeFrameGroup,
    visibleGroups: ReadonlyArray<ComposeFrameGroup>,
    budgetNs: bigint,
    selectedNode: ProfilerTreeNode | undefined,
    showFillToggle: boolean,
    fillChecked: boolean,
  ): m.Children {
    const familyLabel = passKindFamilyLabel(pass.passKind);
    const passDisplayName =
      pass.atraceName ?? (pass.name.length > 0 ? pass.name : familyLabel);
    const titleSubject =
      pass.atraceName !== undefined
        ? pass.atraceName
        : this.subview === 'recompose_stack' && selectedNode !== undefined
          ? selectedNode.sourceLocation !== undefined &&
            selectedNode.sourceLocation.length > 0
            ? `${selectedNode.label} (${selectedNode.sourceLocation})`
            : selectedNode.label
          : passDisplayName;

    const activeVisibleIdx = visibleGroups.findIndex(
      (g) => g.id === activeGroup.id,
    );
    let prevGroup: ComposeFrameGroup | undefined;
    let nextGroup: ComposeFrameGroup | undefined;
    if (activeVisibleIdx >= 0) {
      prevGroup =
        activeVisibleIdx > 0 ? visibleGroups[activeVisibleIdx - 1] : undefined;
      nextGroup =
        activeVisibleIdx < visibleGroups.length - 1
          ? visibleGroups[activeVisibleIdx + 1]
          : undefined;
    } else {
      for (const g of visibleGroups) {
        if (g.overallIndex < activeGroup.overallIndex) {
          prevGroup = g;
        } else if (g.overallIndex > activeGroup.overallIndex) {
          nextGroup = g;
          break;
        }
      }
    }

    const scaleMaxNs = computePickerScaleMaxNs(
      visibleGroups,
      this.subtractOverhead,
      budgetNs,
    );
    const budgetRatio = Math.min(
      1,
      Number(budgetNs) / Math.max(1, Number(scaleMaxNs)),
    );
    const activeFrameDur = frameDisplayDur(activeGroup, this.subtractOverhead);
    const isOverBudget =
      activeGroup.kind === 'frame' &&
      (activeGroup.isAppJank || activeFrameDur > budgetNs);

    const headerTitleTipParts: string[] = [activeGroup.label];
    if (activeGroup.vsyncToken !== undefined) {
      headerTitleTipParts[0] = `${activeGroup.label} (#${activeGroup.vsyncToken})`;
    }
    if (activeGroup.doFrameDurNs !== undefined) {
      headerTitleTipParts.push(`doFrame ${formatNs(activeGroup.doFrameDurNs)}`);
    }
    if (activeGroup.kind === 'out_of_frame') {
      headerTitleTipParts.push('Out-of-frame');
    }

    const pickerDurTipParts: string[] = [
      `Frame active: ${formatNs(activeGroup.totalActiveDurNs)}`,
      `Real: ${formatNs(activeGroup.totalRealDurNs)}`,
      `Paused: ${formatNs(activeGroup.totalPausedDurNs)}`,
    ];
    if (activeGroup.doFrameDurNs !== undefined) {
      pickerDurTipParts.push(`doFrame: ${formatNs(activeGroup.doFrameDurNs)}`);
    }
    pickerDurTipParts.push(`Budget: ${formatNs(budgetNs)}`);
    pickerDurTipParts.push(
      `Active phase (${familyLabel}): ${formatNs(tree.adjustedTotalDurNs)}`,
    );

    const hzLabel =
      budgetNs >= 16_000_000n && budgetNs <= 17_000_000n
        ? '60 Hz'
        : budgetNs >= 10_500_000n && budgetNs <= 11_500_000n
          ? '90 Hz'
          : budgetNs >= 8_000_000n && budgetNs <= 8_600_000n
            ? '120 Hz'
            : undefined;
    const budgetTip = `Frame budget (${formatNs(budgetNs)}${hzLabel ? ` / ${hzLabel}` : ''})`;

    const formatBarTooltip = (g: ComposeFrameGroup, dur: bigint): string => {
      const tokenPart = g.vsyncToken !== undefined ? ` (#${g.vsyncToken})` : '';
      const oofPart = g.kind === 'out_of_frame' ? ' (out-of-frame)' : '';
      const lines: string[] = [
        `${g.label}${tokenPart}${oofPart} — ${formatNs(dur)}`,
      ];
      const metaParts: string[] = [];
      if (g.doFrameDurNs !== undefined) {
        metaParts.push(`doFrame: ${formatNs(g.doFrameDurNs)}`);
      }
      if (g.kind === 'frame') {
        metaParts.push(`Budget: ${formatNs(g.expectedBudgetNs ?? budgetNs)}`);
      }
      if (g.isAnyJank && g.jankType !== undefined) {
        metaParts.push(g.jankType);
      }
      if (metaParts.length > 0) {
        lines.push(metaParts.join(' · '));
      }
      for (const s of g.phaseSummaries) {
        const sDur = this.subtractOverhead ? s.activeDurNs : s.realDurNs;
        const countSuffix = s.passes.length > 1 ? ` (×${s.passes.length})` : '';
        lines.push(`  ${s.familyLabel}${countSuffix}: ${formatNs(sDur)}`);
      }
      return lines.join('\n');
    };

    const centerSelectedBar = (dom: Element) => {
      const vp = dom as HTMLElement;
      if (vp.clientWidth <= 0) return;
      const key = `${activeGroup.id}:${visibleGroups.length}`;
      if (vp.dataset.lastSelGroupId === key) return;
      vp.dataset.lastSelGroupId = key;
      const selBar = vp.querySelector?.('i.sel') as HTMLElement | null;
      if (selBar) {
        const targetLeft =
          selBar.offsetLeft + selBar.offsetWidth * 0.5 - vp.clientWidth * 0.5;
        vp.scrollLeft = Math.max(0, targetLeft);
      }
    };

    const countText =
      activeVisibleIdx >= 0
        ? `${activeVisibleIdx + 1} / ${visibleGroups.length}`
        : activeGroup.kind === 'out_of_frame'
          ? `OOF / ${visibleGroups.length}`
          : `— / ${visibleGroups.length}`;

    return m(
      '.cp-header',
      m(
        '.cp-header__title',
        {title: headerTitleTipParts.join(' · ')},
        activeGroup.label,
      ),
      m('.cp-header__sub', {title: titleSubject}, `• ${titleSubject}`),
      pass.cancelled && m('.cp-header__cancelled', 'CANCELLED'),
      m('.cp-header__spacer'),
      showFillToggle &&
        m(
          'label.cp-toggle',
          {
            onclick: () => this.toggleFillComposables(),
            title:
              'Join Compose:SlotTree to insert declaring @Composable frames',
          },
          m(
            `.cp-toggle__track${fillChecked ? '.cp-toggle__track--on' : ''}`,
            m('i'),
          ),
          m('span', 'Fill in composables'),
        ),
      m(
        `label.cp-overhead-chip${this.subtractOverhead ? '.cp-overhead-chip--active' : ''}`,
        {
          onclick: () => this.toggleOverheadSubtraction(),
          title:
            'Excludes paused profiler overhead (state/stacktrace capture and trace emission) from slice tree geometry and durations',
        },
        this.subtractOverhead && tree.totalPausedDurNs > 0n
          ? `Filter overhead (-${formatNs(tree.totalPausedDurNs)})`
          : 'Filter overhead',
      ),
      this.renderSubtabs(pass),
      m(
        '.cp-picker',
        m(
          `.cp-picker__dur${isOverBudget ? '.cp-picker__dur--over' : ''}`,
          {
            title: pickerDurTipParts.join(' · '),
          },
          formatNs(activeFrameDur),
        ),
        m(
          'button.cp-picker__arrow',
          {
            disabled: prevGroup === undefined,
            onclick: () => {
              if (prevGroup !== undefined) {
                void this.selectFrameGroup(prevGroup);
              }
            },
            title: 'Previous frame',
          },
          '←',
        ),
        m(
          '.cp-picker__bars-viewport',
          {
            oncreate: (vnode: m.VnodeDOM) => centerSelectedBar(vnode.dom),
            onupdate: (vnode: m.VnodeDOM) => centerSelectedBar(vnode.dom),
            onwheel: handleHorizontalWheel,
          },
          m(
            '.cp-picker__bars',
            {title: budgetNs <= scaleMaxNs ? budgetTip : undefined},
            visibleGroups.map((g) => {
              const dur = frameDisplayDur(g, this.subtractOverhead);
              const clampedDur = dur > scaleMaxNs ? scaleMaxNs : dur;
              const h = Math.max(
                3,
                Math.round(
                  (22 * Number(clampedDur)) / Math.max(1, Number(scaleMaxNs)),
                ),
              );
              const isSel = g.id === activeGroup.id;
              const isClamped = dur > scaleMaxNs;
              let kindCls = '';
              if (g.kind === 'out_of_frame') {
                kindCls = 'oof';
              } else {
                const over = g.isAppJank || dur > budgetNs;
                const long = !over && dur * 2n >= budgetNs;
                kindCls = over ? 'over' : long ? 'long' : '';
              }
              const cls = [
                kindCls,
                isSel ? 'sel' : '',
                isClamped ? 'clamped' : '',
              ]
                .filter(Boolean)
                .join(' ');
              return m('i', {
                class: cls,
                style: {height: `${h}px`},
                title: formatBarTooltip(g, dur),
                onclick: () => void this.selectFrameGroup(g),
              });
            }),
            budgetNs <= scaleMaxNs &&
              m('.cp-picker__budget', {
                style: {bottom: `${2 + Math.round(22 * budgetRatio)}px`},
              }),
          ),
        ),
        m(
          'button.cp-picker__arrow',
          {
            disabled: nextGroup === undefined,
            onclick: () => {
              if (nextGroup !== undefined) {
                void this.selectFrameGroup(nextGroup);
              }
            },
            title: 'Next frame',
          },
          '→',
        ),
        m('.cp-picker__count', countText),
      ),
    );
  }

  private renderFrameBar(
    pass: ComposePassRow,
    activeGroup: ComposeFrameGroup,
    totalRenderedFrames: number,
    outOfFrameCount: number,
  ): m.Children {
    const totalByLabel = new Map<string, number>();
    for (const p of activeGroup.passes) {
      const lbl = passKindFamilyLabel(p.passKind);
      totalByLabel.set(lbl, (totalByLabel.get(lbl) ?? 0) + 1);
    }
    const seenByLabel = new Map<string, number>();
    const activeFamily = passKindFamilyLabel(pass.passKind);
    const enclosingPass =
      this.loadedData?.pass === pass
        ? this.cachedEnclosingPass
        : findEnclosingPass(pass, this.passes);
    const enclosingLabel =
      enclosingPass !== undefined
        ? nestedPassDisplayLabel(enclosingPass)
        : undefined;
    const enclosingDur =
      enclosingPass !== undefined
        ? this.subtractOverhead
          ? rowActiveDur(enclosingPass)
          : rowRealDur(enclosingPass)
        : 0n;

    return m(
      '.cp-frame-bar',
      m(
        '.cp-frame-bar__meta',
        activeGroup.kind === 'frame'
          ? [
              m(
                'span.cp-frame-bar__label',
                `Frame ${activeGroup.frameNumber ?? 1}/${totalRenderedFrames}`,
              ),
              activeGroup.vsyncToken !== undefined &&
                m('span.cp-frame-bar__muted', `#${activeGroup.vsyncToken}`),
              activeGroup.doFrameDurNs !== undefined &&
                m(
                  'span.cp-frame-bar__muted',
                  `doFrame ${formatNs(activeGroup.doFrameDurNs)}`,
                ),
            ]
          : [
              m('span.cp-frame-bar__label', activeGroup.label),
              m('span.cp-frame-bar__oof-pill', 'Out-of-frame'),
            ],
        activeGroup.isAppJank
          ? m(
              'span.cp-frame-bar__jank.cp-frame-bar__jank--app',
              activeGroup.jankType && activeGroup.jankType.length > 0
                ? activeGroup.jankType
                : 'Jank',
            )
          : activeGroup.isAnyJank &&
              activeGroup.jankType !== undefined &&
              activeGroup.jankType.length > 0 &&
              m(
                'span.cp-frame-bar__jank.cp-frame-bar__jank--other',
                activeGroup.jankType,
              ),
        enclosingPass !== undefined &&
          enclosingLabel !== undefined &&
          m(
            'button.cp-enclosing-pill',
            {
              type: 'button',
              title: `Return to enclosing ${enclosingLabel} pass (${formatNs(enclosingDur)})`,
              onclick: () => this.openNestedPass(enclosingPass),
            },
            `↖ Inside ${enclosingLabel}`,
          ),
      ),
      m(
        '.cp-phase-chips.cp-frame-bar__phases',
        {onwheel: handleHorizontalWheel},
        activeGroup.passes.map((p) => {
          const base = passKindFamilyLabel(p.passKind);
          const count = totalByLabel.get(base) ?? 1;
          const idx = (seenByLabel.get(base) ?? 0) + 1;
          seenByLabel.set(base, idx);
          const label = count > 1 ? `${base} #${idx}` : base;
          const active = p.upid === pass.upid && p.passId === pass.passId;
          const pDur = this.subtractOverhead ? rowActiveDur(p) : rowRealDur(p);
          const sameFamily = base === activeFamily;
          const defaultSub: ProfilerSubview = isRecomposePass(p.passKind)
            ? 'recompose_stack'
            : isApplyPass(p.passKind)
              ? 'apply_effects'
              : 'ui_tree';
          return m(
            `button.cp-phase-chip${active ? '.cp-phase-chip--active' : ''}`,
            {
              title: `${p.atraceName ?? p.name} (${formatNs(pDur)})`,
              onclick: () =>
                void this.selectPass(p, sameFamily ? undefined : defaultSub, {
                  navigateTimeline: true,
                }),
            },
            label,
            ' ',
            m('span.cp-phase-chip__dur', formatNs(pDur)),
          );
        }),
      ),
      outOfFrameCount > 0 &&
        totalRenderedFrames > 0 &&
        m(
          `button.cp-oof-toggle${this.showOutOfFrame ? '.cp-oof-toggle--active' : ''}`,
          {
            title:
              'Toggle out-of-frame passes (prefetch, cleanup, standalone layerParams) in the frame overview',
            onclick: () => {
              this.showOutOfFrame = !this.showOutOfFrame;
              m.redraw();
            },
          },
          m('span.cp-oof-toggle__swatch'),
          `Out-of-frame (${outOfFrameCount})`,
        ),
    );
  }

  private renderSubtabs(pass: ComposePassRow): m.Children {
    if (isRecomposePass(pass.passKind)) {
      return m(
        '.cp-subtabs',
        m(
          `button.cp-subtab${this.subview === 'recompose_stack' ? '.cp-subtab--active' : ''}`,
          {onclick: () => this.setSubview('recompose_stack')},
          'Recompose stack',
        ),
        m(
          `button.cp-subtab${this.subview === 'invalidating_writes' ? '.cp-subtab--active' : ''}`,
          {onclick: () => this.setSubview('invalidating_writes')},
          'Invalidating writes',
        ),
        m(
          `button.cp-subtab${this.subview === 'apply_effects' ? '.cp-subtab--active' : ''}`,
          {onclick: () => this.setSubview('apply_effects')},
          'Apply & effects',
        ),
      );
    }

    if (isApplyPass(pass.passKind)) {
      const parentRecompose =
        pass.recomposePassId !== undefined
          ? this.passes.find(
              (p) => p.upid === pass.upid && p.passId === pass.recomposePassId,
            )
          : undefined;
      return m(
        '.cp-subtabs',
        m(`button.cp-subtab.cp-subtab--active`, 'Apply & effects'),
        parentRecompose !== undefined &&
          m(
            'button.cp-subtab',
            {
              onclick: () =>
                void this.selectPass(parentRecompose, 'recompose_stack'),
            },
            'Recompose stack ↗',
          ),
      );
    }

    const labels = uiSubtabLabels(pass.passKind);
    return m(
      '.cp-subtabs',
      m(
        `button.cp-subtab${this.subview === 'ui_tree' ? '.cp-subtab--active' : ''}`,
        {onclick: () => this.setSubview('ui_tree')},
        labels.treeLabel,
      ),
      m(
        `button.cp-subtab${this.subview === 'ui_requests' ? '.cp-subtab--active' : ''}`,
        {onclick: () => this.setSubview('ui_requests')},
        labels.requestsLabel,
      ),
    );
  }

  private renderInspector(
    pass: ComposePassRow,
    data: LoadedPassData,
    tree: ProfilerTreeResult,
    selectedNode: ProfilerTreeNode | undefined,
  ): m.Children {
    if (
      this.subview === 'invalidating_writes' ||
      this.subview === 'ui_requests'
    ) {
      if (selectedNode?.nestedPass !== undefined) {
        return [
          this.renderNestedPassInspector(selectedNode, selectedNode.nestedPass),
          this.renderWritesListSection(pass, tree),
        ];
      }
      return this.renderWritesListSection(pass, tree);
    }
    if (selectedNode?.nestedPass !== undefined) {
      return this.renderNestedPassInspector(
        selectedNode,
        selectedNode.nestedPass,
      );
    }
    if (this.subview === 'apply_effects') {
      return this.renderApplyInspector(data, tree, selectedNode);
    }
    if (isUiPass(pass.passKind)) {
      return this.renderUiTreeInspector(pass, data, tree, selectedNode);
    }
    return this.renderRecomposeStackInspector(pass, data, tree, selectedNode);
  }

  private renderNestedPassInspector(
    node: ProfilerTreeNode,
    np: ComposePassRow,
  ): m.Children {
    const label = nestedPassDisplayLabel(np);
    const linkedApplies = isRecomposePass(np.passKind)
      ? this.passes.filter(
          (p) =>
            p.upid === np.upid &&
            isApplyPass(p.passKind) &&
            p.recomposePassId === np.passId,
        )
      : [];
    const rawName = np.atraceName ?? np.name;
    const countsParts: string[] = [];
    if (isRecomposePass(np.passKind)) {
      if ((np.addedCount ?? 0) > 0) countsParts.push(`${np.addedCount} added`);
      if ((np.recomposedCount ?? 0) > 0) {
        countsParts.push(`${np.recomposedCount} recomposed`);
      }
      if ((np.skippedCount ?? 0) > 0) {
        countsParts.push(`${np.skippedCount} skipped`);
      }
      if ((np.invalidatedCount ?? 0) > 0) {
        countsParts.push(`${np.invalidatedCount} invalidated`);
      }
    } else if (isApplyPass(np.passKind)) {
      if (np.applyOpsCount !== undefined) {
        countsParts.push(`${np.applyOpsCount} apply ops`);
      }
      if (np.effectsDurNs !== undefined && np.effectsDurNs > 0n) {
        countsParts.push(`effects ${formatNs(np.effectsDurNs)}`);
      }
    } else {
      if (np.executedNodeCount !== undefined) {
        countsParts.push(`${np.executedNodeCount} executed`);
      }
      if (np.cachedNodeCount !== undefined) {
        countsParts.push(`${np.cachedNodeCount} cached`);
      }
    }

    return m(
      '.cp-sect',
      m('h3', `Nested ${label} pass`),
      m(
        '.cp-nested-pass-actions',
        m(
          'button.cp-nested-pass-btn.cp-nested-pass-btn--primary',
          {
            type: 'button',
            onclick: () => this.openNestedPass(np),
          },
          `Open ${label} pass ↗`,
        ),
        linkedApplies.length > 0 &&
          m(
            'button.cp-nested-pass-btn',
            {
              type: 'button',
              onclick: () => {
                const target =
                  linkedApplies.length === 1 ? linkedApplies[0]! : np;
                void this.selectPass(target, 'apply_effects', {
                  navigateTimeline: true,
                });
              },
            },
            'Open Apply & effects ↗',
          ),
      ),
      m(
        '.cp-kv',
        m(
          'div',
          'name: ',
          rawName.length > 0 ? rawName : label,
          ' ',
          m(
            'span.cp-navlink',
            {
              title: 'Jump to nested pass slice on timeline',
              onclick: () =>
                this.jumpToTimelineSliceWithSuppress(
                  np.atraceSliceId ?? np.sliceId,
                  np.ts,
                ),
            },
            'jump to slice ↗',
          ),
        ),
        m('div', `duration: ${formatNs(node.adjustedDurNs)}`),
        this.renderPausedSubline(node),
        countsParts.length > 0 &&
          m('div', `counts: ${countsParts.join(' · ')}`),
        node.parent !== undefined && m('div', `parent: ${node.parent.label}`),
      ),
    );
  }

  private renderRecomposeStackInspector(
    pass: ComposePassRow,
    data: LoadedPassData,
    tree: ProfilerTreeResult,
    selectedNode: ProfilerTreeNode | undefined,
  ): m.Children {
    const scopeReads =
      selectedNode !== undefined
        ? data.stateEvents.filter(
            (ev) =>
              ev.kind === 'STATE_READ_COMPOSITION' &&
              (ev.passId === pass.passId || ev.passId === undefined) &&
              ((selectedNode.compositeKeyHash !== undefined &&
                selectedNode.compositeKeyHash !== 0n &&
                ev.hostId === selectedNode.hostId &&
                ev.compositeKeyHash === selectedNode.compositeKeyHash) ||
                (selectedNode.nodeId !== undefined &&
                  selectedNode.nodeId !== 0 &&
                  ev.nodeId === selectedNode.nodeId)),
          )
        : [];
    const invalidatingIdSet = new Set(selectedNode?.invalidatingStateIds ?? []);
    const invalidatingWrites = tree.writes.filter(
      (w) =>
        invalidatingIdSet.has(w.stateId) ||
        (w.indirectStateId !== undefined &&
          invalidatingIdSet.has(w.indirectStateId)) ||
        (selectedNode !== undefined
          ? w.ownedNodeIds.has(selectedNode.id)
          : false),
    );

    return [
      selectedNode !== undefined &&
        m(
          '.cp-sect',
          m('h3', 'Recompose scope'),
          m(
            '.cp-kv',
            m(
              'div',
              selectedNode.sourceLocation !== undefined &&
                selectedNode.sourceLocation.length > 0
                ? `${selectedNode.label} (${selectedNode.sourceLocation})`
                : selectedNode.label,
              ' ',
              m(
                'span.cp-navlink',
                {
                  title: 'Jump to @Composable slice on timeline',
                  onclick: () =>
                    void this.jumpToComposableSlice(pass, selectedNode),
                },
                'jump to slice ↗',
              ),
            ),
            m(
              'div',
              'state: ',
              m(
                `b${selectedNode.badge === 'INVALIDATED' ? '.cp-inv-txt' : ''}`,
                selectedNode.badge ?? 'RECOMPOSED',
              ),
              ` • self ${formatNs(selectedNode.adjustedSelfDurNs)} • subtree ${formatNs(selectedNode.adjustedDurNs)}`,
            ),
            this.renderPausedSubline(selectedNode),
            (selectedNode.dirty1 !== undefined ||
              selectedNode.dirty2 !== undefined) &&
              ((selectedNode.dirty1 ?? 0) !== 0 ||
                (selectedNode.dirty2 ?? 0) !== 0) &&
              m(
                '.cp-kv__muted',
                `dirty1=0x${((selectedNode.dirty1 ?? 0) >>> 0).toString(16)} dirty2=0x${((selectedNode.dirty2 ?? 0) >>> 0).toString(16)}`,
              ),
            (selectedNode.subtreeApplyDurNs > 0n ||
              data.linkedApplyPass !== undefined) &&
              m(
                'div',
                `apply & effects: ${formatNs(selectedNode.subtreeApplyDurNs)} (self ${formatNs(selectedNode.selfApplyDurNs)}, ${selectedNode.applyOpsCount} ops) `,
                m(
                  'span.cp-navlink',
                  {onclick: () => this.setSubview('apply_effects')},
                  'View Apply & effects →',
                ),
              ),
          ),
        ),

      m(
        '.cp-sect',
        m('h3', 'Invalidated by'),
        invalidatingWrites.length === 0
          ? m(
              '.cp-empty-note',
              'No direct state write recorded for this scope.',
            )
          : invalidatingWrites.map((w) =>
              this.renderStateAttributionCard(w, scopeReads, true),
            ),
      ),

      m(
        '.cp-sect',
        m('h3', 'State reads ', m('span.cp-h3-note', '— by this slice')),
        scopeReads.length === 0
          ? m('.cp-empty-note', 'No state reads recorded on this slice.')
          : scopeReads.map((ev) => {
              const didInvalidate =
                invalidatingIdSet.has(ev.stateId) ||
                (ev.indirectStateId !== undefined &&
                  invalidatingIdSet.has(ev.indirectStateId));
              const readSiteLabel =
                ev.modifierOrPolicyName !== undefined &&
                ev.modifierOrPolicyName.length > 0
                  ? ev.modifierOrPolicyName
                  : (selectedNode?.label ?? `slice#${ev.sliceId}`);
              return m(
                `.cp-sblock${didInvalidate ? '.cp-sblock--selected' : ''}`,
                m(
                  '.cp-shead',
                  m('span.cp-chev', '▾'),
                  ev.stateDisplayName.length > 0
                    ? ev.stateDisplayName
                    : `State#${ev.stateId}`,
                  didInvalidate &&
                    m('span.cp-selmark', '← invalidated this scope'),
                ),
                m(
                  '.cp-sbody',
                  m(
                    '.cp-frame',
                    'read at: ',
                    m(
                      'span.cp-navlink',
                      {
                        onclick: () =>
                          this.jumpToTimelineSlice(ev.sliceId, ev.ts),
                      },
                      readSiteLabel,
                    ),
                    m(
                      'span.cp-goto',
                      {
                        title: 'Navigate to slice',
                        onclick: () =>
                          this.jumpToTimelineSlice(ev.sliceId, ev.ts),
                      },
                      '↗',
                    ),
                    m(
                      '.cp-frow',
                      selectedNode?.sourceLocation !== undefined &&
                        selectedNode.sourceLocation.length > 0 &&
                        m(
                          '.cp-frame__hint',
                          `(${selectedNode.sourceLocation})`,
                        ),
                      this.renderCallstackToggle(
                        `read:${ev.sliceId}`,
                        ev.sliceId,
                        'Expand read callstack',
                      ),
                    ),
                    this.renderCallstackList(`read:${ev.sliceId}`, ev.sliceId),
                  ),
                ),
              );
            }),
      ),

      m(
        '.cp-sect',
        m('h3', 'Recomposition'),
        m(
          '.cp-stats',
          m(
            'div',
            'groups: ',
            m('b', String(tree.stats.totalGroups)),
            ' • recomposed: ',
            m('b', String(tree.stats.recomposedCount)),
            ' • skipped: ',
            m('b', String(tree.stats.skippedCount)),
            ' • added: ',
            m('b', String(tree.stats.addedCount)),
            ' • invalidation roots: ',
            m('b.cp-inv-txt', String(tree.stats.invalidatedCount)),
          ),
          m(
            'div',
            'host: ',
            m('b', `Composition@${(pass.hostId >>> 0).toString(16)}`),
            tree.stats.totalApplyDurNs > 0n && [
              ' • linked apply: ',
              m('b', formatNs(tree.stats.totalApplyDurNs)),
            ],
          ),
        ),
      ),
    ];
  }

  private renderWritesListSection(
    pass: ComposePassRow,
    tree: ProfilerTreeResult,
  ): m.Children {
    const isUi = isUiPass(pass.passKind);
    const title = isUi
      ? uiSubtabLabels(pass.passKind).requestsLabel
      : 'Invalidating writes';
    const sub = isUi
      ? `— ${tree.writes.length} writes invalidated layout before this pass`
      : `— ${tree.writes.length} writes landed before this recomposition`;

    return m(
      '.cp-sect',
      m('h3', title, ' ', m('span.cp-h3-note', sub)),
      tree.writes.length === 0
        ? m('.cp-empty-note', 'No invalidating writes recorded for this pass.')
        : tree.writes.map((w) => {
            const isSelected = w.writeKey === this.selectedWriteKey;
            const scopeCount = w.regions.length;
            return m(
              `.cp-sblock${isSelected ? '.cp-sblock--selected' : ''}`,
              {
                onclick: () => {
                  this.selectedWriteKey = w.writeKey;
                  if (w.regions.length > 0) {
                    this.selectedNodeId = w.regions[0]!.nodeId;
                  }
                  m.redraw();
                },
              },
              m(
                '.cp-shead',
                m('span.cp-chev', isSelected ? '▾' : '▸'),
                m('span.cp-swatch', {style: {background: w.color}}),
                w.stateDisplayName,
                w.indirectStateName !== undefined &&
                  w.indirectStateName.length > 0 &&
                  m('span.cp-indirect', ` → ${w.indirectStateName}`),
                m(
                  `span.cp-tag${scopeCount <= 1 ? '.cp-tag--one' : ''}`,
                  `${scopeCount} ${scopeCount === 1 ? 'scope' : 'scopes'}`,
                ),
              ),
              isSelected && this.renderSelectedWriteBody(w),
            );
          }),
    );
  }

  private renderSelectedWriteBody(w: StateWriteAttribution): m.Children {
    const firstRead = w.readEvents[0];
    return m(
      '.cp-sbody',
      w.regions.length > 0 &&
        m(
          '.cp-regions',
          w.regions.map((r, idx) =>
            m(
              'div',
              m('span.cp-rnum', String(idx + 1)),
              m(
                'span.cp-navlink',
                {
                  onclick: (e: MouseEvent) => {
                    e.stopPropagation();
                    this.selectedNodeId = r.nodeId;
                    m.redraw();
                  },
                },
                r.modifierOrPolicy !== undefined &&
                  r.modifierOrPolicy.length > 0
                  ? `${r.label} — ${r.modifierOrPolicy}`
                  : r.label,
              ),
              m(
                'span.cp-goto',
                {
                  title: 'Focus region in flame chart',
                  onclick: (e: MouseEvent) => {
                    e.stopPropagation();
                    this.selectedNodeId = r.nodeId;
                    m.redraw();
                  },
                },
                '↗',
              ),
              m(
                'span.cp-note',
                ' ',
                m('b', String(r.affectedCount)),
                r.affectedCount === 1 ? ' node' : ' nodes',
              ),
            ),
          ),
        ),
      w.writeEvent !== undefined &&
        m(
          '.cp-frame',
          'write at: ',
          m(
            'span.cp-navlink',
            {
              onclick: (e: MouseEvent) => {
                e.stopPropagation();
                this.jumpToTimelineSlice(
                  w.writeEvent!.sliceId,
                  w.writeEvent!.ts,
                );
              },
            },
            w.writeEvent.name.length > 0
              ? w.writeEvent.name
              : w.writeEvent.stateDisplayName,
          ),
          m(
            'span.cp-goto',
            {
              title: 'Navigate to write on timeline',
              onclick: (e: MouseEvent) => {
                e.stopPropagation();
                this.jumpToTimelineSlice(
                  w.writeEvent!.sliceId,
                  w.writeEvent!.ts,
                );
              },
            },
            '↗',
          ),
          m(
            '.cp-frow',
            this.renderCallstackToggle(
              `write:${w.writeEvent.sliceId}`,
              w.writeEvent.sliceId,
              'Expand write callstack',
            ),
          ),
          this.renderCallstackList(
            `write:${w.writeEvent.sliceId}`,
            w.writeEvent.sliceId,
          ),
        ),
      firstRead !== undefined &&
        m(
          '.cp-frame',
          'read at: ',
          m(
            'span.cp-navlink',
            {
              onclick: (e: MouseEvent) => {
                e.stopPropagation();
                this.jumpToTimelineSlice(firstRead.sliceId, firstRead.ts);
              },
            },
            firstRead.modifierOrPolicyName !== undefined &&
              firstRead.modifierOrPolicyName.length > 0
              ? firstRead.modifierOrPolicyName
              : firstRead.name.length > 0
                ? firstRead.name
                : `slice#${firstRead.sliceId}`,
          ),
          m(
            'span.cp-goto',
            {
              title: 'Navigate to read on timeline',
              onclick: (e: MouseEvent) => {
                e.stopPropagation();
                this.jumpToTimelineSlice(firstRead.sliceId, firstRead.ts);
              },
            },
            '↗',
          ),
          m(
            '.cp-frow',
            this.renderCallstackToggle(
              `wread:${firstRead.sliceId}`,
              firstRead.sliceId,
              'Expand read callstack',
            ),
          ),
          this.renderCallstackList(
            `wread:${firstRead.sliceId}`,
            firstRead.sliceId,
          ),
        ),
    );
  }

  private renderStateAttributionCard(
    w: StateWriteAttribution,
    scopeReads: ComposeStateEventRow[],
    alwaysExpanded: boolean,
  ): m.Children {
    const matchingRead =
      scopeReads.find(
        (r) =>
          r.stateId === w.stateId ||
          (w.indirectStateId !== undefined &&
            (r.indirectStateId === w.indirectStateId ||
              r.stateId === w.indirectStateId)),
      ) ?? w.readEvents[0];
    return m(
      '.cp-sblock',
      m(
        '.cp-shead',
        m('span.cp-chev', '▾'),
        m('span.cp-swatch', {style: {background: w.color}}),
        w.stateDisplayName,
        w.indirectStateName !== undefined &&
          w.indirectStateName.length > 0 &&
          m('span.cp-indirect', ` → ${w.indirectStateName}`),
      ),
      alwaysExpanded &&
        m(
          '.cp-sbody',
          w.writeEvent !== undefined &&
            m(
              '.cp-frame',
              'write at: ',
              m(
                'span.cp-navlink',
                {
                  onclick: () =>
                    this.jumpToTimelineSlice(
                      w.writeEvent!.sliceId,
                      w.writeEvent!.ts,
                    ),
                },
                w.writeEvent.name.length > 0
                  ? w.writeEvent.name
                  : w.writeEvent.stateDisplayName,
              ),
              m(
                'span.cp-goto',
                {
                  onclick: () =>
                    this.jumpToTimelineSlice(
                      w.writeEvent!.sliceId,
                      w.writeEvent!.ts,
                    ),
                },
                '↗',
              ),
              m(
                '.cp-frow',
                this.renderCallstackToggle(
                  `invw:${w.writeEvent.sliceId}`,
                  w.writeEvent.sliceId,
                  'Expand write callstack',
                ),
              ),
              this.renderCallstackList(
                `invw:${w.writeEvent.sliceId}`,
                w.writeEvent.sliceId,
              ),
            ),
          matchingRead !== undefined &&
            m(
              '.cp-frame',
              'read at: ',
              m(
                'span.cp-navlink',
                {
                  onclick: () =>
                    this.jumpToTimelineSlice(
                      matchingRead.sliceId,
                      matchingRead.ts,
                    ),
                },
                matchingRead.modifierOrPolicyName !== undefined &&
                  matchingRead.modifierOrPolicyName.length > 0
                  ? matchingRead.modifierOrPolicyName
                  : matchingRead.name.length > 0
                    ? matchingRead.name
                    : `slice#${matchingRead.sliceId}`,
              ),
              m(
                'span.cp-goto',
                {
                  onclick: () =>
                    this.jumpToTimelineSlice(
                      matchingRead.sliceId,
                      matchingRead.ts,
                    ),
                },
                '↗',
              ),
              m(
                '.cp-frow',
                this.renderCallstackToggle(
                  `invr:${matchingRead.sliceId}`,
                  matchingRead.sliceId,
                  'Expand read callstack',
                ),
              ),
              this.renderCallstackList(
                `invr:${matchingRead.sliceId}`,
                matchingRead.sliceId,
              ),
            ),
        ),
    );
  }

  private renderApplyInspector(
    data: LoadedPassData,
    tree: ProfilerTreeResult,
    selectedNode: ProfilerTreeNode | undefined,
  ): m.Children {
    const applyPass = data.linkedApplyPass ?? data.pass;
    const ancestry =
      selectedNode !== undefined && !selectedNode.isComposableFrame
        ? resolveComposableAncestry(
            data.postApplySlotSnapshot,
            selectedNode.hostId,
            selectedNode.compositeKeyHash,
            selectedNode.nodeId,
          )
        : [];
    const relOffsetNs =
      selectedNode !== undefined && selectedNode.ts > tree.boundsStartTs
        ? selectedNode.ts - tree.boundsStartTs
        : 0n;
    const hasNonNestedChildren =
      selectedNode !== undefined &&
      selectedNode.children.some((c) => c.nestedPass === undefined);
    const isContainerOrWrapper =
      selectedNode !== undefined &&
      (selectedNode.isComposableFrame || hasNonNestedChildren);

    // Resolve Changelist operations scope
    let scopeNode: ProfilerTreeNode | undefined;
    if (this.applyListScopeNodeId === '__all__') {
      scopeNode = undefined;
    } else if (this.applyListScopeNodeId !== undefined) {
      scopeNode = tree.nodeById.get(this.applyListScopeNodeId);
    } else if (selectedNode !== undefined) {
      if (selectedNode.isComposableFrame || hasNonNestedChildren) {
        scopeNode = selectedNode;
      } else {
        scopeNode = selectedNode.parent;
      }
    }

    interface ApplyListEntry {
      readonly node: ProfilerTreeNode;
      readonly indentLevel: number;
      readonly declaringComposable?: string;
      readonly enclosingContainerId: string;
    }

    const rawEntries: ApplyListEntry[] = [];
    const distinctComposables = new Set<string>();
    const collectApplyEntries = (
      nodes: ReadonlyArray<ProfilerTreeNode>,
      indentLevel: number,
      nearestComposable: string | undefined,
      enclosingContainerId: string,
    ): void => {
      for (const n of nodes) {
        if (n.nestedPass !== undefined) continue;
        if (n.isComposableFrame) {
          const compName = formatFlameBarLabel(n.label);
          collectApplyEntries(
            n.children,
            indentLevel,
            compName,
            enclosingContainerId,
          );
        } else {
          if (!n.isSynthetic) {
            if (
              nearestComposable !== undefined &&
              nearestComposable.length > 0
            ) {
              distinctComposables.add(nearestComposable);
            }
            rawEntries.push({
              node: n,
              indentLevel,
              declaringComposable: nearestComposable,
              enclosingContainerId,
            });
          }
          if (n.children.length > 0) {
            collectApplyEntries(
              n.children,
              n.isSynthetic ? indentLevel : Math.min(4, indentLevel + 1),
              nearestComposable,
              n.isSynthetic ? enclosingContainerId : n.id,
            );
          }
        }
      }
    };

    if (scopeNode !== undefined) {
      const startComp = scopeNode.isComposableFrame
        ? formatFlameBarLabel(scopeNode.label)
        : undefined;
      collectApplyEntries(
        scopeNode.children,
        0,
        startComp,
        scopeNode.isSynthetic ? '__scope__' : scopeNode.id,
      );
    } else {
      collectApplyEntries(tree.roots, 0, undefined, '__root__');
    }

    rawEntries.sort((a, b) =>
      a.node.ts < b.node.ts
        ? -1
        : a.node.ts > b.node.ts
          ? 1
          : (a.node.sliceId ?? 0) - (b.node.sliceId ?? 0),
    );

    const allPassOpsCount = tree.allNodes.reduce(
      (acc, n) => acc + (n.isSynthetic || n.nestedPass !== undefined ? 0 : 1),
      0,
    );
    const isSubsetScoped =
      scopeNode !== undefined && rawEntries.length < allPassOpsCount;
    const showComposableHint =
      (scopeNode === undefined ||
        !scopeNode.isComposableFrame ||
        distinctComposables.size > 1) &&
      distinctComposables.size > 0;
    const maxVisible = this.showAllApplyOps ? rawEntries.length : 150;
    const visibleEntries = rawEntries.slice(0, maxVisible);
    const lastEndByContainer = new Map<string, bigint>();
    const listRows: m.Children[] = [];

    for (let i = 0; i < visibleEntries.length; i++) {
      const entry = visibleEntries[i]!;
      const n = entry.node;
      const prevEnd = lastEndByContainer.get(entry.enclosingContainerId);
      if (
        prevEnd !== undefined &&
        n.ts > prevEnd &&
        n.ts - prevEnd >= 1_000_000n
      ) {
        listRows.push(
          m(
            '.cp-changelist-gap',
            `⋯ +${formatNs(n.ts - prevEnd)} untraced / preempted gap`,
          ),
        );
      }
      const nEnd = n.ts + safeDurNs(n.durNs);
      if (prevEnd === undefined || nEnd > prevEnd) {
        lastEndByContainer.set(entry.enclosingContainerId, nEnd);
      }

      const isSelectedRow = selectedNode?.id === n.id;
      const dotColor = applyOpColor(n.applyKind, false);
      const shortName = formatApplyOpShortLabel(n.label);
      const selectFromList = (mode: 'scroll' | 'zoom') => {
        this.applyListScopeNodeId = scopeNode ? scopeNode.id : '__all__';
        this.selectedNodeId = n.id;
        this.focusRequestMode = mode;
        this.focusRequestSeq++;
        m.redraw();
      };

      listRows.push(
        m(
          `.cp-changelist-row${isSelectedRow ? '.cp-changelist-row--sel' : ''}`,
          {
            style:
              entry.indentLevel > 0
                ? {paddingLeft: `${6 + entry.indentLevel * 12}px`}
                : undefined,
            title: `${n.label} (${formatNs(n.adjustedDurNs)})`,
            onclick: () => selectFromList('scroll'),
            ondblclick: () => selectFromList('zoom'),
          },
          m('span.cp-changelist-row__idx', `#${i + 1}`),
          m('span.cp-changelist-row__dot', {style: {background: dotColor}}),
          m(
            '.cp-changelist-row__label',
            m('span.cp-changelist-row__name', shortName),
            showComposableHint &&
              entry.declaringComposable !== undefined &&
              m(
                'span.cp-changelist-row__comp',
                ` · ${entry.declaringComposable}`,
              ),
          ),
          m('span.cp-changelist-row__dur', formatNs(n.adjustedDurNs)),
          m(
            'button.cp-changelist-row__focus',
            {
              type: 'button',
              title: 'Focus & zoom to operation in flamechart',
              onclick: (e: MouseEvent) => {
                e.stopPropagation();
                selectFromList('zoom');
              },
            },
            '↗',
          ),
        ),
      );
    }

    return [
      selectedNode !== undefined &&
        m(
          '.cp-sect',
          m(
            'h3',
            selectedNode.isComposableFrame
              ? 'Declaring @Composable'
              : 'Apply operation',
          ),
          m(
            '.cp-kv',
            m(
              'div',
              selectedNode.label,
              !selectedNode.isSynthetic &&
                selectedNode.sliceId !== undefined && [
                  ' ',
                  m(
                    'span.cp-navlink',
                    {
                      title: 'Jump to apply slice on timeline',
                      onclick: () =>
                        this.jumpToTimelineSlice(
                          selectedNode.sliceId!,
                          selectedNode.traceTs,
                        ),
                    },
                    'jump to slice ↗',
                  ),
                ],
              selectedNode.isComposableFrame && [
                ' ',
                m(
                  'span.cp-navlink',
                  {
                    title: 'Jump to @Composable slice on timeline',
                    onclick: () =>
                      void this.jumpToComposableSlice(applyPass, selectedNode),
                  },
                  'jump to slice ↗',
                ),
              ],
            ),
            m(
              'div',
              selectedNode.applyKind !== undefined
                ? `kind: ${selectedNode.applyKind} • `
                : '',
              `dur: ${formatNs(selectedNode.adjustedDurNs)} • self: ${formatNs(selectedNode.adjustedSelfDurNs)} • +${formatNs(relOffsetNs)}`,
            ),
            this.renderPausedSubline(selectedNode),
            isContainerOrWrapper &&
              m(
                'div',
                `operations: `,
                m('b', String(selectedNode.applyOpsCount)),
                ` • summed op dur: `,
                m('b', formatNs(selectedNode.subtreeApplyDurNs)),
              ),
            selectedNode.launchedEffectSliceId !== undefined &&
              m(
                'div',
                m(
                  'span.cp-navlink',
                  {
                    onclick: () =>
                      this.jumpToTimelineSlice(
                        selectedNode.launchedEffectSliceId!,
                      ),
                  },
                  'LaunchedEffect coroutine ↗',
                ),
              ),
            ancestry.length > 0 &&
              m(
                '.cp-ancestry',
                m('.cp-ancestry__title', 'Composable ancestry:'),
                ancestry.map((a) => {
                  const p = splitNameAndLocation(a.displayName);
                  return m(
                    '.cp-ancestry__item',
                    p.name,
                    p.location !== undefined &&
                      p.location.length > 0 &&
                      m('span.cp-h3-note', ` (${p.location})`),
                  );
                }),
              ),
          ),
        ),

      m(
        '.cp-sect',
        m(
          'h3.cp-changelist-head',
          m(
            'span',
            'Changelist operations ',
            m(
              'span.cp-h3-note',
              scopeNode !== undefined
                ? `(${rawEntries.length} in ${formatFlameBarLabel(scopeNode.label)})`
                : `(${rawEntries.length})`,
            ),
          ),
          isSubsetScoped &&
            m(
              'span.cp-navlink.cp-changelist-reset',
              {
                onclick: () => {
                  this.applyListScopeNodeId = '__all__';
                  this.showAllApplyOps = false;
                  m.redraw();
                },
              },
              `All pass ops (${allPassOpsCount})`,
            ),
        ),
        rawEntries.length === 0
          ? m('.cp-empty-note', 'No changelist operations in current scope.')
          : m(
              '.cp-changelist',
              listRows,
              !this.showAllApplyOps &&
                rawEntries.length > 150 &&
                m(
                  'button.cp-changelist-more',
                  {
                    type: 'button',
                    onclick: () => {
                      this.showAllApplyOps = true;
                      m.redraw();
                    },
                  },
                  `Show all ${rawEntries.length} operations`,
                ),
            ),
      ),

      m(
        '.cp-sect',
        m('h3', 'Apply & effects breakdown'),
        tree.applyCategories.length === 0
          ? m('.cp-empty-note', 'No apply operations recorded for this pass.')
          : tree.applyCategories.map((cat) =>
              this.renderApplyCategoryCard(cat, tree),
            ),
      ),
    ];
  }

  private renderApplyCategoryCard(
    cat: ApplyCategorySummary,
    tree: ProfilerTreeResult,
  ): m.Children {
    const expanded = this.expandedCategories.has(cat.category);
    return m(
      '.cp-sblock',
      {
        onclick: () => {
          if (expanded) this.expandedCategories.delete(cat.category);
          else this.expandedCategories.add(cat.category);
          m.redraw();
        },
      },
      m(
        '.cp-shead.cp-apply-cat-head',
        m('span.cp-chev', expanded ? '▾' : '▸'),
        m('span.cp-apply-cat-name', cat.category),
        m('span.cp-tag.cp-tag--one', `${cat.count}`),
        m(
          'span.cp-apply-cat-dur',
          `${formatNs(cat.totalDurNs)} (${cat.pctOfPass.toFixed(1)}%)`,
        ),
      ),
      m(
        '.cp-pct-bar',
        m('.cp-pct-bar__fill', {
          style: {width: `${Math.max(2, cat.pctOfPass)}%`},
        }),
      ),
      expanded &&
        m(
          '.cp-sbody',
          cat.items.slice(0, 40).map((item) => {
            const node = tree.nodeById.get(`apply:${item.sliceId}`);
            return m(
              '.cp-apply-item',
              {
                onclick: (e: MouseEvent) => {
                  e.stopPropagation();
                  if (node) {
                    this.selectedNodeId = node.id;
                    m.redraw();
                  }
                },
              },
              m(
                'span.cp-apply-item__name',
                item.name.length > 0 ? item.name : item.kind,
              ),
              m(
                'span.cp-apply-item__dur',
                formatNs(
                  this.subtractOverhead ? rowActiveDur(item) : rowRealDur(item),
                ),
              ),
              item.launchedEffectSliceId !== undefined &&
                m(
                  'span.cp-goto',
                  {
                    title: 'Jump to LaunchedEffect coroutine',
                    onclick: (e: MouseEvent) => {
                      e.stopPropagation();
                      this.jumpToTimelineSlice(item.launchedEffectSliceId!);
                    },
                  },
                  '↗',
                ),
            );
          }),
        ),
    );
  }

  private renderUiTreeInspector(
    pass: ComposePassRow,
    data: LoadedPassData,
    tree: ProfilerTreeResult,
    selectedNode: ProfilerTreeNode | undefined,
  ): m.Children {
    const ancestry =
      selectedNode !== undefined &&
      !this.fillComposablesUi &&
      selectedNode.nodeId !== undefined &&
      selectedNode.nodeId !== 0
        ? resolveComposableAncestry(
            data.slotSnapshot,
            selectedNode.hostId,
            selectedNode.compositeKeyHash,
            selectedNode.nodeId,
          )
        : [];
    const allNodeReads =
      selectedNode?.nodeId !== undefined && selectedNode.nodeId !== 0
        ? data.stateEvents.filter(
            (ev) =>
              ev.nodeId === selectedNode.nodeId &&
              ev.kind.startsWith('STATE_READ_'),
          )
        : [];
    const currentPassNodeReads = allNodeReads.filter(
      (ev) => ev.passId === pass.passId,
    );
    const nodeReads =
      currentPassNodeReads.length > 0 ? currentPassNodeReads : allNodeReads;
    const invalidatingIdSet = new Set(selectedNode?.invalidatingStateIds ?? []);
    const invalidatingWrites = tree.writes.filter(
      (w) =>
        invalidatingIdSet.has(w.stateId) ||
        (w.indirectStateId !== undefined &&
          invalidatingIdSet.has(w.indirectStateId)) ||
        (selectedNode !== undefined
          ? w.ownedNodeIds.has(selectedNode.id)
          : false),
    );

    return [
      selectedNode !== undefined &&
        m(
          '.cp-sect',
          m('h3', `${passKindFamilyLabel(pass.passKind)} node`),
          m(
            '.cp-kv',
            m(
              'div',
              selectedNode.sourceLocation !== undefined &&
                selectedNode.sourceLocation.length > 0
                ? `${selectedNode.label} (${selectedNode.sourceLocation})`
                : selectedNode.label,
              selectedNode.isComposableFrame && [
                ' ',
                m(
                  'span.cp-navlink',
                  {
                    title: 'Jump to @Composable slice on timeline',
                    onclick: () =>
                      void this.jumpToComposableSlice(pass, selectedNode),
                  },
                  'jump to slice ↗',
                ),
              ],
            ),
            m(
              'div',
              selectedNode.uiRole !== undefined
                ? `role: ${selectedNode.uiRole} • `
                : '',
              selectedNode.badge !== undefined
                ? `status: ${selectedNode.badge} • `
                : '',
              `self ${formatNs(selectedNode.adjustedSelfDurNs)} • subtree ${formatNs(selectedNode.adjustedDurNs)}`,
            ),
            this.renderPausedSubline(selectedNode),
            selectedNode.causes !== undefined &&
              selectedNode.causes.length > 0 &&
              m(
                '.cp-causes',
                selectedNode.causes.map((c) => m('span.cp-cause-pill', c)),
              ),
            ancestry.length > 0 &&
              m(
                '.cp-ancestry',
                m('.cp-ancestry__title', 'Declared in @Composable:'),
                ancestry.map((a) => {
                  const p = splitNameAndLocation(a.displayName);
                  return m(
                    '.cp-ancestry__item',
                    p.name,
                    p.location !== undefined &&
                      p.location.length > 0 &&
                      m('span.cp-h3-note', ` (${p.location})`),
                  );
                }),
              ),
          ),
        ),

      m(
        '.cp-sect',
        m('h3', 'Invalidated by'),
        invalidatingWrites.length === 0
          ? m('.cp-empty-note', 'No state invalidation recorded for this node.')
          : invalidatingWrites.map((w) =>
              this.renderStateAttributionCard(w, nodeReads, true),
            ),
      ),

      m(
        '.cp-sect',
        m('h3', 'State reads ', m('span.cp-h3-note', '— by this slice')),
        nodeReads.length === 0
          ? m('.cp-empty-note', 'No state reads recorded on this node.')
          : nodeReads.map((ev) =>
              m(
                '.cp-sblock',
                m(
                  '.cp-shead',
                  m('span.cp-chev', '▾'),
                  ev.stateDisplayName.length > 0
                    ? ev.stateDisplayName
                    : `State#${ev.stateId}`,
                ),
                m(
                  '.cp-sbody',
                  m(
                    '.cp-frame',
                    'read at: ',
                    m(
                      'span.cp-navlink',
                      {
                        onclick: () =>
                          this.jumpToTimelineSlice(ev.sliceId, ev.ts),
                      },
                      ev.modifierOrPolicyName !== undefined &&
                        ev.modifierOrPolicyName.length > 0
                        ? ev.modifierOrPolicyName
                        : (selectedNode?.label ?? `slice#${ev.sliceId}`),
                    ),
                    m(
                      'span.cp-goto',
                      {
                        onclick: () =>
                          this.jumpToTimelineSlice(ev.sliceId, ev.ts),
                      },
                      '↗',
                    ),
                    m(
                      '.cp-frow',
                      this.renderCallstackToggle(
                        `uiread:${ev.sliceId}`,
                        ev.sliceId,
                        'Expand read callstack',
                      ),
                    ),
                    this.renderCallstackList(
                      `uiread:${ev.sliceId}`,
                      ev.sliceId,
                    ),
                  ),
                ),
              ),
            ),
      ),

      m(
        '.cp-sect',
        m('h3', `${passKindFamilyLabel(pass.passKind)} pass summary`),
        m(
          '.cp-stats',
          m(
            'div',
            'LayoutNodes: ',
            m('b', String(tree.stats.totalUiNodes)),
            ' • cached: ',
            m('b', String(tree.stats.cachedUiNodes)),
            ' • owner: ',
            m('b', `Owner@${(pass.hostId >>> 0).toString(16)}`),
          ),
        ),
      ),
    ];
  }

  private renderCallstackToggle(
    key: string,
    sliceId: number,
    label: string,
  ): m.Children {
    const expanded = this.expandedCallstacks.has(key);
    const cached = this.callstackCache.get(sliceId);
    const countText = cached !== undefined ? `${cached.length} frames` : 'load';
    return m(
      '.cp-expand',
      {
        onclick: (e: MouseEvent) => {
          e.stopPropagation();
          this.toggleCallstack(key, sliceId);
        },
      },
      m('span.cp-chev', expanded ? '▾' : '▸'),
      label,
      m('span.cp-cnt', countText),
    );
  }

  private renderCallstackList(key: string, sliceId: number): m.Children {
    if (!this.expandedCallstacks.has(key)) return null;
    if (this.loadingCallstacks.has(sliceId)) {
      return m('.cp-cs', m('.cp-cs__loading', 'Loading callstack…'));
    }
    const frames = this.callstackCache.get(sliceId) ?? [];
    if (frames.length === 0) {
      return m('.cp-cs', m('.cp-cs__loading', 'No callstack frames recorded.'));
    }
    return m(
      '.cp-cs',
      frames.map((f) => {
        const hasFile = f.sourceFile !== undefined && f.sourceFile.length > 0;
        const loc =
          hasFile && f.lineNumber !== undefined
            ? `(${f.sourceFile}:${f.lineNumber})`
            : hasFile
              ? `(${f.sourceFile})`
              : '';
        return m(
          '.cp-cs__row',
          m('.cp-cs__n', `#${f.index}`),
          m(
            '.cp-cs__fn',
            f.name,
            loc.length > 0 && [m('br'), m('span.cp-cs__h', loc)],
          ),
        );
      }),
    );
  }
}
