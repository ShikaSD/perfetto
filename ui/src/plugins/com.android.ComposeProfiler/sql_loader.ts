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

import type {Engine} from '../../trace_processor/engine';
import {
  LONG,
  LONG_NULL,
  NUM,
  NUM_NULL,
  STR,
  STR_NULL,
} from '../../trace_processor/query_result';
import {
  ATRACE_PRIORITY_BY_PASS_KIND,
  type CallstackFrame,
  type ComposeApplySpanRow,
  type ComposeClockState,
  type ComposeClockStateSpan,
  type ComposePassKind,
  type ComposePassRow,
  type ComposeRecomposeSpanRow,
  type ComposeStateEventRow,
  type ComposeUiSpanRow,
  type ProfilerSubview,
  type SlotTreeEvent,
  type TraceDoFrameRow,
  cleanUiSliceLabel,
  formatFlameBarLabel,
  isApplyPass,
  isRecomposePass,
  isUiPass,
  normalizeApplyOpKind,
  normalizeGroupStatus,
  normalizePassKind,
  normalizeStateEventKind,
  normalizeUiInvalidationCause,
  normalizeUiNodeStatus,
  normalizeUiSpanRole,
} from './model';

export const AUXILIARY_TRACK_NAMES: ReadonlyArray<string> = [
  'Compose:SlotTree',
  'Compose:RecomposeDetails',
  'Compose:ApplyDetails',
  'Compose:UiDetails',
  'Compose:StateReads',
  'Compose:ProfilerClock',
];

export function isAuxiliaryTrackName(name: string): boolean {
  return AUXILIARY_TRACK_NAMES.some(
    (auxName) => name === auxName || name.startsWith(`${auxName} [`),
  );
}

function shardedTrackMatch(alias: string, baseName: string): string {
  const prefix = `${baseName} [`;
  return `(${alias}.name = '${baseName}' OR substr(${alias}.name, 1, ${prefix.length}) = '${prefix}')`;
}

export const COMPOSE_STDLIB_MODULES: ReadonlyArray<string> = [
  'android.compose.clock',
  'android.compose.passes',
  'android.compose.slot_tree',
  'android.compose.recompose',
  'android.compose.apply',
  'android.compose.ui',
  'android.compose.state',
];

function parseCsvIntList(csv: string | null): number[] {
  if (csv === null || csv.length === 0) return [];
  const seen = new Set<number>();
  for (const part of csv.split(',')) {
    const trimmed = part.trim();
    if (trimmed.length === 0) continue;
    const n = Number(trimmed);
    if (!Number.isNaN(n)) seen.add(n);
  }
  return Array.from(seen);
}

function parseCsvCauseList(csv: string | null) {
  if (csv === null || csv.length === 0) return [];
  const seen = new Set<ReturnType<typeof normalizeUiInvalidationCause>>();
  for (const part of csv.split(',')) {
    const trimmed = part.trim();
    if (trimmed.length === 0) continue;
    seen.add(normalizeUiInvalidationCause(trimmed));
  }
  return Array.from(seen);
}

export async function detectComposeProfilerData(
  engine: Engine,
): Promise<boolean> {
  const res = await engine.query(`
    SELECT
      EXISTS (
        SELECT 1 FROM track t
        WHERE t.name = 'Compose:SlotTree'
           OR ${shardedTrackMatch('t', 'Compose:StateReads')}
           OR ${shardedTrackMatch('t', 'Compose:RecomposeDetails')}
           OR ${shardedTrackMatch('t', 'Compose:ApplyDetails')}
           OR ${shardedTrackMatch('t', 'Compose:UiDetails')}
        LIMIT 1
      )
      OR EXISTS (SELECT 1 FROM args WHERE key = 'compose_pass.pass_id' LIMIT 1)
      AS has_compose
  `);
  const row = res.firstRow({has_compose: NUM});
  return row.has_compose !== 0;
}

const loadedModulesByEngine = new WeakMap<Engine, Set<string>>();

async function ensureComposeModules(
  engine: Engine,
  modules: ReadonlyArray<string>,
): Promise<void> {
  const loaded = loadedModulesByEngine.get(engine);
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const m of modules) {
    if (seen.has(m)) continue;
    seen.add(m);
    if (!loaded?.has(m)) {
      missing.push(m);
    }
  }
  if (missing.length === 0) return;

  await engine.query(
    missing.map((m) => `INCLUDE PERFETTO MODULE ${m};`).join('\n'),
  );

  let target = loadedModulesByEngine.get(engine);
  if (!target) {
    target = new Set<string>();
    loadedModulesByEngine.set(engine, target);
  }
  for (const m of missing) {
    target.add(m);
  }
}

export async function materializeComposeProfilerTables(
  engine: Engine,
): Promise<boolean> {
  const present = await detectComposeProfilerData(engine);
  if (!present) {
    return false;
  }
  await ensureComposeModules(engine, ['android.compose.passes']);
  return true;
}

const OVERLAP_EPSILON_NS = 50_000n;

interface AtraceCandidateSlice {
  readonly sliceId: number;
  readonly trackId: number;
  readonly utid: number;
  readonly ts: bigint;
  readonly dur: bigint;
  readonly name: string;
}

const ALL_ATRACE_CORRELATION_NAMES: ReadonlyArray<string> = Array.from(
  new Set(Object.values(ATRACE_PRIORITY_BY_PASS_KIND).flat()),
);

function pickBestAtraceForPass(
  pass: ComposePassRow,
  candidates: ReadonlyArray<AtraceCandidateSlice>,
): AtraceCandidateSlice | undefined {
  const priority = ATRACE_PRIORITY_BY_PASS_KIND[pass.passKind];
  if (priority.length === 0) return undefined;

  const pStart = pass.ts;
  const pEnd = pass.ts + (pass.dur > 0n ? pass.dur : 0n);
  const pMid = (pStart + pEnd) / 2n;

  let best: AtraceCandidateSlice | undefined;
  let bestStrongOverlap = false;
  let bestContained = false;
  let bestPriority = Number.MAX_SAFE_INTEGER;
  let bestDur = BigInt('9223372036854775807');
  let bestMidDist = BigInt('9223372036854775807');

  const pDur = pEnd > pStart ? pEnd - pStart : 0n;

  for (const c of candidates) {
    if (c.trackId === pass.trackId) continue;
    const prio = priority.indexOf(c.name);
    if (prio < 0) continue;

    const cDur = c.dur > 0n ? c.dur : 0n;
    const cEnd = c.ts + cDur;
    if (
      c.ts > pEnd + OVERLAP_EPSILON_NS ||
      cEnd + OVERLAP_EPSILON_NS < pStart
    ) {
      continue;
    }

    const contained =
      c.ts <= pStart + OVERLAP_EPSILON_NS && cEnd + OVERLAP_EPSILON_NS >= pEnd;
    const overlapStart = c.ts > pStart ? c.ts : pStart;
    const overlapEnd = cEnd < pEnd ? cEnd : pEnd;
    const overlap = overlapEnd > overlapStart ? overlapEnd - overlapStart : 0n;
    const strongOverlap = contained || (pDur > 0n && overlap * 2n >= pDur);
    const cMid = (c.ts + cEnd) / 2n;
    const midDist = cMid >= pMid ? cMid - pMid : pMid - cMid;

    const better =
      best === undefined ||
      (strongOverlap !== bestStrongOverlap && strongOverlap) ||
      (strongOverlap === bestStrongOverlap &&
        (prio < bestPriority ||
          (prio === bestPriority &&
            ((contained !== bestContained && contained) ||
              (contained === bestContained &&
                (cDur < bestDur ||
                  (cDur === bestDur && midDist < bestMidDist)))))));

    if (better) {
      best = c;
      bestStrongOverlap = strongOverlap;
      bestContained = contained;
      bestPriority = prio;
      bestDur = cDur;
      bestMidDist = midDist;
    }
  }
  return best;
}

export async function loadAllComposePasses(
  engine: Engine,
): Promise<ComposePassRow[]> {
  await ensureComposeModules(engine, ['android.compose.passes']);
  const res = await engine.query(`
    SELECT
      slice_id,
      track_id,
      utid,
      upid,
      ts,
      dur,
      name,
      pass_id,
      pass_kind,
      host_id,
      parent_host_id,
      parent_context_hash,
      recompose_pass_id,
      cancelled,
      paused_duration_ns,
      real_duration_ns,
      real_start_ns,
      active_start_ns,
      recomposed_count,
      skipped_count,
      added_count,
      invalidated_count,
      apply_ops_count,
      effects_dur_ns,
      executed_node_count,
      cached_node_count
    FROM android_compose_passes
    ORDER BY ts, slice_id
  `);
  const rawRows: ComposePassRow[] = [];
  const utids = new Set<number>();
  const it = res.iter({
    slice_id: NUM,
    track_id: NUM,
    utid: NUM_NULL,
    upid: NUM,
    ts: LONG,
    dur: LONG,
    name: STR,
    pass_id: LONG,
    pass_kind: STR,
    host_id: NUM,
    parent_host_id: NUM_NULL,
    parent_context_hash: LONG_NULL,
    recompose_pass_id: LONG_NULL,
    cancelled: NUM,
    paused_duration_ns: LONG,
    real_duration_ns: LONG_NULL,
    real_start_ns: LONG_NULL,
    active_start_ns: LONG_NULL,
    recomposed_count: NUM_NULL,
    skipped_count: NUM_NULL,
    added_count: NUM_NULL,
    invalidated_count: NUM_NULL,
    apply_ops_count: NUM_NULL,
    effects_dur_ns: LONG_NULL,
    executed_node_count: NUM_NULL,
    cached_node_count: NUM_NULL,
  });
  for (; it.valid(); it.next()) {
    const utid = it.utid ?? undefined;
    if (utid !== undefined) {
      utids.add(utid);
    }
    rawRows.push({
      sliceId: it.slice_id,
      trackId: it.track_id,
      utid,
      upid: it.upid,
      ts: it.ts,
      dur: it.dur,
      name: it.name,
      passId: it.pass_id,
      passKind: normalizePassKind(it.pass_kind),
      hostId: it.host_id,
      parentHostId: it.parent_host_id ?? undefined,
      parentContextHash: it.parent_context_hash ?? undefined,
      recomposePassId: it.recompose_pass_id ?? undefined,
      cancelled: it.cancelled !== 0,
      listenerOverheadNs: it.paused_duration_ns,
      pausedDurationNs: it.paused_duration_ns,
      realDurationNs: it.real_duration_ns ?? undefined,
      realStartNs: it.real_start_ns ?? undefined,
      activeStartNs: it.active_start_ns ?? undefined,
      recomposedCount: it.recomposed_count ?? undefined,
      skippedCount: it.skipped_count ?? undefined,
      addedCount: it.added_count ?? undefined,
      invalidatedCount: it.invalidated_count ?? undefined,
      applyOpsCount: it.apply_ops_count ?? undefined,
      effectsDurNs: it.effects_dur_ns ?? undefined,
      executedNodeCount: it.executed_node_count ?? undefined,
      cachedNodeCount: it.cached_node_count ?? undefined,
    });
  }

  if (utids.size === 0 || ALL_ATRACE_CORRELATION_NAMES.length === 0) {
    return rawRows;
  }

  const nameListSql = ALL_ATRACE_CORRELATION_NAMES.map((n) => `'${n}'`).join(
    ',',
  );
  const utidListSql = Array.from(utids).join(',');
  const atraceRes = await engine.query(`
    SELECT
      s.id AS slice_id,
      s.track_id AS track_id,
      tt.utid AS utid,
      s.ts AS ts,
      s.dur AS dur,
      s.name AS name,
      coalesce(t.name, '') AS track_name
    FROM slice s
    JOIN thread_track tt ON tt.id = s.track_id
    LEFT JOIN track t ON t.id = s.track_id
    LEFT JOIN android_compose_passes cp ON cp.slice_id = s.id
    WHERE tt.utid IN (${utidListSql})
      AND s.name IN (${nameListSql})
      AND cp.slice_id IS NULL
    ORDER BY s.ts, s.id
  `);
  const byUtid = new Map<number, AtraceCandidateSlice[]>();
  const aIt = atraceRes.iter({
    slice_id: NUM,
    track_id: NUM,
    utid: NUM,
    ts: LONG,
    dur: LONG,
    name: STR,
    track_name: STR,
  });
  for (; aIt.valid(); aIt.next()) {
    if (isAuxiliaryTrackName(aIt.track_name)) continue;
    let list = byUtid.get(aIt.utid);
    if (!list) {
      list = [];
      byUtid.set(aIt.utid, list);
    }
    list.push({
      sliceId: aIt.slice_id,
      trackId: aIt.track_id,
      utid: aIt.utid,
      ts: aIt.ts,
      dur: aIt.dur,
      name: aIt.name,
    });
  }

  if (byUtid.size === 0) {
    return rawRows;
  }

  return rawRows.map((p) => {
    if (p.utid === undefined) return p;
    const candidates = byUtid.get(p.utid);
    if (!candidates || candidates.length === 0) return p;
    const match = pickBestAtraceForPass(p, candidates);
    if (!match) return p;
    return {
      ...p,
      atraceSliceId: match.sliceId,
      atraceTrackId: match.trackId,
      atraceName: match.name,
    };
  });
}

export async function loadTraceDoFrames(
  engine: Engine,
  upids: ReadonlyArray<number>,
): Promise<TraceDoFrameRow[]> {
  if (upids.length === 0) return [];
  const upidListSql = Array.from(new Set(upids)).join(',');
  const res = await engine.query(`
    SELECT
      s.id AS slice_id,
      th.upid AS upid,
      tt.utid AS utid,
      s.ts AS ts,
      s.dur AS dur,
      s.name AS name
    FROM slice s
    JOIN thread_track tt ON tt.id = s.track_id
    JOIN thread th ON th.utid = tt.utid
    WHERE th.upid IN (${upidListSql})
      AND (
        s.name = 'Choreographer#doFrame'
        OR s.name GLOB 'Choreographer#doFrame [0-9]*'
        OR s.name GLOB 'Choreographer#doFrame -[0-9]*'
      )
      AND s.dur > 0
    ORDER BY s.ts, s.id
  `);

  const baseRows: TraceDoFrameRow[] = [];
  const rawTokenByRow: Array<bigint | undefined> = [];
  let hasPositiveToken = false;
  const it = res.iter({
    slice_id: NUM,
    upid: NUM,
    utid: NUM,
    ts: LONG,
    dur: LONG,
    name: STR,
  });
  for (; it.valid(); it.next()) {
    let rawToken: bigint | undefined;
    if (it.name !== 'Choreographer#doFrame') {
      const match = it.name.match(/^Choreographer#doFrame\s+(-?\d+)$/);
      if (!match) continue;
      const parsed = BigInt(match[1]!);
      if (parsed > 0n) {
        rawToken = parsed;
        hasPositiveToken = true;
      }
    }
    const vsyncToken =
      rawToken !== undefined && rawToken <= BigInt(Number.MAX_SAFE_INTEGER)
        ? Number(rawToken)
        : undefined;
    rawTokenByRow.push(rawToken);
    baseRows.push({
      sliceId: it.slice_id,
      upid: it.upid,
      utid: it.utid,
      ts: it.ts,
      dur: it.dur,
      name: it.name,
      vsyncToken,
    });
  }

  if (baseRows.length === 0 || !hasPositiveToken) {
    return baseRows;
  }

  interface ActualTimelineEntry {
    readonly ts: bigint;
    readonly dur: bigint;
    readonly jankType?: string;
    readonly jankTag?: string;
  }
  interface ExpectedTimelineEntry {
    readonly ts: bigint;
    readonly dur: bigint;
  }

  const actualByKey = new Map<string, ActualTimelineEntry[]>();
  const expectedByKey = new Map<string, ExpectedTimelineEntry[]>();

  try {
    const actualRes = await engine.query(`
      SELECT
        upid,
        surface_frame_token,
        ts,
        dur,
        jank_type,
        jank_tag
      FROM actual_frame_timeline_slice
      WHERE upid IN (${upidListSql})
        AND surface_frame_token IS NOT NULL
        AND surface_frame_token > 0
        AND dur > 0
      ORDER BY ts, id
    `);
    const aIt = actualRes.iter({
      upid: NUM,
      surface_frame_token: LONG_NULL,
      ts: LONG,
      dur: LONG,
      jank_type: STR_NULL,
      jank_tag: STR_NULL,
    });
    for (; aIt.valid(); aIt.next()) {
      if (aIt.surface_frame_token === null || aIt.surface_frame_token <= 0n) {
        continue;
      }
      const key = `${aIt.upid}:${aIt.surface_frame_token.toString()}`;
      let arr = actualByKey.get(key);
      if (!arr) {
        arr = [];
        actualByKey.set(key, arr);
      }
      arr.push({
        ts: aIt.ts,
        dur: aIt.dur,
        jankType: aIt.jank_type ?? undefined,
        jankTag: aIt.jank_tag ?? undefined,
      });
    }
  } catch {
    // Trace may not contain actual_frame_timeline_slice (e.g. unit/app-only traces)
  }

  try {
    const expectedRes = await engine.query(`
      SELECT
        upid,
        surface_frame_token,
        ts,
        dur
      FROM expected_frame_timeline_slice
      WHERE upid IN (${upidListSql})
        AND surface_frame_token IS NOT NULL
        AND surface_frame_token > 0
        AND dur > 0
      ORDER BY ts, id
    `);
    const eIt = expectedRes.iter({
      upid: NUM,
      surface_frame_token: LONG_NULL,
      ts: LONG,
      dur: LONG,
    });
    for (; eIt.valid(); eIt.next()) {
      if (eIt.surface_frame_token === null || eIt.surface_frame_token <= 0n) {
        continue;
      }
      const key = `${eIt.upid}:${eIt.surface_frame_token.toString()}`;
      let arr = expectedByKey.get(key);
      if (!arr) {
        arr = [];
        expectedByKey.set(key, arr);
      }
      arr.push({ts: eIt.ts, dur: eIt.dur});
    }
  } catch {
    // Trace may not contain expected_frame_timeline_slice
  }

  if (actualByKey.size === 0 && expectedByKey.size === 0) {
    return baseRows;
  }

  const MAX_CORRELATION_DIST_NS = 500_000_000n;
  const absDiff = (a: bigint, b: bigint): bigint => (a >= b ? a - b : b - a);
  const jankRank = (e: ActualTimelineEntry): number => {
    if (
      e.jankTag === 'Self Jank' ||
      (e.jankType !== undefined &&
        (e.jankType.includes('App Deadline Missed') ||
          e.jankType.includes('App Resynced Jitter')))
    ) {
      return 2;
    }
    if (
      e.jankType !== undefined &&
      e.jankType !== '' &&
      e.jankType !== 'None'
    ) {
      return 1;
    }
    return 0;
  };

  return baseRows.map((df, rowIdx) => {
    const rawToken = rawTokenByRow[rowIdx];
    if (rawToken === undefined) return df;
    const key = `${df.upid}:${rawToken.toString()}`;
    const actualList = actualByKey.get(key);
    const expectedList = expectedByKey.get(key);

    let bestActual: ActualTimelineEntry | undefined;
    let bestActualDist = 0n;
    let bestActualRank = -1;
    if (actualList) {
      for (const cand of actualList) {
        const dist = absDiff(cand.ts, df.ts);
        if (dist > MAX_CORRELATION_DIST_NS) continue;
        const rank = jankRank(cand);
        if (
          bestActual === undefined ||
          rank > bestActualRank ||
          (rank === bestActualRank &&
            (dist < bestActualDist ||
              (dist === bestActualDist && cand.dur > bestActual.dur)))
        ) {
          bestActual = cand;
          bestActualDist = dist;
          bestActualRank = rank;
        }
      }
    }

    let bestExpected: ExpectedTimelineEntry | undefined;
    let bestExpectedDist = 0n;
    if (expectedList) {
      for (const cand of expectedList) {
        const dist = absDiff(cand.ts, df.ts);
        if (dist > MAX_CORRELATION_DIST_NS) continue;
        if (
          bestExpected === undefined ||
          dist < bestExpectedDist ||
          (dist === bestExpectedDist && cand.dur > bestExpected.dur)
        ) {
          bestExpected = cand;
          bestExpectedDist = dist;
        }
      }
    }

    if (bestActual === undefined && bestExpected === undefined) {
      return df;
    }
    return {
      ...df,
      actualDurNs: bestActual?.dur,
      expectedDurNs: bestExpected?.dur,
      jankType: bestActual?.jankType,
      jankTag: bestActual?.jankTag,
    };
  });
}

export async function loadSlotTreeEventsUpTo(
  engine: Engine,
  targetTs: bigint,
  upid: number,
): Promise<SlotTreeEvent[]> {
  await ensureComposeModules(engine, ['android.compose.slot_tree']);
  const res = await engine.query(`
    SELECT
      slice_id,
      ts,
      host_id,
      parent_host_id,
      parent_context_hash,
      composite_key_hash,
      parent_composite_key_hash,
      composite_key_hash_32,
      group_key,
      scope_id,
      node_id,
      display_name,
      is_full_snapshot_reset,
      removed_subtree,
      deactivated_subtree,
      host_disposed,
      replaced_composite_key_hash
    FROM android_compose_slot_tree_events
    WHERE upid = ${upid} AND ts <= ${targetTs.toString()}
    ORDER BY ts, slice_id
  `);
  const events: SlotTreeEvent[] = [];
  const it = res.iter({
    slice_id: NUM,
    ts: LONG,
    host_id: NUM,
    parent_host_id: NUM_NULL,
    parent_context_hash: LONG_NULL,
    composite_key_hash: LONG,
    parent_composite_key_hash: LONG,
    composite_key_hash_32: NUM,
    group_key: NUM,
    scope_id: NUM,
    node_id: NUM_NULL,
    display_name: STR,
    is_full_snapshot_reset: NUM,
    removed_subtree: NUM,
    deactivated_subtree: NUM,
    host_disposed: NUM,
    replaced_composite_key_hash: LONG_NULL,
  });
  for (; it.valid(); it.next()) {
    events.push({
      sliceId: it.slice_id,
      ts: it.ts,
      hostId: it.host_id,
      parentHostId: it.parent_host_id ?? undefined,
      parentContextHash: it.parent_context_hash ?? undefined,
      compositeKeyHash: it.composite_key_hash,
      parentCompositeKeyHash: it.parent_composite_key_hash,
      compositeKeyHash32: it.composite_key_hash_32,
      groupKey: it.group_key,
      scopeId: it.scope_id,
      nodeId: it.node_id ?? undefined,
      displayName: it.display_name,
      isFullSnapshotReset: it.is_full_snapshot_reset !== 0,
      removedSubtree: it.removed_subtree !== 0,
      deactivatedSubtree: it.deactivated_subtree !== 0,
      hostDisposed: it.host_disposed !== 0,
      replacedCompositeKeyHash: it.replaced_composite_key_hash ?? undefined,
    });
  }
  return events;
}

export async function loadRecomposeSpansForPass(
  engine: Engine,
  passId: bigint,
  upid: number,
): Promise<ComposeRecomposeSpanRow[]> {
  await ensureComposeModules(engine, ['android.compose.recompose']);
  const res = await engine.query(`
    SELECT
      slice_id,
      parent_slice_id,
      track_name,
      ts,
      dur,
      name,
      pass_id,
      host_id,
      composite_key_hash,
      parent_composite_key_hash,
      group_key,
      is_groupless,
      status,
      paused_duration_ns,
      real_duration_ns,
      real_start_ns,
      active_start_ns,
      dirty1,
      dirty2,
      invalidating_state_ids_csv,
      flow_in_ids_csv
    FROM android_compose_recompose_spans
    WHERE upid = ${upid} AND pass_id = ${passId.toString()}
    ORDER BY ts, slice_id
  `);
  const rows: ComposeRecomposeSpanRow[] = [];
  const it = res.iter({
    slice_id: NUM,
    parent_slice_id: NUM_NULL,
    track_name: STR,
    ts: LONG,
    dur: LONG,
    name: STR,
    pass_id: LONG,
    host_id: NUM,
    composite_key_hash: LONG,
    parent_composite_key_hash: LONG,
    group_key: NUM,
    is_groupless: NUM,
    status: STR,
    paused_duration_ns: LONG,
    real_duration_ns: LONG_NULL,
    real_start_ns: LONG_NULL,
    active_start_ns: LONG_NULL,
    dirty1: NUM,
    dirty2: NUM,
    invalidating_state_ids_csv: STR_NULL,
    flow_in_ids_csv: STR_NULL,
  });
  for (; it.valid(); it.next()) {
    rows.push({
      sliceId: it.slice_id,
      parentSliceId: it.parent_slice_id ?? undefined,
      ts: it.ts,
      dur: it.dur,
      name: it.name,
      trackName: it.track_name.length > 0 ? it.track_name : undefined,
      passId: it.pass_id,
      hostId: it.host_id,
      compositeKeyHash: it.composite_key_hash,
      parentCompositeKeyHash: it.parent_composite_key_hash,
      groupKey: it.group_key,
      isGroupless: it.is_groupless !== 0,
      status: normalizeGroupStatus(it.status),
      overheadNs: it.paused_duration_ns,
      pausedDurationNs: it.paused_duration_ns,
      realDurationNs: it.real_duration_ns ?? undefined,
      realStartNs: it.real_start_ns ?? undefined,
      activeStartNs: it.active_start_ns ?? undefined,
      dirty1: it.dirty1,
      dirty2: it.dirty2,
      invalidatingStateIds: parseCsvIntList(it.invalidating_state_ids_csv),
      incomingFlowSliceIds: parseCsvIntList(it.flow_in_ids_csv),
    });
  }
  return rows;
}

export async function loadApplySpansForPass(
  engine: Engine,
  passId: bigint,
  matchByRecomposePassId: boolean,
  upid: number,
): Promise<ComposeApplySpanRow[]> {
  await ensureComposeModules(engine, ['android.compose.apply']);
  const filterCol = matchByRecomposePassId ? 'recompose_pass_id' : 'pass_id';
  const res = await engine.query(`
    SELECT
      slice_id,
      parent_slice_id,
      track_name,
      ts,
      dur,
      name,
      pass_id,
      recompose_pass_id,
      host_id,
      kind,
      composite_key_hash,
      node_id,
      paused_duration_ns,
      real_duration_ns,
      real_start_ns,
      active_start_ns,
      launched_effect_slice_id
    FROM android_compose_apply_ops
    WHERE upid = ${upid} AND ${filterCol} = ${passId.toString()}
    ORDER BY ts, slice_id
  `);
  const rows: ComposeApplySpanRow[] = [];
  const it = res.iter({
    slice_id: NUM,
    parent_slice_id: NUM_NULL,
    track_name: STR,
    ts: LONG,
    dur: LONG,
    name: STR,
    pass_id: LONG,
    recompose_pass_id: LONG_NULL,
    host_id: NUM,
    kind: STR,
    composite_key_hash: LONG,
    node_id: NUM_NULL,
    paused_duration_ns: LONG,
    real_duration_ns: LONG_NULL,
    real_start_ns: LONG_NULL,
    active_start_ns: LONG_NULL,
    launched_effect_slice_id: NUM_NULL,
  });
  for (; it.valid(); it.next()) {
    rows.push({
      sliceId: it.slice_id,
      parentSliceId: it.parent_slice_id ?? undefined,
      ts: it.ts,
      dur: it.dur,
      name: it.name,
      trackName: it.track_name.length > 0 ? it.track_name : undefined,
      passId: it.pass_id,
      recomposePassId: it.recompose_pass_id ?? undefined,
      hostId: it.host_id,
      kind: normalizeApplyOpKind(it.kind),
      compositeKeyHash: it.composite_key_hash,
      nodeId: it.node_id ?? undefined,
      pausedDurationNs: it.paused_duration_ns,
      realDurationNs: it.real_duration_ns ?? undefined,
      realStartNs: it.real_start_ns ?? undefined,
      activeStartNs: it.active_start_ns ?? undefined,
      launchedEffectSliceId: it.launched_effect_slice_id ?? undefined,
    });
  }
  return rows;
}

export async function loadUiSpansForPass(
  engine: Engine,
  passId: bigint,
  upid: number,
): Promise<ComposeUiSpanRow[]> {
  await ensureComposeModules(engine, ['android.compose.ui']);
  const res = await engine.query(`
    SELECT
      slice_id,
      parent_slice_id,
      track_name,
      ts,
      dur,
      name,
      pass_id,
      owner_id,
      pass_kind,
      role,
      status,
      node_id,
      parent_node_id,
      semantics_id,
      composite_key_hash_32,
      owning_layer_node_id,
      paused_duration_ns,
      real_duration_ns,
      real_start_ns,
      active_start_ns,
      causes_csv,
      invalidating_state_ids_csv,
      flow_in_ids_csv
    FROM android_compose_ui_spans
    WHERE upid = ${upid} AND pass_id = ${passId.toString()}
    ORDER BY ts, slice_id
  `);
  const rows: ComposeUiSpanRow[] = [];
  const it = res.iter({
    slice_id: NUM,
    parent_slice_id: NUM_NULL,
    track_name: STR,
    ts: LONG,
    dur: LONG,
    name: STR,
    pass_id: LONG,
    owner_id: NUM,
    pass_kind: STR,
    role: STR,
    status: STR,
    node_id: NUM,
    parent_node_id: NUM_NULL,
    semantics_id: NUM_NULL,
    composite_key_hash_32: NUM,
    owning_layer_node_id: NUM_NULL,
    paused_duration_ns: LONG,
    real_duration_ns: LONG_NULL,
    real_start_ns: LONG_NULL,
    active_start_ns: LONG_NULL,
    causes_csv: STR_NULL,
    invalidating_state_ids_csv: STR_NULL,
    flow_in_ids_csv: STR_NULL,
  });
  for (; it.valid(); it.next()) {
    rows.push({
      sliceId: it.slice_id,
      parentSliceId: it.parent_slice_id ?? undefined,
      ts: it.ts,
      dur: it.dur,
      name: it.name,
      trackName: it.track_name.length > 0 ? it.track_name : undefined,
      passId: it.pass_id,
      ownerId: it.owner_id,
      passKind: normalizePassKind(it.pass_kind),
      role: normalizeUiSpanRole(it.role),
      status: normalizeUiNodeStatus(it.status),
      nodeId: it.node_id,
      parentNodeId: it.parent_node_id ?? undefined,
      semanticsId: it.semantics_id ?? undefined,
      compositeKeyHash32: it.composite_key_hash_32,
      owningLayerNodeId: it.owning_layer_node_id ?? undefined,
      overheadNs: it.paused_duration_ns,
      pausedDurationNs: it.paused_duration_ns,
      realDurationNs: it.real_duration_ns ?? undefined,
      realStartNs: it.real_start_ns ?? undefined,
      activeStartNs: it.active_start_ns ?? undefined,
      causes: parseCsvCauseList(it.causes_csv),
      invalidatingStateIds: parseCsvIntList(it.invalidating_state_ids_csv),
      incomingFlowSliceIds: parseCsvIntList(it.flow_in_ids_csv),
    });
  }
  return rows;
}

export async function loadClockStateSpansForRanges(
  engine: Engine,
  upid: number,
  ranges: ReadonlyArray<{readonly startTs: bigint; readonly endTs: bigint}>,
): Promise<ComposeClockStateSpan[]> {
  const validRanges = ranges.filter((r) => r.endTs > r.startTs);
  if (validRanges.length === 0) return [];

  await ensureComposeModules(engine, ['android.compose.clock']);

  const rangeClauses = validRanges
    .map(
      (r) =>
        `(ts < ${r.endTs.toString()} AND (ts + dur) > ${r.startTs.toString()})`,
    )
    .join(' OR ');

  const res = await engine.query(`
    SELECT
      slice_id,
      track_name,
      ts,
      dur,
      state
    FROM android_compose_clock_state
    WHERE upid = ${upid}
      AND (${rangeClauses})
    ORDER BY ts, slice_id
  `);
  const rows: ComposeClockStateSpan[] = [];
  const seenIds = new Set<number>();
  const it = res.iter({
    slice_id: NUM,
    track_name: STR,
    ts: LONG,
    dur: LONG,
    state: STR,
  });
  for (; it.valid(); it.next()) {
    if (seenIds.has(it.slice_id)) continue;
    seenIds.add(it.slice_id);
    if (it.state !== 'Running' && it.state !== 'Paused') continue;
    rows.push({
      sliceId: it.slice_id,
      ts: it.ts,
      dur: it.dur,
      state: it.state as ComposeClockState,
      trackName: it.track_name.length > 0 ? it.track_name : undefined,
    });
  }
  return rows;
}

export async function loadStateEventsForPass(
  engine: Engine,
  pass: ComposePassRow,
): Promise<ComposeStateEventRow[]> {
  await ensureComposeModules(engine, [
    'android.compose.state',
    'android.compose.recompose',
    'android.compose.ui',
  ]);
  const passIdStr = pass.passId.toString();
  const upid = pass.upid;
  const passEnd = pass.dur >= 0n ? pass.ts + pass.dur : pass.ts;
  const passEndStr = passEnd.toString();

  const res = await engine.query(`
    WITH pass_detail_slices AS (
      SELECT ${pass.sliceId} AS slice_id
      UNION
      SELECT slice_id
      FROM android_compose_recompose_spans
      WHERE upid = ${upid} AND pass_id = ${passIdStr}
      UNION
      SELECT slice_id
      FROM android_compose_ui_spans
      WHERE upid = ${upid} AND pass_id = ${passIdStr}
    ),
    referenced_state_ids AS (
      SELECT DISTINCT CAST(a.int_value AS INTEGER) AS state_id
      FROM android_compose_recompose_spans r
      JOIN slice s ON s.id = r.slice_id
      JOIN args a ON a.arg_set_id = s.arg_set_id
      WHERE r.upid = ${upid}
        AND r.pass_id = ${passIdStr}
        AND a.flat_key = 'compose_group.invalidating_state_ids'
        AND a.int_value IS NOT NULL
        AND a.int_value != 0
      UNION
      SELECT DISTINCT CAST(a.int_value AS INTEGER) AS state_id
      FROM android_compose_ui_spans u
      JOIN slice s ON s.id = u.slice_id
      JOIN args a ON a.arg_set_id = s.arg_set_id
      WHERE u.upid = ${upid}
        AND u.pass_id = ${passIdStr}
        AND a.flat_key = 'compose_ui_node.invalidating_state_ids'
        AND a.int_value IS NOT NULL
        AND a.int_value != 0
    ),
    in_pass_reads AS (
      SELECT se.slice_id
      FROM android_compose_state_events se
      WHERE se.upid = ${upid}
        AND se.pass_id = ${passIdStr}
        AND se.kind LIKE 'STATE_READ_%'
    ),
    flow_writes AS (
      SELECT DISTINCT se.slice_id
      FROM android_compose_state_events se
      JOIN flow f ON f.slice_out = se.slice_id
      JOIN pass_detail_slices pds ON pds.slice_id = f.slice_in
      WHERE se.upid = ${upid}
        AND se.kind IN ('STATE_WRITE', 'DIRECT_SCOPE_INVALIDATION', 'DIRECT_UI_INVALIDATION')
    ),
    all_target_state_ids AS (
      SELECT state_id FROM referenced_state_ids
      UNION
      SELECT se.state_id
      FROM flow_writes fw
      JOIN android_compose_state_events se USING (slice_id)
      WHERE se.state_id != 0
    ),
    prior_reads_for_inv AS (
      SELECT slice_id
      FROM (
        SELECT
          se.slice_id,
          ROW_NUMBER() OVER (
            PARTITION BY se.state_id, coalesce(se.indirect_state_id, 0)
            ORDER BY se.ts DESC, se.slice_id DESC
          ) AS rn
        FROM android_compose_state_events se
        JOIN all_target_state_ids tsi
          ON tsi.state_id = se.state_id OR tsi.state_id = se.indirect_state_id
        WHERE se.upid = ${upid}
          AND se.ts <= ${passEndStr}
          AND se.kind LIKE 'STATE_READ_%'
      )
      WHERE rn = 1
    ),
    latest_writes_for_inv AS (
      SELECT slice_id
      FROM (
        SELECT
          se.slice_id,
          ROW_NUMBER() OVER (
            PARTITION BY se.state_id
            ORDER BY se.ts DESC, se.slice_id DESC
          ) AS rn
        FROM android_compose_state_events se
        JOIN referenced_state_ids rsi ON rsi.state_id = se.state_id
        WHERE se.upid = ${upid}
          AND se.ts <= ${passEndStr}
          AND se.kind IN ('STATE_WRITE', 'DIRECT_SCOPE_INVALIDATION', 'DIRECT_UI_INVALIDATION')
      )
      WHERE rn = 1
    ),
    selected_ids AS (
      SELECT slice_id FROM in_pass_reads
      UNION
      SELECT slice_id FROM prior_reads_for_inv
      UNION
      SELECT slice_id FROM flow_writes
      UNION
      SELECT slice_id FROM latest_writes_for_inv
    )
    SELECT
      se.slice_id,
      se.track_id,
      se.ts,
      se.name,
      se.kind,
      se.pass_id,
      se.host_id,
      se.state_id,
      se.indirect_state_id,
      se.state_display_name,
      se.composite_key_hash,
      se.node_id,
      se.modifier_or_policy_name,
      se.paused_duration_ns,
      se.flow_out_ids_csv
    FROM android_compose_state_events se
    JOIN selected_ids sel USING (slice_id)
    ORDER BY se.ts, se.slice_id
  `);
  const rows: ComposeStateEventRow[] = [];
  const it = res.iter({
    slice_id: NUM,
    track_id: NUM,
    ts: LONG,
    name: STR,
    kind: STR,
    pass_id: LONG_NULL,
    host_id: NUM,
    state_id: NUM,
    indirect_state_id: NUM_NULL,
    state_display_name: STR,
    composite_key_hash: LONG_NULL,
    node_id: NUM_NULL,
    modifier_or_policy_name: STR_NULL,
    paused_duration_ns: LONG,
    flow_out_ids_csv: STR_NULL,
  });
  for (; it.valid(); it.next()) {
    rows.push({
      sliceId: it.slice_id,
      trackId: it.track_id,
      ts: it.ts,
      name: it.name,
      kind: normalizeStateEventKind(it.kind),
      passId: it.pass_id ?? undefined,
      hostId: it.host_id,
      stateId: it.state_id,
      indirectStateId: it.indirect_state_id ?? undefined,
      stateDisplayName: it.state_display_name,
      compositeKeyHash: it.composite_key_hash ?? undefined,
      nodeId: it.node_id ?? undefined,
      modifierOrPolicyName: it.modifier_or_policy_name ?? undefined,
      listenerOverheadNs: it.paused_duration_ns,
      pausedDurationNs: it.paused_duration_ns,
      outgoingFlowSliceIds: parseCsvIntList(it.flow_out_ids_csv),
    });
  }
  return rows;
}

export async function queryCallstackForSlice(
  engine: Engine,
  sliceId: number,
): Promise<CallstackFrame[]> {
  await ensureComposeModules(engine, ['android.compose.state']);
  const res = await engine.query(`
    SELECT
      name,
      source_file AS sourceFile,
      line_number AS lineNumber
    FROM android_compose_callstack_for_slice(${sliceId})
    ORDER BY depth DESC
  `);
  const frames: CallstackFrame[] = [];
  const it = res.iter({
    name: STR_NULL,
    sourceFile: STR_NULL,
    lineNumber: NUM_NULL,
  });
  let idx = 0;
  for (; it.valid(); it.next()) {
    frames.push({
      index: idx++,
      name: it.name ?? '<unknown>',
      sourceFile: it.sourceFile ?? undefined,
      lineNumber: it.lineNumber ?? undefined,
    });
  }
  return frames;
}

export interface SelectedSliceMatch {
  readonly primaryPass?: ComposePassRow;
  /** Backwards-compatible alias for primaryPass. */
  readonly pass?: ComposePassRow;
  readonly siblingPassesInSlice: ReadonlyArray<ComposePassRow>;
  readonly clickedSliceName?: string;
  readonly clickedSliceDur?: bigint;
  readonly stateWriteSliceId?: number;
  readonly focusStateId?: number;
  readonly focusDirectSliceId?: number;
  readonly focusApplyPhaseName?: string;
  readonly focusComposableName?: string;
  readonly focusComposableTs?: bigint;
  readonly focusComposableDur?: bigint;
  readonly selectedNodeSliceId?: number;
  readonly preferredSubview?: ProfilerSubview;
}

const APPLY_EFFECT_ATRACE_NAMES = new Set<string>([
  'Compose:onRemembered',
  'Compose:onForgotten',
  'Compose:sideeffects',
  'Compose:abandons',
  'Compose:unobserve',
]);

function sameThreadAndProcess(
  p: ComposePassRow,
  upid: number | null,
  utid: number | null,
): boolean {
  if (upid !== null && p.upid !== upid) return false;
  if (utid !== null && p.utid !== undefined && p.utid !== utid) return false;
  return true;
}

function filterOverlappingPasses(
  all: ReadonlyArray<ComposePassRow>,
  upid: number | null,
  utid: number | null,
  sStart: bigint,
  sEnd: bigint,
  kinds: ReadonlyArray<ComposePassKind>,
): ComposePassRow[] {
  const kindSet = new Set<ComposePassKind>(kinds);
  const overlapping: ComposePassRow[] = [];
  const contained: ComposePassRow[] = [];
  for (const p of all) {
    if (!kindSet.has(p.passKind)) continue;
    if (!sameThreadAndProcess(p, upid, utid)) continue;
    const pEnd = p.ts + (p.dur > 0n ? p.dur : 0n);
    if (
      p.ts <= sEnd + OVERLAP_EPSILON_NS &&
      pEnd + OVERLAP_EPSILON_NS >= sStart
    ) {
      overlapping.push(p);
      if (
        p.ts >= sStart - OVERLAP_EPSILON_NS &&
        pEnd <= sEnd + OVERLAP_EPSILON_NS
      ) {
        contained.push(p);
      }
    }
  }
  return contained.length > 0 ? contained : overlapping;
}

export async function findPassForSelectedSlice(
  engine: Engine,
  sliceId: number,
  expectedTrackIds?: ReadonlyArray<number>,
  cachedPasses?: ReadonlyArray<ComposePassRow>,
): Promise<SelectedSliceMatch> {
  if (expectedTrackIds !== undefined && expectedTrackIds.length > 0) {
    const trackCheck = await engine.query(`
      SELECT 1
      FROM slice
      WHERE id = ${sliceId}
        AND track_id IN (${expectedTrackIds.join(',')})
      LIMIT 1
    `);
    if (trackCheck.numRows() === 0) {
      return {siblingPassesInSlice: []};
    }
  }

  const sliceRes = await engine.query(`
    SELECT
      s.id AS slice_id,
      s.track_id AS track_id,
      s.ts AS ts,
      s.dur AS dur,
      coalesce(s.name, '') AS name,
      tt.utid AS utid,
      coalesce(th.upid, pt.upid, ppt.upid) AS upid,
      coalesce(st.name, '') AS track_name
    FROM slice s
    LEFT JOIN track st ON st.id = s.track_id
    LEFT JOIN thread_track tt ON tt.id = s.track_id
    LEFT JOIN thread th ON th.utid = tt.utid
    LEFT JOIN process_track pt ON pt.id = s.track_id
    LEFT JOIN process_track ppt ON ppt.id = st.parent_id
    WHERE s.id = ${sliceId}
    LIMIT 1
  `);
  if (sliceRes.numRows() === 0) {
    return {siblingPassesInSlice: []};
  }
  const sRow = sliceRes.firstRow({
    slice_id: NUM,
    track_id: NUM,
    ts: LONG,
    dur: LONG,
    name: STR,
    utid: NUM_NULL,
    upid: NUM_NULL,
    track_name: STR,
  });

  const all = cachedPasses ?? (await loadAllComposePasses(engine));

  // Case D1: Direct android_compose_passes slice match
  const directPass = all.find((p) => p.sliceId === sliceId);
  if (directPass) {
    return {
      primaryPass: directPass,
      pass: directPass,
      siblingPassesInSlice: [directPass],
      clickedSliceName: directPass.atraceName ?? directPass.name,
      clickedSliceDur: directPass.dur,
    };
  }

  // Case B: State write / direct invalidation / state read event in android_compose_state_events
  await ensureComposeModules(engine, ['android.compose.state']);
  const stateRes = await engine.query(`
    SELECT
      se.slice_id,
      se.upid,
      se.kind,
      se.pass_id,
      se.state_id,
      se.flow_out_ids_csv
    FROM android_compose_state_events se
    WHERE se.slice_id = ${sliceId}
    LIMIT 1
  `);
  if (stateRes.numRows() > 0) {
    const row = stateRes.firstRow({
      slice_id: NUM,
      upid: NUM,
      kind: STR,
      pass_id: LONG_NULL,
      state_id: NUM,
      flow_out_ids_csv: STR_NULL,
    });
    const kind = normalizeStateEventKind(row.kind);
    const isWriteOrDirect =
      kind === 'STATE_WRITE' ||
      kind === 'DIRECT_SCOPE_INVALIDATION' ||
      kind === 'DIRECT_UI_INVALIDATION';

    const resolveFlowTargetPass = async (): Promise<
      ComposePassRow | undefined
    > => {
      const flowTargets = parseCsvIntList(row.flow_out_ids_csv);
      if (flowTargets.length === 0) return undefined;
      await ensureComposeModules(engine, [
        'android.compose.passes',
        'android.compose.recompose',
        'android.compose.ui',
        'android.compose.apply',
      ]);
      const targetCsv = flowTargets.join(',');
      const passHit = await engine.query(`
        SELECT upid, pass_id FROM android_compose_passes WHERE upid = ${row.upid} AND slice_id IN (${targetCsv})
        UNION ALL
        SELECT upid, pass_id FROM android_compose_recompose_spans WHERE upid = ${row.upid} AND slice_id IN (${targetCsv})
        UNION ALL
        SELECT upid, pass_id FROM android_compose_ui_spans WHERE upid = ${row.upid} AND slice_id IN (${targetCsv})
        UNION ALL
        SELECT upid, pass_id FROM android_compose_apply_ops WHERE upid = ${row.upid} AND slice_id IN (${targetCsv})
        LIMIT 1
      `);
      if (passHit.numRows() > 0) {
        const hitRow = passHit.firstRow({upid: NUM, pass_id: LONG});
        return all.find(
          (p) => p.upid === hitRow.upid && p.passId === hitRow.pass_id,
        );
      }
      return undefined;
    };

    const resolveDirectPassId = (): ComposePassRow | undefined => {
      if (row.pass_id === null) return undefined;
      return all.find((p) => p.upid === row.upid && p.passId === row.pass_id);
    };

    let matchedPass: ComposePassRow | undefined;
    if (isWriteOrDirect) {
      matchedPass =
        (await resolveFlowTargetPass()) ??
        resolveDirectPassId() ??
        all.find((p) => p.upid === row.upid && p.ts >= sRow.ts);
    } else {
      matchedPass =
        resolveDirectPassId() ??
        (await resolveFlowTargetPass()) ??
        all.find((p) => p.upid === row.upid && p.ts >= sRow.ts);
    }

    if (matchedPass) {
      return {
        primaryPass: matchedPass,
        pass: matchedPass,
        siblingPassesInSlice: [matchedPass],
        clickedSliceName: sRow.name,
        clickedSliceDur: sRow.dur,
        stateWriteSliceId: isWriteOrDirect ? row.slice_id : undefined,
        focusStateId:
          isWriteOrDirect && row.state_id !== 0 ? row.state_id : undefined,
        focusDirectSliceId:
          kind === 'DIRECT_SCOPE_INVALIDATION' ||
          kind === 'DIRECT_UI_INVALIDATION'
            ? row.slice_id
            : undefined,
        preferredSubview: isWriteOrDirect
          ? isUiPass(matchedPass.passKind)
            ? 'ui_requests'
            : 'invalidating_writes'
          : undefined,
      };
    }
  }

  // Case D2: Auxiliary span click (RecomposeDetails / ApplyDetails / UiDetails)
  await ensureComposeModules(engine, [
    'android.compose.recompose',
    'android.compose.apply',
    'android.compose.ui',
  ]);
  const auxHit = await engine.query(`
    SELECT upid, pass_id, slice_id FROM android_compose_recompose_spans WHERE slice_id = ${sliceId}
    UNION ALL
    SELECT upid, pass_id, slice_id FROM android_compose_apply_ops WHERE slice_id = ${sliceId}
    UNION ALL
    SELECT upid, pass_id, slice_id FROM android_compose_ui_spans WHERE slice_id = ${sliceId}
    LIMIT 1
  `);
  if (auxHit.numRows() > 0) {
    const row = auxHit.firstRow({upid: NUM, pass_id: LONG, slice_id: NUM});
    const hitPass = all.find(
      (p) => p.upid === row.upid && p.passId === row.pass_id,
    );
    return {
      primaryPass: hitPass,
      pass: hitPass,
      siblingPassesInSlice: hitPass ? [hitPass] : [],
      clickedSliceName: sRow.name,
      clickedSliceDur: sRow.dur,
      selectedNodeSliceId: row.slice_id,
    };
  }

  const sStart = sRow.ts;
  const sEnd = sRow.ts + (sRow.dur > 0n ? sRow.dur : 0n);

  // Case A: Standard system atrace slice on the same thread & process
  if (!isAuxiliaryTrackName(sRow.track_name)) {
    const name = sRow.name;
    let siblingPasses: ComposePassRow[] = [];
    let primary: ComposePassRow | undefined;
    let preferredSubview: ProfilerSubview | undefined;
    let focusApplyPhaseName: string | undefined;

    if (name === 'Compose:recompose') {
      siblingPasses = filterOverlappingPasses(
        all,
        sRow.upid,
        sRow.utid,
        sStart,
        sEnd,
        ['COMPOSE_PASS_RECOMPOSE', 'COMPOSE_PASS_PAUSABLE_RECOMPOSE'],
      );
      primary = siblingPasses[0];
      preferredSubview = 'recompose_stack';
    } else if (name === 'Recomposer:recompose') {
      siblingPasses = filterOverlappingPasses(
        all,
        sRow.upid,
        sRow.utid,
        sStart,
        sEnd,
        [
          'COMPOSE_PASS_RECOMPOSE',
          'COMPOSE_PASS_PAUSABLE_RECOMPOSE',
          'COMPOSE_PASS_APPLY',
          'COMPOSE_PASS_APPLY_LATE',
          'COMPOSE_PASS_PAUSED_APPLY',
          'COMPOSE_PASS_RECORD_CHANGES',
        ],
      );
      const recomposeOnly = siblingPasses.filter((p) =>
        isRecomposePass(p.passKind),
      );
      if (recomposeOnly.length > 0) {
        primary = recomposeOnly.reduce((a, b) => {
          const scoreA = (a.recomposedCount ?? 0) + (a.invalidatedCount ?? 0);
          const scoreB = (b.recomposedCount ?? 0) + (b.invalidatedCount ?? 0);
          return scoreB > scoreA ? b : a;
        });
        preferredSubview = 'recompose_stack';
      } else {
        primary = siblingPasses[0];
        preferredSubview = 'apply_effects';
      }
    } else if (name === 'AndroidOwner:outOfFrameExecutor') {
      siblingPasses = filterOverlappingPasses(
        all,
        sRow.upid,
        sRow.utid,
        sStart,
        sEnd,
        [
          'COMPOSE_PASS_PAUSABLE_RECOMPOSE',
          'COMPOSE_PASS_RECORD_CHANGES',
          'COMPOSE_PASS_PAUSED_APPLY',
          'COMPOSE_PASS_APPLY',
          'COMPOSE_PASS_DEACTIVATE',
          'COMPOSE_PASS_RECOMPOSE',
        ],
      );
      primary =
        siblingPasses.find(
          (p) =>
            p.passKind === 'COMPOSE_PASS_PAUSABLE_RECOMPOSE' ||
            p.passKind === 'COMPOSE_PASS_RECOMPOSE',
        ) ?? siblingPasses[0];
      preferredSubview =
        primary !== undefined && isApplyPass(primary.passKind)
          ? 'apply_effects'
          : 'recompose_stack';
    } else if (
      name === 'Compose:applyChanges' ||
      name === 'Compose:recordChanges' ||
      name === 'PausedComposition:applyChanges' ||
      name === 'Compose:insertMovableContent' ||
      name === 'Compose:deactivate' ||
      name === 'Compose:Composer.dispose'
    ) {
      const targetKinds: ComposePassKind[] =
        name === 'Compose:recordChanges'
          ? ['COMPOSE_PASS_RECORD_CHANGES', 'COMPOSE_PASS_APPLY']
          : name === 'PausedComposition:applyChanges'
            ? ['COMPOSE_PASS_PAUSED_APPLY', 'COMPOSE_PASS_APPLY']
            : name === 'Compose:insertMovableContent'
              ? ['COMPOSE_PASS_APPLY_LATE', 'COMPOSE_PASS_APPLY']
              : name === 'Compose:deactivate' ||
                  name === 'Compose:Composer.dispose'
                ? ['COMPOSE_PASS_DEACTIVATE', 'COMPOSE_PASS_APPLY']
                : [
                    'COMPOSE_PASS_APPLY',
                    'COMPOSE_PASS_PAUSED_APPLY',
                    'COMPOSE_PASS_APPLY_LATE',
                  ];
      siblingPasses = filterOverlappingPasses(
        all,
        sRow.upid,
        sRow.utid,
        sStart,
        sEnd,
        targetKinds,
      );
      primary = siblingPasses[0];
      preferredSubview = 'apply_effects';
    } else if (APPLY_EFFECT_ATRACE_NAMES.has(name)) {
      const applyKinds: ComposePassKind[] = [
        'COMPOSE_PASS_APPLY',
        'COMPOSE_PASS_APPLY_LATE',
        'COMPOSE_PASS_PAUSED_APPLY',
        'COMPOSE_PASS_DEACTIVATE',
        'COMPOSE_PASS_RECORD_CHANGES',
      ];
      siblingPasses = filterOverlappingPasses(
        all,
        sRow.upid,
        sRow.utid,
        sStart,
        sEnd,
        applyKinds,
      );
      if (siblingPasses.length === 0) {
        // Adjacent apply pass on same thread within 2 ms
        const windowNs = 2_000_000n;
        const adjacent = all.filter((p) => {
          if (!isApplyPass(p.passKind)) return false;
          if (!sameThreadAndProcess(p, sRow.upid, sRow.utid)) return false;
          const pEnd = p.ts + (p.dur > 0n ? p.dur : 0n);
          return p.ts <= sEnd + windowNs && pEnd + windowNs >= sStart;
        });
        if (adjacent.length > 0) {
          adjacent.sort((a, b) => {
            const distA = a.ts > sStart ? a.ts - sStart : sStart - a.ts;
            const distB = b.ts > sStart ? b.ts - sStart : sStart - b.ts;
            return distA < distB ? -1 : distA > distB ? 1 : 0;
          });
          siblingPasses = [adjacent[0]!];
        }
      }
      primary = siblingPasses[0];
      preferredSubview = 'apply_effects';
      focusApplyPhaseName = name;
    } else if (
      name === 'measure' ||
      name === 'AndroidOwner:onMeasure' ||
      name === 'Compose:measure' ||
      name === 'Compose:remeasure'
    ) {
      siblingPasses = filterOverlappingPasses(
        all,
        sRow.upid,
        sRow.utid,
        sStart,
        sEnd,
        ['COMPOSE_PASS_MEASURE', 'COMPOSE_PASS_LOOKAHEAD_MEASURE'],
      );
      primary =
        siblingPasses.find((p) => p.passKind === 'COMPOSE_PASS_MEASURE') ??
        siblingPasses[0];
      preferredSubview = 'ui_tree';
    } else if (
      name === 'Compose:lookaheadMeasure' ||
      name === 'Compose:lookaheadRemeasure'
    ) {
      siblingPasses = filterOverlappingPasses(
        all,
        sRow.upid,
        sRow.utid,
        sStart,
        sEnd,
        ['COMPOSE_PASS_LOOKAHEAD_MEASURE'],
      );
      primary = siblingPasses[0];
      preferredSubview = 'ui_tree';
    } else if (
      name === 'layout' ||
      name === 'AndroidOwner:onLayout' ||
      name === 'Compose:layout'
    ) {
      siblingPasses = filterOverlappingPasses(
        all,
        sRow.upid,
        sRow.utid,
        sStart,
        sEnd,
        [
          'COMPOSE_PASS_LAYOUT',
          'COMPOSE_PASS_LOOKAHEAD_LAYOUT',
          'COMPOSE_PASS_MEASURE',
        ],
      );
      primary =
        siblingPasses.find((p) => p.passKind === 'COMPOSE_PASS_LAYOUT') ??
        siblingPasses.find(
          (p) => p.passKind === 'COMPOSE_PASS_LOOKAHEAD_LAYOUT',
        ) ??
        siblingPasses[0];
      preferredSubview = 'ui_tree';
    } else if (name === 'Compose:lookaheadLayout') {
      siblingPasses = filterOverlappingPasses(
        all,
        sRow.upid,
        sRow.utid,
        sStart,
        sEnd,
        ['COMPOSE_PASS_LOOKAHEAD_LAYOUT'],
      );
      primary = siblingPasses[0];
      preferredSubview = 'ui_tree';
    } else if (
      name === 'AndroidOwner:measureAndLayout' ||
      name === 'Compose:semantics:measureAndLayout'
    ) {
      siblingPasses = filterOverlappingPasses(
        all,
        sRow.upid,
        sRow.utid,
        sStart,
        sEnd,
        [
          'COMPOSE_PASS_LOOKAHEAD_MEASURE',
          'COMPOSE_PASS_MEASURE',
          'COMPOSE_PASS_LOOKAHEAD_LAYOUT',
          'COMPOSE_PASS_LAYOUT',
        ],
      );
      primary =
        siblingPasses.find(
          (p) =>
            p.passKind === 'COMPOSE_PASS_MEASURE' &&
            (p.executedNodeCount ?? 0) > 0,
        ) ??
        siblingPasses.find((p) => p.passKind === 'COMPOSE_PASS_MEASURE') ??
        siblingPasses.find((p) => p.passKind === 'COMPOSE_PASS_LAYOUT') ??
        siblingPasses.find(
          (p) => p.passKind === 'COMPOSE_PASS_LOOKAHEAD_MEASURE',
        ) ??
        siblingPasses[0];
      preferredSubview = 'ui_tree';
    } else if (name === 'draw' || name === 'AndroidOwner:draw') {
      siblingPasses = filterOverlappingPasses(
        all,
        sRow.upid,
        sRow.utid,
        sStart,
        sEnd,
        [
          'COMPOSE_PASS_DRAW',
          'COMPOSE_PASS_LOOKAHEAD_MEASURE',
          'COMPOSE_PASS_MEASURE',
          'COMPOSE_PASS_LOOKAHEAD_LAYOUT',
          'COMPOSE_PASS_LAYOUT',
        ],
      );
      primary =
        siblingPasses.find((p) => p.passKind === 'COMPOSE_PASS_DRAW') ??
        siblingPasses[0];
      preferredSubview = 'ui_tree';
    } else if (
      name === 'Compose:applyObservers' ||
      name === 'Recomposer:animation' ||
      name === 'animation'
    ) {
      siblingPasses = filterOverlappingPasses(
        all,
        sRow.upid,
        sRow.utid,
        sStart,
        sEnd,
        ['COMPOSE_PASS_LAYER_PARAMS'],
      );
      primary = siblingPasses[0];
      preferredSubview = 'ui_tree';
    }

    if (primary) {
      return {
        primaryPass: primary,
        pass: primary,
        siblingPassesInSlice: siblingPasses,
        clickedSliceName: name,
        clickedSliceDur: sRow.dur,
        focusApplyPhaseName,
        preferredSubview,
      };
    }

    // Case C: Clicked a @Composable slice on the in-process tracing-wire track
    // nested inside a RECOMPOSE / PAUSABLE_RECOMPOSE pass on the same thread track.
    if (
      name.length > 0 &&
      !name.startsWith('Choreographer#') &&
      name !== 'Compose:LaunchedEffect' &&
      name !== 'traversal' &&
      name !== 'DrawFrames' &&
      !name.startsWith('binder ')
    ) {
      const recomposeMatches = all.filter((p) => {
        if (!isRecomposePass(p.passKind)) return false;
        if (p.trackId !== sRow.track_id) return false;
        if (!sameThreadAndProcess(p, sRow.upid, sRow.utid)) return false;
        const pEnd = p.ts + (p.dur > 0n ? p.dur : 0n);
        return (
          p.ts <= sEnd + OVERLAP_EPSILON_NS &&
          pEnd + OVERLAP_EPSILON_NS >= sStart
        );
      });
      if (recomposeMatches.length > 0) {
        const recomposePass = recomposeMatches[0]!;
        return {
          primaryPass: recomposePass,
          pass: recomposePass,
          siblingPassesInSlice: [recomposePass],
          clickedSliceName: name,
          clickedSliceDur: sRow.dur,
          focusComposableName: name,
          focusComposableTs: sRow.ts,
          focusComposableDur: sRow.dur,
          preferredSubview: 'recompose_stack',
        };
      }
    }
  }

  // Case E: Unrelated system/app slice — keep standard Current Selection untouched.
  return {siblingPassesInSlice: []};
}

export async function findUserVisibleComposableSlice(
  engine: Engine,
  pass: ComposePassRow,
  nodeLabel: string,
  nodeTs: bigint,
  nodeDurNs: bigint,
): Promise<{sliceId: number; ts: bigint} | undefined> {
  await ensureComposeModules(engine, ['android.compose.passes']);
  const shortLabel = formatFlameBarLabel(nodeLabel);
  const cleanLabel = cleanUiSliceLabel(nodeLabel);
  const winStart = (nodeTs - 100_000n).toString();
  const winEnd = (
    nodeTs +
    (nodeDurNs > 0n ? nodeDurNs : 0n) +
    100_000n
  ).toString();
  const trackPred =
    pass.utid !== undefined
      ? `tt.utid = ${pass.utid}`
      : `s.track_id = ${pass.trackId}`;

  const res = await engine.query(`
    SELECT
      s.id AS slice_id,
      s.track_id AS track_id,
      s.ts AS ts,
      s.dur AS dur,
      coalesce(s.name, '') AS name,
      coalesce(t.name, '') AS track_name
    FROM slice s
    LEFT JOIN track t ON t.id = s.track_id
    LEFT JOIN thread_track tt ON tt.id = s.track_id
    LEFT JOIN android_compose_passes cp ON cp.slice_id = s.id
    WHERE ${trackPred}
      AND s.ts <= ${winEnd}
      AND (s.ts + CASE WHEN s.dur > 0 THEN s.dur ELSE 0 END) >= ${winStart}
      AND cp.slice_id IS NULL
      AND s.name IS NOT NULL
      AND s.name != ''
    ORDER BY s.ts, s.id
    LIMIT 250
  `);

  let best:
    {sliceId: number; ts: bigint; score: number; dist: bigint} | undefined;
  const it = res.iter({
    slice_id: NUM,
    track_id: NUM,
    ts: LONG,
    dur: LONG,
    name: STR,
    track_name: STR,
  });
  for (; it.valid(); it.next()) {
    if (isAuxiliaryTrackName(it.track_name)) continue;
    const rawName = it.name;
    const rawClean = cleanUiSliceLabel(rawName);
    const rawShort = formatFlameBarLabel(rawName);
    let score = 0;
    if (rawClean === cleanLabel || rawName === nodeLabel) score += 100;
    else if (rawShort === shortLabel) score += 80;
    else if (
      shortLabel.length > 0 &&
      (rawName.includes(shortLabel) || cleanLabel.includes(rawShort))
    ) {
      score += 40;
    } else {
      continue;
    }
    if (it.track_id === pass.trackId) score += 20;
    const dist = it.ts >= nodeTs ? it.ts - nodeTs : nodeTs - it.ts;
    if (
      best === undefined ||
      score > best.score ||
      (score === best.score && dist < best.dist)
    ) {
      best = {sliceId: it.slice_id, ts: it.ts, score, dist};
    }
  }
  return best ? {sliceId: best.sliceId, ts: best.ts} : undefined;
}
