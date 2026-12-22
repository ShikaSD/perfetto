--
-- Copyright 2026 The Android Open Source Project
--
-- Licensed under the Apache License, Version 2.0 (the "License");
-- you may not use this file except in compliance with the License.
-- You may obtain a copy of the License at
--
--     https://www.apache.org/licenses/LICENSE-2.0
--
-- Unless required by applicable law or agreed to in writing, software
-- distributed under the License is distributed on an "AS IS" BASIS,
-- WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
-- See the License for the specific language governing permissions and
-- limitations under the License.

INCLUDE PERFETTO MODULE android.compose.apply;

INCLUDE PERFETTO MODULE android.compose.internal;

INCLUDE PERFETTO MODULE android.compose.passes;

INCLUDE PERFETTO MODULE android.compose.recompose;

INCLUDE PERFETTO MODULE android.compose.ui;

INCLUDE PERFETTO MODULE callstacks.stack_profile;

INCLUDE PERFETTO MODULE graphs.scan;

-- Snapshot state reads, state writes, and direct scope/UI invalidation events
-- emitted by Compose UI Profiler, enriched with thread/process context, leaf
-- callsite frames, and outgoing flow slice IDs.
CREATE PERFETTO TABLE android_compose_state_events(
  -- State event slice ID.
  slice_id ID(slice.id),
  -- Track ID on which the state event was emitted.
  track_id JOINID(track.id),
  -- Thread ID of the writer/reader thread (inferred from `android_compose_passes` via `(upid, pass_id)` when auxiliary track is process-scoped).
  utid JOINID(thread.id),
  -- Thread name of the writer/reader thread, if known.
  thread_name STRING,
  -- OS thread ID (`tid`), if known.
  tid LONG,
  -- Process ID.
  upid JOINID(process.id),
  -- Event timestamp.
  ts TIMESTAMP,
  -- Slice label (e.g. `State write of ...`).
  name STRING,
  -- Event kind (`STATE_WRITE`, `STATE_READ_*`, `DIRECT_SCOPE_INVALIDATION`, `DIRECT_UI_INVALIDATION`).
  kind STRING,
  -- Associated pass ID (`android_compose_passes.pass_id`), if recorded inside/near a pass.
  pass_id LONG,
  -- Composition host or owner identity hash.
  host_id LONG,
  -- State object identity hash (`System.identityHashCode`).
  state_id LONG,
  -- Derived/indirect state identity hash when reading via `derivedStateOf`, if any.
  indirect_state_id LONG,
  -- Human-readable state description.
  state_display_name STRING,
  -- Enclosing composition group composite key hash, if any.
  composite_key_hash LONG,
  -- UI LayoutNode identity hash, if read during UI work.
  node_id LONG,
  -- UI modifier or measure policy name for UI reads, if any.
  modifier_or_policy_name STRING,
  -- Time spent paused inside profiler instrumentation while emitting this event.
  paused_duration_ns DURATION,
  -- TrackEvent callsite ID (`__intrinsic_track_event_callstacks.callsite_id`), if captured.
  callsite_id LONG,
  -- Formatted first actionable caller stack frame (`fn (file:line)`), skipping Compose runtime/profiler boilerplate.
  top_frame STRING,
  -- Comma-separated outgoing flow `slice_in` IDs (affected passes/spans).
  flow_out_ids_csv STRING
)
AS
WITH RECURSIVE
  state_arg_sets AS (
    SELECT DISTINCT arg_set_id FROM args WHERE key = 'compose_state_event.kind'
  ),
  base AS (
    SELECT
      s.id AS slice_id,
      s.track_id AS track_id,
      tc.utid AS utid,
      tc.thread_name AS thread_name,
      tc.tid AS tid,
      tc.upid AS upid,
      s.ts AS ts,
      coalesce(s.name, '') AS name,
      coalesce(
        cast_string!(extract_arg(s.arg_set_id, 'compose_state_event.kind')),
        'STATE_EVENT_UNSPECIFIED'
      ) AS kind,
      cast_int!(extract_arg(s.arg_set_id, 'compose_state_event.pass_id')) AS pass_id,
      coalesce(
        cast_int!(extract_arg(s.arg_set_id, 'compose_state_event.host_id')),
        0
      ) AS host_id,
      coalesce(
        cast_int!(extract_arg(s.arg_set_id, 'compose_state_event.state_id')),
        0
      ) AS state_id,
      cast_int!(
        extract_arg(s.arg_set_id, 'compose_state_event.indirect_state_id')
      ) AS indirect_state_id,
      coalesce(
        cast_string!(
          extract_arg(s.arg_set_id, 'compose_state_event.state_display_name')
        ),
        ''
      ) AS state_display_name,
      cast_int!(
        extract_arg(s.arg_set_id, 'compose_state_event.composite_key_hash')
      ) AS composite_key_hash,
      cast_int!(extract_arg(s.arg_set_id, 'compose_state_event.node_id')) AS node_id,
      cast_string!(
        extract_arg(s.arg_set_id, 'compose_state_event.modifier_or_policy_name')
      ) AS modifier_or_policy_name,
      coalesce(
        cast_int!(
          extract_arg(s.arg_set_id, 'compose_state_event.paused_duration_ns')
        ),
        cast_int!(
          extract_arg(s.arg_set_id, 'compose_state_event.listener_overhead_ns')
        ),
        0
      ) AS paused_duration_ns
    FROM slice AS s
    JOIN state_arg_sets AS sas USING (arg_set_id)
    JOIN _compose_track_context AS tc ON tc.track_id = s.track_id
  ),
  flows_out AS (
    SELECT
      f.slice_out AS slice_id,
      group_concat(DISTINCT f.slice_in) AS flow_out_ids_csv
    FROM flow AS f
    JOIN base AS b ON b.slice_id = f.slice_out
    GROUP BY
      f.slice_out
  ),
  pass_threads AS (
    SELECT upid, pass_id, utid, thread_name, tid
    FROM (
      SELECT
        upid,
        pass_id,
        utid,
        thread_name,
        tid,
        row_number() OVER (PARTITION BY upid, pass_id ORDER BY slice_id) AS rn
      FROM android_compose_passes
      WHERE
        utid IS NOT NULL
    )
    WHERE
      rn = 1
  ),
  slice_callsites AS (
    SELECT b.slice_id, tc.callsite_id
    FROM base AS b
    JOIN __intrinsic_track_event_callstacks AS tc ON tc.slice_id = b.slice_id
    WHERE
      tc.callsite_id IS NOT NULL
  ),
  distinct_callsites AS (SELECT DISTINCT callsite_id FROM slice_callsites),
  callsite_walk(root_callsite_id, cur_callsite_id, frame_id, parent_id, depth) AS (
    SELECT dc.callsite_id, spc.id, spc.frame_id, spc.parent_id, 0
    FROM distinct_callsites AS dc
    JOIN stack_profile_callsite AS spc ON spc.id = dc.callsite_id
    UNION ALL
    SELECT
      cw.root_callsite_id,
      spc.id,
      spc.frame_id,
      spc.parent_id,
      cw.depth + 1
    FROM callsite_walk AS cw
    JOIN stack_profile_callsite AS spc ON spc.id = cw.parent_id
    WHERE
      cw.parent_id IS NOT NULL
      AND cw.depth < 128
  ),
  callsite_frames AS (
    SELECT
      cw.root_callsite_id,
      cw.depth,
      coalesce(sym.name, spf.deobfuscated_name, spf.name) AS fn_name,
      sym.source_file AS source_file,
      sym.line_number AS line_number
    FROM callsite_walk AS cw
    JOIN stack_profile_frame AS spf ON spf.id = cw.frame_id
    LEFT JOIN stack_profile_symbol AS sym
      ON sym.id
      = (
        SELECT min(s2.id)
        FROM stack_profile_symbol AS s2
        WHERE
          s2.symbol_set_id = spf.symbol_set_id
      )
  ),
  best_callsite_frame AS (
    SELECT root_callsite_id AS callsite_id, fn_name, source_file, line_number
    FROM (
      SELECT
        root_callsite_id,
        fn_name,
        source_file,
        line_number,
        row_number() OVER (
          PARTITION BY
            root_callsite_id
          ORDER BY
            iif(
              fn_name IS NOT NULL
              AND NOT (fn_name GLOB 'androidx.compose.runtime.snapshots.*'
              OR fn_name GLOB 'androidx.compose.runtime.SnapshotMutable*'
              OR fn_name GLOB 'androidx.compose.runtime.DerivedSnapshotState*'
              OR fn_name GLOB 'androidx.compose.runtime.CompositionImpl.*'
              OR fn_name GLOB 'androidx.compose.runtime.Recomposer*'
              OR fn_name GLOB 'androidx.compose.runtime.RecomposeScopeImpl.*'
              OR fn_name GLOB 'androidx.compose.runtime.tooling.*'
              OR fn_name GLOB 'androidx.compose.runtime.internal.ComposableLambda*'
              OR fn_name GLOB 'androidx.compose.ui.profiler.*'
              OR fn_name = 'java.lang.Thread.run'),
              0,
              1
            ),
            depth ASC
        ) AS rn
      FROM callsite_frames
    )
    WHERE
      rn = 1
  ),
  callsites AS (
    SELECT
      sc.slice_id,
      sc.callsite_id,
      bf.fn_name,
      bf.source_file,
      bf.line_number
    FROM slice_callsites AS sc
    LEFT JOIN best_callsite_frame AS bf USING (callsite_id)
  )
SELECT
  b.slice_id,
  b.track_id,
  iif(b.utid IS NOT NULL, b.utid, pt.utid) AS utid,
  iif(b.utid IS NOT NULL, b.thread_name, pt.thread_name) AS thread_name,
  iif(b.utid IS NOT NULL, b.tid, pt.tid) AS tid,
  b.upid,
  b.ts,
  b.name,
  b.kind,
  b.pass_id,
  b.host_id,
  b.state_id,
  b.indirect_state_id,
  b.state_display_name,
  b.composite_key_hash,
  b.node_id,
  b.modifier_or_policy_name,
  b.paused_duration_ns,
  cs.callsite_id,
  iif(
    cs.fn_name IS NOT NULL,
    cs.fn_name
    || CASE
      WHEN cs.source_file IS NOT NULL
      AND cs.line_number IS NOT NULL THEN ' (' || cs.source_file || ':'
      || cs.line_number
      || ')'
      WHEN cs.source_file IS NOT NULL THEN ' (' || cs.source_file || ')'
      ELSE ''
    END,
    NULL
  ) AS top_frame,
  fo.flow_out_ids_csv
FROM base AS b
LEFT JOIN flows_out AS fo USING (slice_id)
LEFT JOIN callsites AS cs USING (slice_id)
LEFT JOIN pass_threads AS pt
  ON pt.upid = b.upid
  AND pt.pass_id = b.pass_id
  AND b.utid IS NULL
ORDER BY
  b.ts,
  b.slice_id;

CREATE PERFETTO INDEX _android_compose_state_pass_idx ON android_compose_state_events(
  upid,
  pass_id
);

CREATE PERFETTO INDEX _android_compose_state_id_idx ON android_compose_state_events(
  upid,
  state_id
);

-- Pre-joined causal invalidation edges linking each `STATE_WRITE`,
-- `DIRECT_SCOPE_INVALIDATION`, or `DIRECT_UI_INVALIDATION` event via `flow` to
-- its affected Compose pass, recomposition span, UI span, or apply operation.
CREATE PERFETTO TABLE android_compose_invalidations(
  -- State write / direct invalidation slice ID.
  event_slice_id JOINID(slice.id),
  -- Process ID.
  upid JOINID(process.id),
  -- Thread ID that performed the write/invalidation.
  write_utid JOINID(thread.id),
  -- Name of the writer thread.
  write_thread_name STRING,
  -- Timestamp of the write/invalidation event.
  ts TIMESTAMP,
  -- Event kind (`STATE_WRITE`, `DIRECT_SCOPE_INVALIDATION`, `DIRECT_UI_INVALIDATION`).
  kind STRING,
  -- State object identity hash (`0` for direct scope/UI invalidations).
  state_id LONG,
  -- Indirect/derived state ID if applicable.
  indirect_state_id LONG,
  -- State display name or direct invalidation label.
  state_display_name STRING,
  -- Callsite ID of the write/invalidation backtrace, if captured.
  write_callsite_id LONG,
  -- Formatted first actionable caller stack frame where the write/invalidation occurred.
  write_top_frame STRING,
  -- Target Compose slice ID reached by the causal flow.
  target_slice_id JOINID(slice.id),
  -- Kind of target slice (`PASS`, `RECOMPOSE_SPAN`, `UI_SPAN`, `APPLY_OP`, or `SLICE`).
  target_kind STRING,
  -- Target pass ID (`android_compose_passes.pass_id`).
  target_pass_id LONG,
  -- Target host/owner ID.
  target_host_id LONG,
  -- Target slice name (composable, UI node, apply op, or pass name).
  target_name STRING,
  -- Target pass kind (`COMPOSE_PASS_*`) when known.
  target_pass_kind STRING,
  -- Overhead-subtracted active duration of the target slice.
  target_active_dur_ns DURATION,
  -- Target slice start timestamp.
  target_ts TIMESTAMP
)
AS
WITH
  event_traces AS (
    SELECT DISTINCT
      se.slice_id AS event_slice_id,
      se.upid AS event_upid,
      se.ts AS event_ts,
      f.trace_id
    FROM android_compose_state_events AS se
    JOIN flow AS f ON f.slice_out = se.slice_id
    WHERE
      se.kind IN (
        'STATE_WRITE',
        'DIRECT_SCOPE_INVALIDATION',
        'DIRECT_UI_INVALIDATION'
      )
  ),
  downstream_targets AS (
    SELECT DISTINCT
      et.event_slice_id,
      et.event_upid,
      f2.slice_in AS target_slice_id
    FROM event_traces AS et
    JOIN flow AS f2 ON f2.trace_id = et.trace_id
    JOIN slice AS ts ON ts.id = f2.slice_in
    JOIN _compose_track_context AS ttc ON ttc.track_id = ts.track_id
    WHERE
      f2.slice_in != et.event_slice_id
      AND ts.ts >= et.event_ts
      AND ttc.upid = et.event_upid
  ),
  pass_meta AS (
    SELECT upid, pass_id, pass_kind
    FROM (
      SELECT
        upid,
        pass_id,
        pass_kind,
        row_number() OVER (PARTITION BY upid, pass_id ORDER BY slice_id) AS rn
      FROM android_compose_passes
    )
    WHERE
      rn = 1
  )
SELECT
  se.slice_id AS event_slice_id,
  se.upid,
  se.utid AS write_utid,
  se.thread_name AS write_thread_name,
  se.ts,
  se.kind,
  se.state_id,
  se.indirect_state_id,
  se.state_display_name,
  se.callsite_id AS write_callsite_id,
  se.top_frame AS write_top_frame,
  dt.target_slice_id,
  CASE
    WHEN p.slice_id IS NOT NULL THEN 'PASS'
    WHEN rs.slice_id IS NOT NULL THEN 'RECOMPOSE_SPAN'
    WHEN ui.slice_id IS NOT NULL THEN 'UI_SPAN'
    WHEN ao.slice_id IS NOT NULL THEN 'APPLY_OP'
    ELSE 'SLICE'
  END AS target_kind,
  coalesce(p.pass_id, rs.pass_id, ui.pass_id, ao.pass_id) AS target_pass_id,
  coalesce(p.host_id, rs.host_id, ui.owner_id, ao.host_id) AS target_host_id,
  coalesce(rs.name, ui.name, ao.name, p.name, ts.name, '') AS target_name,
  coalesce(p.pass_kind, ui.pass_kind, tp.pass_kind) AS target_pass_kind,
  coalesce(
    p.active_dur_ns,
    rs.active_dur_ns,
    ui.active_dur_ns,
    ao.active_dur_ns,
    iif(ts.dur = -1, trace_end() - ts.ts, max(0, ts.dur))
  ) AS target_active_dur_ns,
  coalesce(p.ts, rs.ts, ui.ts, ao.ts, ts.ts) AS target_ts
FROM downstream_targets AS dt
JOIN android_compose_state_events AS se ON se.slice_id = dt.event_slice_id
JOIN slice AS ts ON ts.id = dt.target_slice_id
LEFT JOIN android_compose_passes AS p ON p.slice_id = dt.target_slice_id
LEFT JOIN android_compose_recompose_spans AS rs
  ON rs.slice_id = dt.target_slice_id
LEFT JOIN android_compose_ui_spans AS ui ON ui.slice_id = dt.target_slice_id
LEFT JOIN android_compose_apply_ops AS ao ON ao.slice_id = dt.target_slice_id
LEFT JOIN pass_meta AS tp
  ON tp.upid = se.upid
  AND tp.pass_id = coalesce(rs.pass_id, ui.pass_id, ao.pass_id)
ORDER BY
  se.ts,
  se.slice_id,
  dt.target_slice_id;

-- Returns the full ordered callstack (depth 0 = root frame, highest depth = leaf)
-- for any Compose trace slice with an attached `TrackEvent` callsite.
CREATE PERFETTO FUNCTION android_compose_callstack_for_slice(
  -- Slice ID (for example from `android_compose_state_events.slice_id`).
  target_slice_id JOINID(slice.id)
)
RETURNS TABLE(
  -- Frame depth (`0` = root, leaf = max depth).
  depth LONG,
  -- Frame or method name.
  name STRING,
  -- Source file path or R8 mapping ID, if available.
  source_file STRING,
  -- 1-based line number, if available.
  line_number LONG
)
AS
WITH
  callstack AS MATERIALIZED (
    SELECT id, parent_id, name, source_file, line_number
    FROM _callstacks_for_stack_profile_samples!(
      (
        SELECT callsite_id
        FROM __intrinsic_track_event_callstacks
        WHERE
          slice_id = $target_slice_id
          AND callsite_id IS NOT NULL
      )
    )
    ORDER BY
      id
  )
SELECT s.depth, c.name, c.source_file, c.line_number
FROM _graph_scan!(
  (
    SELECT
      parent_id AS source_node_id,
      id AS dest_node_id
    FROM callstack
    WHERE parent_id IS NOT NULL
  ),
  (
    SELECT
      id,
      0 AS depth
    FROM callstack
    WHERE parent_id IS NULL
  ),
  (depth),
  (
    SELECT
      t.id,
      t.depth + 1 AS depth
    FROM $table AS t
  )
) AS s
JOIN callstack AS c USING (id)
ORDER BY
  s.depth DESC;
