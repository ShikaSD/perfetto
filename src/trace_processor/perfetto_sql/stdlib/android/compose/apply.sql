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

INCLUDE PERFETTO MODULE android.compose.internal;

INCLUDE PERFETTO MODULE android.compose.passes;

INCLUDE PERFETTO MODULE android.compose.slot_tree;

-- Compose applier operations and RememberObserver / effect lifecycle spans
-- emitted on `Compose:ApplyDetails` tracks (`APPLY_OP_*`), with computed
-- overhead-subtracted `active_dur_ns`, `self_active_dur_ns`, pass-inferred
-- thread attribution, and optional `LaunchedEffect` flow link.
CREATE PERFETTO TABLE android_compose_apply_ops(
  -- Underlying slice ID.
  slice_id ID(slice.id),
  -- Enclosing slice ID on the same `Compose:ApplyDetails` track, if nested.
  parent_slice_id JOINID(slice.id),
  -- Thread ID when thread-scoped or inferred from `android_compose_passes`, else NULL.
  utid JOINID(thread.id),
  -- Name of the thread executing the apply operation, if known.
  thread_name STRING,
  -- OS thread ID (`tid`) of the thread executing the apply operation, if known.
  tid LONG,
  -- Process ID.
  upid JOINID(process.id),
  -- Track name (e.g. `Compose:ApplyDetails [1234]`).
  track_name STRING,
  -- Operation start timestamp.
  ts TIMESTAMP,
  -- Raw operation slice duration.
  dur DURATION,
  -- Human-readable operation/effect/observer label.
  name STRING,
  -- Apply pass ID (`android_compose_passes.pass_id`).
  pass_id LONG,
  -- Origin recomposition pass ID that recorded the change, if tracked.
  recompose_pass_id LONG,
  -- Composition host identity hash.
  host_id LONG,
  -- Apply operation kind (`APPLY_OP_*`).
  kind STRING,
  -- Composite key hash of the originating/target group, if known.
  composite_key_hash LONG,
  -- Target applier node identity hash, if applicable.
  node_id LONG,
  -- Time spent paused inside profiler instrumentation during this operation.
  paused_duration_ns DURATION,
  -- Total wall duration recorded by profiler clock, if recorded.
  real_duration_ns DURATION,
  -- Active execution duration (wall duration minus clamped paused overhead).
  active_dur_ns DURATION,
  -- Self active execution duration (`active_dur_ns` minus direct child apply ops, clamped `>= 0`).
  self_active_dur_ns DURATION,
  -- Monotonic start timestamp from profiler clock.
  real_start_ns LONG,
  -- Pause-adjusted start timestamp.
  active_start_ns LONG,
  -- Target `Compose:LaunchedEffect` slice ID connected via outgoing flow, if any.
  launched_effect_slice_id JOINID(slice.id),
  -- Leaf short `@Composable` name resolved from `android_compose_slot_paths`, or NULL if unresolved.
  composable_name STRING,
  -- Filtered `@Composable` ancestry path resolved from `android_compose_slot_paths`, or NULL if unresolved.
  composition_path STRING
)
AS
WITH
  base AS (
    SELECT
      s.id AS slice_id,
      s.parent_id AS parent_slice_id,
      tc.utid AS utid,
      tc.thread_name AS thread_name,
      tc.tid AS tid,
      tc.upid AS upid,
      tc.track_name AS track_name,
      s.ts AS ts,
      s.dur AS dur,
      coalesce(s.name, '') AS name,
      coalesce(
        cast_int!(extract_arg(s.arg_set_id, 'compose_apply_op.pass_id')),
        0
      ) AS pass_id,
      cast_int!(extract_arg(s.arg_set_id, 'compose_apply_op.recompose_pass_id')) AS recompose_pass_id,
      coalesce(
        cast_int!(extract_arg(s.arg_set_id, 'compose_apply_op.host_id')),
        0
      ) AS host_id,
      coalesce(
        cast_string!(extract_arg(s.arg_set_id, 'compose_apply_op.kind')),
        'APPLY_OP_UNSPECIFIED'
      ) AS kind,
      coalesce(
        cast_int!(
          extract_arg(s.arg_set_id, 'compose_apply_op.composite_key_hash')
        ),
        0
      ) AS composite_key_hash,
      cast_int!(extract_arg(s.arg_set_id, 'compose_apply_op.node_id')) AS node_id,
      coalesce(
        cast_int!(
          extract_arg(s.arg_set_id, 'compose_apply_op.paused_duration_ns')
        ),
        0
      ) AS paused_duration_ns,
      cast_int!(extract_arg(s.arg_set_id, 'compose_apply_op.real_duration_ns')) AS real_duration_ns,
      _compose_active_dur!(
        s.dur,
        cast_int!(extract_arg(s.arg_set_id, 'compose_apply_op.real_duration_ns')),
        coalesce(
          cast_int!(extract_arg(s.arg_set_id, 'compose_apply_op.paused_duration_ns')),
          0
        ),
        s.ts
      ) AS active_dur_ns,
      cast_int!(extract_arg(s.arg_set_id, 'compose_apply_op.real_start_ns')) AS real_start_ns,
      cast_int!(extract_arg(s.arg_set_id, 'compose_apply_op.active_start_ns')) AS active_start_ns
    FROM slice AS s
    JOIN track AS t ON t.id = s.track_id
    JOIN _compose_track_context AS tc ON tc.track_id = t.id
    WHERE
      _compose_track_match!(t, 'Compose:ApplyDetails')
  ),
  child_sums AS (
    SELECT
      parent_slice_id AS slice_id,
      sum(active_dur_ns) AS child_active_dur_ns
    FROM base
    WHERE
      parent_slice_id IS NOT NULL
    GROUP BY
      parent_slice_id
  ),
  pass_threads AS (
    SELECT
      upid,
      pass_id,
      min(utid) AS utid,
      min(thread_name) AS thread_name,
      min(tid) AS tid
    FROM android_compose_passes
    WHERE
      pass_id IS NOT NULL
      AND utid IS NOT NULL
    GROUP BY
      upid,
      pass_id
  ),
  launched AS (
    SELECT f.slice_out AS slice_id, min(f.slice_in) AS launched_effect_slice_id
    FROM flow AS f
    JOIN base AS b ON b.slice_id = f.slice_out
    JOIN slice AS ts ON ts.id = f.slice_in
    JOIN _compose_track_context AS ttc ON ttc.track_id = ts.track_id
    WHERE
      ts.name = 'Compose:LaunchedEffect'
      AND ttc.upid = b.upid
    GROUP BY
      f.slice_out
  ),
  slot_paths_by_key AS (
    SELECT
      upid,
      host_id,
      composite_key_hash,
      nullif(composable_name, '') AS composable_name,
      nullif(composition_path, '') AS composition_path
    FROM (
      SELECT
        upid,
        host_id,
        composite_key_hash,
        composable_name,
        composition_path,
        row_number() OVER (
          PARTITION BY
            upid,
            host_id,
            composite_key_hash
          ORDER BY
            iif(composition_path != '', 0, 1),
            iif(composable_name != '', 0, 1),
            node_id DESC
        ) AS rn
      FROM android_compose_slot_paths
      WHERE
        composite_key_hash != 0
    )
    WHERE
      rn = 1
  ),
  slot_paths_by_node AS (
    SELECT
      upid,
      node_id,
      nullif(composable_name, '') AS composable_name,
      nullif(composition_path, '') AS composition_path
    FROM (
      SELECT
        upid,
        node_id,
        composable_name,
        composition_path,
        row_number() OVER (
          PARTITION BY
            upid,
            node_id
          ORDER BY
            iif(composition_path != '', 0, 1),
            iif(composable_name != '', 0, 1),
            host_id DESC,
            composite_key_hash DESC
        ) AS rn
      FROM android_compose_slot_paths
      WHERE
        node_id IS NOT NULL
        AND node_id != 0
    )
    WHERE
      rn = 1
  )
SELECT
  b.slice_id,
  b.parent_slice_id,
  iif(b.utid IS NOT NULL, b.utid, pt.utid) AS utid,
  iif(b.utid IS NOT NULL, b.thread_name, pt.thread_name) AS thread_name,
  iif(b.utid IS NOT NULL, b.tid, pt.tid) AS tid,
  b.upid,
  b.track_name,
  b.ts,
  b.dur,
  b.name,
  b.pass_id,
  b.recompose_pass_id,
  b.host_id,
  b.kind,
  b.composite_key_hash,
  b.node_id,
  b.paused_duration_ns,
  b.real_duration_ns,
  b.active_dur_ns,
  max(0, b.active_dur_ns - coalesce(cs.child_active_dur_ns, 0)) AS self_active_dur_ns,
  b.real_start_ns,
  b.active_start_ns,
  l.launched_effect_slice_id,
  coalesce(spk.composable_name, spn.composable_name) AS composable_name,
  coalesce(spk.composition_path, spn.composition_path) AS composition_path
FROM base AS b
LEFT JOIN child_sums AS cs USING (slice_id)
LEFT JOIN pass_threads AS pt ON pt.upid = b.upid AND pt.pass_id = b.pass_id
LEFT JOIN launched AS l USING (slice_id)
LEFT JOIN slot_paths_by_key AS spk
  ON b.composite_key_hash != 0
  AND spk.upid = b.upid
  AND spk.host_id = b.host_id
  AND spk.composite_key_hash = b.composite_key_hash
LEFT JOIN slot_paths_by_node AS spn
  ON b.node_id IS NOT NULL
  AND b.node_id != 0
  AND spn.upid = b.upid
  AND spn.node_id = b.node_id
ORDER BY
  b.ts,
  b.slice_id;

CREATE PERFETTO INDEX _android_compose_apply_pass_idx ON android_compose_apply_ops(
  upid,
  pass_id
);

CREATE PERFETTO INDEX _android_compose_apply_recompose_idx ON android_compose_apply_ops(
  upid,
  recompose_pass_id
);
