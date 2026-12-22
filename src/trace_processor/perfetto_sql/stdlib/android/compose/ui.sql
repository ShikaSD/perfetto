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

INCLUDE PERFETTO MODULE intervals.intersect;

-- Per-node Compose UI measure, layout, draw, and graphics-layer work spans
-- emitted on `Compose:UiDetails` tracks with flattened invalidation causes,
-- invalidating state IDs, and overhead-subtracted `active_dur_ns`.
CREATE PERFETTO TABLE android_compose_ui_spans(
  -- Underlying slice ID.
  slice_id ID(slice.id),
  -- Enclosing slice ID on the same `Compose:UiDetails` track, if nested.
  parent_slice_id JOINID(slice.id),
  -- Thread ID when thread-scoped or inferred from `android_compose_passes` via `(upid, pass_id)`.
  utid JOINID(thread.id),
  -- Thread name when known or inferred from `android_compose_passes` via `(upid, pass_id)`.
  thread_name STRING,
  -- OS thread ID (`tid`) when known or inferred from `android_compose_passes` via `(upid, pass_id)`.
  tid LONG,
  -- Process ID.
  upid JOINID(process.id),
  -- Track name (e.g. `Compose:UiDetails [1234]`).
  track_name STRING,
  -- Work span start timestamp.
  ts TIMESTAMP,
  -- Raw slice duration.
  dur DURATION,
  -- Node, modifier, measure policy, or graphics layer name.
  name STRING,
  -- UI pass ID (`android_compose_passes.pass_id`).
  pass_id LONG,
  -- AndroidComposeView owner identity hash.
  owner_id LONG,
  -- UI pass kind (`COMPOSE_PASS_MEASURE`, `COMPOSE_PASS_LAYOUT`, `COMPOSE_PASS_DRAW`, etc.).
  pass_kind STRING,
  -- Work role (`UI_ROLE_LAYOUT_NODE`, `UI_ROLE_MODIFIER_NODE`, `UI_ROLE_MEASURE_POLICY`, `UI_ROLE_GRAPHICS_LAYER`).
  role STRING,
  -- Execution status (`UI_NODE_STATUS_*`).
  status STRING,
  -- LayoutNode identity hash.
  node_id LONG,
  -- Parent LayoutNode identity hash, if known.
  parent_node_id LONG,
  -- Semantics ID if present.
  semantics_id LONG,
  -- Low 32 bits of the node's composite key hash.
  composite_key_hash_32 LONG,
  -- Owning graphics layer LayoutNode ID, if any.
  owning_layer_node_id LONG,
  -- Time spent paused inside profiler instrumentation during this UI span.
  paused_duration_ns DURATION,
  -- Total wall duration recorded by profiler clock.
  real_duration_ns DURATION,
  -- Active execution duration (`real_duration_ns - paused_duration_ns`).
  active_dur_ns DURATION,
  -- Self active execution duration (`active_dur_ns` minus direct child UI spans and un-enclosed nested cross-track Compose passes).
  self_active_dur_ns DURATION,
  -- Monotonic start timestamp from profiler clock.
  real_start_ns LONG,
  -- Pause-adjusted start timestamp.
  active_start_ns LONG,
  -- Comma-separated invalidation cause enums (`UI_CAUSE_*`).
  causes_csv STRING,
  -- Comma-separated invalidating snapshot state IDs.
  invalidating_state_ids_csv STRING,
  -- Comma-separated incoming causal flow `slice_out` IDs.
  flow_in_ids_csv STRING,
  -- Leaf short `@Composable` name resolved from `Compose:SlotTree`, or `''`.
  composable_name STRING,
  -- Filtered `@Composable` ancestry path from `Compose:SlotTree`, or `''`.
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
      s.arg_set_id AS arg_set_id,
      s.ts AS ts,
      s.dur AS dur,
      coalesce(s.name, '') AS name,
      coalesce(
        cast_int!(extract_arg(s.arg_set_id, 'compose_ui_node.pass_id')),
        0
      ) AS pass_id,
      coalesce(
        cast_int!(extract_arg(s.arg_set_id, 'compose_ui_node.owner_id')),
        0
      ) AS owner_id,
      coalesce(
        cast_string!(extract_arg(s.arg_set_id, 'compose_ui_node.pass_kind')),
        'COMPOSE_PASS_UNSPECIFIED'
      ) AS pass_kind,
      coalesce(
        cast_string!(extract_arg(s.arg_set_id, 'compose_ui_node.role')),
        'UI_ROLE_UNSPECIFIED'
      ) AS role,
      coalesce(
        cast_string!(extract_arg(s.arg_set_id, 'compose_ui_node.status')),
        'UI_NODE_STATUS_UNSPECIFIED'
      ) AS status,
      coalesce(
        cast_int!(extract_arg(s.arg_set_id, 'compose_ui_node.node_id')),
        0
      ) AS node_id,
      cast_int!(extract_arg(s.arg_set_id, 'compose_ui_node.parent_node_id')) AS parent_node_id,
      cast_int!(extract_arg(s.arg_set_id, 'compose_ui_node.semantics_id')) AS semantics_id,
      coalesce(
        cast_int!(
          extract_arg(s.arg_set_id, 'compose_ui_node.composite_key_hash_32')
        ),
        0
      ) AS composite_key_hash_32,
      cast_int!(
        extract_arg(s.arg_set_id, 'compose_ui_node.owning_layer_node_id')
      ) AS owning_layer_node_id,
      coalesce(
        cast_int!(
          extract_arg(s.arg_set_id, 'compose_ui_node.paused_duration_ns')
        ),
        cast_int!(extract_arg(s.arg_set_id, 'compose_ui_node.overhead_ns')),
        0
      ) AS paused_duration_ns,
      cast_int!(extract_arg(s.arg_set_id, 'compose_ui_node.real_duration_ns')) AS real_duration_ns,
      cast_int!(extract_arg(s.arg_set_id, 'compose_ui_node.real_start_ns')) AS real_start_ns,
      cast_int!(extract_arg(s.arg_set_id, 'compose_ui_node.active_start_ns')) AS active_start_ns
    FROM slice AS s
    JOIN track AS t ON t.id = s.track_id
    JOIN _compose_track_context AS tc ON tc.track_id = t.id
    WHERE
      _compose_track_match!(t, 'Compose:UiDetails')
  ),
  causes AS (
    SELECT
      b.slice_id,
      group_concat(coalesce(a.string_value, cast_string!(a.int_value))) AS causes_csv
    FROM base AS b
    JOIN args AS a ON a.arg_set_id = b.arg_set_id
    WHERE
      a.flat_key = 'compose_ui_node.causes'
    GROUP BY
      b.slice_id
  ),
  state_ids AS (
    SELECT b.slice_id, group_concat(a.int_value) AS invalidating_state_ids_csv
    FROM base AS b
    JOIN args AS a ON a.arg_set_id = b.arg_set_id
    WHERE
      a.flat_key = 'compose_ui_node.invalidating_state_ids'
    GROUP BY
      b.slice_id
  ),
  flows_in AS (
    SELECT
      f.slice_in AS slice_id,
      group_concat(DISTINCT f.slice_out) AS flow_in_ids_csv
    FROM flow AS f
    JOIN base AS b ON b.slice_id = f.slice_in
    GROUP BY
      f.slice_in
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
  spans AS (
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
      b.owner_id,
      b.pass_kind,
      b.role,
      b.status,
      b.node_id,
      b.parent_node_id,
      b.semantics_id,
      b.composite_key_hash_32,
      b.owning_layer_node_id,
      b.paused_duration_ns,
      b.real_duration_ns,
      _compose_active_dur!(
        b.dur,
        b.real_duration_ns,
        b.paused_duration_ns,
        b.ts
      ) AS active_dur_ns,
      b.real_start_ns,
      b.active_start_ns,
      c.causes_csv,
      si.invalidating_state_ids_csv,
      fi.flow_in_ids_csv
    FROM base AS b
    LEFT JOIN causes AS c USING (slice_id)
    LEFT JOIN state_ids AS si USING (slice_id)
    LEFT JOIN flows_in AS fi USING (slice_id)
    LEFT JOIN pass_threads AS pt
      ON pt.upid = b.upid
      AND pt.pass_id = b.pass_id
      AND b.utid IS NULL
  ),
  child_durs AS (
    SELECT
      parent_slice_id AS slice_id,
      sum(active_dur_ns) AS child_active_dur_ns
    FROM spans
    WHERE
      parent_slice_id IS NOT NULL
    GROUP BY
      parent_slice_id
  ),
  ui_intervals AS (
    SELECT slice_id AS id, ts, dur, upid FROM spans WHERE dur > 0
  ),
  pass_intervals AS (
    SELECT slice_id AS id, ts, dur, upid
    FROM android_compose_passes
    WHERE
      dur > 0
  ),
  contained_passes AS (
    SELECT
      u.slice_id AS ui_slice_id,
      p.slice_id AS pass_slice_id,
      p.ts AS pass_ts,
      p.dur AS pass_dur,
      p.active_dur_ns AS pass_active_dur_ns
    FROM _interval_intersect!((ui_intervals, pass_intervals), (upid)) AS ii
    JOIN spans AS u ON u.slice_id = ii.id_0
    JOIN android_compose_passes AS p ON p.slice_id = ii.id_1
    WHERE
      p.pass_id != u.pass_id
      AND (u.utid IS NULL OR p.utid IS NULL OR p.utid = u.utid)
      AND p.ts >= u.ts
      AND p.ts + p.dur <= u.ts + u.dur
      AND NOT EXISTS (
        SELECT 1
        FROM spans AS c
        WHERE
          c.parent_slice_id = u.slice_id
          AND c.dur > 0
          AND p.ts >= c.ts
          AND p.ts + p.dur <= c.ts + c.dur
      )
  ),
  top_level_contained_passes AS (
    SELECT cp.ui_slice_id, cp.pass_active_dur_ns
    FROM contained_passes AS cp
    WHERE
      NOT EXISTS (
        SELECT 1
        FROM contained_passes AS outer_cp
        WHERE
          outer_cp.ui_slice_id = cp.ui_slice_id
          AND outer_cp.pass_slice_id != cp.pass_slice_id
          AND outer_cp.pass_ts <= cp.pass_ts
          AND outer_cp.pass_ts + outer_cp.pass_dur >= cp.pass_ts + cp.pass_dur
          AND (outer_cp.pass_ts < cp.pass_ts
          OR outer_cp.pass_ts + outer_cp.pass_dur > cp.pass_ts + cp.pass_dur
          OR outer_cp.pass_slice_id < cp.pass_slice_id)
      )
  ),
  nested_pass_durs AS (
    SELECT
      ui_slice_id AS slice_id,
      sum(pass_active_dur_ns) AS nested_pass_active_dur_ns
    FROM top_level_contained_passes
    GROUP BY
      ui_slice_id
  ),
  node_paths AS (
    SELECT upid, node_id, composable_name, composition_path
    FROM (
      SELECT
        e.upid,
        e.node_id,
        p.composable_name,
        p.composition_path,
        row_number() OVER (
          PARTITION BY
            e.upid,
            e.node_id
          ORDER BY
            iif(e.removed_subtree = 0 AND e.deactivated_subtree = 0, 0, 1),
            e.ts DESC,
            e.slice_id DESC
        ) AS rn
      FROM android_compose_slot_tree_events AS e
      JOIN android_compose_slot_paths AS p USING (
        upid,
        host_id,
        composite_key_hash
      )
      WHERE
        e.node_id != 0
        AND e.host_disposed = 0
        AND p.composition_path != ''
    )
    WHERE
      rn = 1
  ),
  hash32_paths AS (
    SELECT upid, composite_key_hash_32, composable_name, composition_path
    FROM (
      SELECT
        upid,
        composite_key_hash_32,
        composable_name,
        composition_path,
        row_number() OVER (
          PARTITION BY
            upid,
            composite_key_hash_32
          ORDER BY host_id DESC, composite_key_hash DESC
        ) AS rn
      FROM android_compose_slot_paths
      WHERE
        composite_key_hash_32 != 0
        AND composition_path != ''
    )
    WHERE
      rn = 1
  )
SELECT
  s.slice_id,
  s.parent_slice_id,
  s.utid,
  s.thread_name,
  s.tid,
  s.upid,
  s.track_name,
  s.ts,
  s.dur,
  s.name,
  s.pass_id,
  s.owner_id,
  s.pass_kind,
  s.role,
  s.status,
  s.node_id,
  s.parent_node_id,
  s.semantics_id,
  s.composite_key_hash_32,
  s.owning_layer_node_id,
  s.paused_duration_ns,
  s.real_duration_ns,
  s.active_dur_ns,
  max(
    0,
    s.active_dur_ns - coalesce(cd.child_active_dur_ns, 0)
    - coalesce(npd.nested_pass_active_dur_ns, 0)
  ) AS self_active_dur_ns,
  s.real_start_ns,
  s.active_start_ns,
  s.causes_csv,
  s.invalidating_state_ids_csv,
  s.flow_in_ids_csv,
  coalesce(np.composable_name, hp.composable_name, '') AS composable_name,
  coalesce(np.composition_path, hp.composition_path, '') AS composition_path
FROM spans AS s
LEFT JOIN child_durs AS cd USING (slice_id)
LEFT JOIN nested_pass_durs AS npd USING (slice_id)
LEFT JOIN node_paths AS np USING (upid, node_id)
LEFT JOIN hash32_paths AS hp USING (upid, composite_key_hash_32)
ORDER BY
  s.ts,
  s.slice_id;

CREATE PERFETTO INDEX _android_compose_ui_pass_idx ON android_compose_ui_spans(
  upid,
  pass_id
);

CREATE PERFETTO INDEX _android_compose_ui_slice_idx ON android_compose_ui_spans(
  slice_id
);
