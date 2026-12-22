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

-- Formats a single 3-bit `$changed`/`$dirty` parameter slot as
-- `p<idx>:<State>` (preserving bit 2 `Unstable` flag) or NULL when no state
-- bits are set (`slot = 0`).
CREATE PERFETTO FUNCTION _compose_decode_dirty_slot(
  -- 1-based bitfield word (`dirty1` or `dirty2`).
  word LONG,
  -- 0-based slot index within `word` (`0..9`).
  slot_in_word LONG,
  -- Global 0-based parameter index (`0..19`).
  param_idx LONG
)
RETURNS STRING
AS
SELECT
  CASE
    WHEN $word IS NULL
    OR $word <= 0 THEN NULL
    WHEN (($word >> (1 + $slot_in_word * 3)) & 7) = 0 THEN NULL
    ELSE 'p' || $param_idx || ':'
    || CASE (($word >> (1 + $slot_in_word * 3)) & 7)
      WHEN 1 THEN 'Same'
      WHEN 2 THEN 'Different'
      WHEN 3 THEN 'Static'
      WHEN 4 THEN 'Unstable'
      WHEN 5 THEN 'Same|Unstable'
      WHEN 6 THEN 'Different|Unstable'
      WHEN 7 THEN 'Static|Unstable'
    END
  END;

-- Returns whether any 3-bit parameter slot in `dirty1` or `dirty2` indicates
-- `Different` (`(slot & 3) = 2`).
CREATE PERFETTO FUNCTION _compose_has_changed_params(
  -- `compose_group.dirty1` value.
  dirty1 LONG,
  -- `compose_group.dirty2` value (`-1` when absent).
  dirty2 LONG
)
RETURNS BOOL
AS
SELECT
  (($dirty1 > 0
  AND (((($dirty1 >> 1) & 3) = 2)
  OR ((($dirty1 >> 4) & 3) = 2)
  OR ((($dirty1 >> 7) & 3) = 2)
  OR ((($dirty1 >> 10) & 3) = 2)
  OR ((($dirty1 >> 13) & 3) = 2)
  OR ((($dirty1 >> 16) & 3) = 2)
  OR ((($dirty1 >> 19) & 3) = 2)
  OR ((($dirty1 >> 22) & 3) = 2)
  OR ((($dirty1 >> 25) & 3) = 2)
  OR ((($dirty1 >> 28) & 3) = 2)))
  OR ($dirty2 > 0
  AND (((($dirty2 >> 1) & 3) = 2)
  OR ((($dirty2 >> 4) & 3) = 2)
  OR ((($dirty2 >> 7) & 3) = 2)
  OR ((($dirty2 >> 10) & 3) = 2)
  OR ((($dirty2 >> 13) & 3) = 2)
  OR ((($dirty2 >> 16) & 3) = 2)
  OR ((($dirty2 >> 19) & 3) = 2)
  OR ((($dirty2 >> 22) & 3) = 2)
  OR ((($dirty2 >> 25) & 3) = 2)
  OR ((($dirty2 >> 28) & 3) = 2))));

-- Decodes Compose compiler `$dirty` bitmasks (`dirty1` for forced flag +
-- parameters 0..9, `dirty2` for parameters 10..19) into a compact human- and
-- agent-readable summary string.
CREATE PERFETTO FUNCTION android_compose_decode_dirty(
  -- `compose_group.dirty1` metadata integer.
  dirty1 LONG,
  -- `compose_group.dirty2` metadata integer (`-1` when absent).
  dirty2 LONG
)
-- Decoded `$dirty` summary string (empty/NULL when `dirty1` has no active bits).
RETURNS STRING
AS
WITH
  parts(part) AS (
    SELECT iif($dirty1 > 0 AND ($dirty1 & 1) != 0, 'forced', NULL)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty1, 0, 0)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty1, 1, 1)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty1, 2, 2)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty1, 3, 3)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty1, 4, 4)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty1, 5, 5)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty1, 6, 6)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty1, 7, 7)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty1, 8, 8)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty1, 9, 9)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty2, 0, 10)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty2, 1, 11)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty2, 2, 12)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty2, 3, 13)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty2, 4, 14)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty2, 5, 15)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty2, 6, 16)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty2, 7, 17)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty2, 8, 18)
    UNION ALL
    SELECT _compose_decode_dirty_slot($dirty2, 9, 19)
  )
SELECT group_concat(part, ', ') FROM parts WHERE part IS NOT NULL;

-- Recomposition, skipped, and newly added composable group spans emitted on
-- `Compose:RecomposeDetails` tracks, with resolved group names, decoded `$dirty`
-- parameter bitmasks, and overhead-subtracted `active_dur_ns`.
CREATE PERFETTO TABLE android_compose_recompose_spans(
  -- Underlying slice ID.
  slice_id ID(slice.id),
  -- Enclosing slice ID on the same `Compose:RecomposeDetails` track, if nested.
  parent_slice_id JOINID(slice.id),
  -- Thread ID when thread-scoped or inferred from `android_compose_passes` via `(upid, pass_id)`.
  utid JOINID(thread.id),
  -- Thread name when known or inferred from `android_compose_passes` via `(upid, pass_id)`.
  thread_name STRING,
  -- OS thread ID (`tid`) when known or inferred from `android_compose_passes` via `(upid, pass_id)`.
  tid LONG,
  -- Process ID.
  upid JOINID(process.id),
  -- Track name (e.g. `Compose:RecomposeDetails [1234]`).
  track_name STRING,
  -- Span start timestamp.
  ts TIMESTAMP,
  -- Raw span duration (`0` for instant skipped spans).
  dur DURATION,
  -- Resolved composable name (`GroupName (File.kt:line)`).
  name STRING,
  -- Profiler pass ID (`android_compose_passes.pass_id`).
  pass_id LONG,
  -- Composition host identity hash.
  host_id LONG,
  -- 64-bit composite key hash identifying this group in the slot tree.
  composite_key_hash LONG,
  -- Parent group composite key hash.
  parent_composite_key_hash LONG,
  -- Compiler-generated group key.
  group_key LONG,
  -- Whether this event comes from a groupless / inline marker (`1` = true).
  is_groupless BOOL,
  -- Recomposition status (`GROUP_STATUS_*`).
  status STRING,
  -- Time spent paused inside profiler instrumentation during this group span.
  paused_duration_ns DURATION,
  -- Total wall duration recorded by profiler clock.
  real_duration_ns DURATION,
  -- Active execution duration (`real_duration_ns - paused_duration_ns`).
  active_dur_ns DURATION,
  -- Self active execution duration (`active_dur_ns` minus direct child spans).
  self_active_dur_ns DURATION,
  -- Monotonic start timestamp from profiler clock.
  real_start_ns LONG,
  -- Pause-adjusted start timestamp.
  active_start_ns LONG,
  -- Raw `$dirty` bitmask word 1.
  dirty1 LONG,
  -- Raw `$dirty` bitmask word 2 (`-1` when absent).
  dirty2 LONG,
  -- Whether forced recomposition bit (`dirty1 & 1`) is set.
  is_forced_recompose BOOL,
  -- Whether any parameter slot in `dirty1`/`dirty2` is `Different`.
  has_changed_params BOOL,
  -- Human/agent-readable decoded `$dirty` summary string.
  dirty_summary STRING,
  -- Comma-separated identity hashes of snapshot state objects that invalidated this scope.
  invalidating_state_ids_csv STRING,
  -- Comma-separated incoming causal flow `slice_out` IDs (e.g. `STATE_WRITE` slices).
  flow_in_ids_csv STRING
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
      coalesce(s.name, '') AS raw_name,
      coalesce(cast_int!(extract_arg(s.arg_set_id, 'compose_group.pass_id')), 0) AS pass_id,
      coalesce(cast_int!(extract_arg(s.arg_set_id, 'compose_group.host_id')), 0) AS host_id,
      coalesce(
        cast_int!(extract_arg(s.arg_set_id, 'compose_group.composite_key_hash')),
        0
      ) AS composite_key_hash,
      coalesce(
        cast_int!(
          extract_arg(s.arg_set_id, 'compose_group.parent_composite_key_hash')
        ),
        0
      ) AS parent_composite_key_hash,
      coalesce(
        cast_int!(extract_arg(s.arg_set_id, 'compose_group.group_key')),
        0
      ) AS group_key,
      coalesce(
        cast_int!(extract_arg(s.arg_set_id, 'compose_group.is_groupless')),
        0
      )
      != 0 AS is_groupless,
      coalesce(
        cast_string!(extract_arg(s.arg_set_id, 'compose_group.status')),
        'GROUP_STATUS_UNSPECIFIED'
      ) AS status,
      coalesce(
        cast_int!(extract_arg(s.arg_set_id, 'compose_group.paused_duration_ns')),
        cast_int!(extract_arg(s.arg_set_id, 'compose_group.overhead_ns')),
        0
      ) AS paused_duration_ns,
      cast_int!(extract_arg(s.arg_set_id, 'compose_group.real_duration_ns')) AS real_duration_ns,
      cast_int!(extract_arg(s.arg_set_id, 'compose_group.real_start_ns')) AS real_start_ns,
      cast_int!(extract_arg(s.arg_set_id, 'compose_group.active_start_ns')) AS active_start_ns,
      coalesce(cast_int!(extract_arg(s.arg_set_id, 'compose_group.dirty1')), 0) AS dirty1,
      coalesce(cast_int!(extract_arg(s.arg_set_id, 'compose_group.dirty2')), -1) AS dirty2
    FROM slice AS s
    JOIN track AS t ON t.id = s.track_id
    JOIN _compose_track_context AS tc ON tc.track_id = t.id
    WHERE
      _compose_track_match!(t, 'Compose:RecomposeDetails')
  ),
  state_ids AS (
    SELECT b.slice_id, group_concat(a.int_value) AS invalidating_state_ids_csv
    FROM base AS b
    JOIN args AS a ON a.arg_set_id = b.arg_set_id
    WHERE
      a.flat_key = 'compose_group.invalidating_state_ids'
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
      iif(b.raw_name != '', b.raw_name, coalesce(gn.display_name, '')) AS name,
      b.pass_id,
      b.host_id,
      b.composite_key_hash,
      b.parent_composite_key_hash,
      b.group_key,
      b.is_groupless,
      b.status,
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
      b.dirty1,
      b.dirty2,
      (b.dirty1 > 0 AND (b.dirty1 & 1) != 0) AS is_forced_recompose,
      _compose_has_changed_params(b.dirty1, b.dirty2) AS has_changed_params,
      android_compose_decode_dirty(b.dirty1, b.dirty2) AS dirty_summary,
      si.invalidating_state_ids_csv,
      fi.flow_in_ids_csv
    FROM base AS b
    LEFT JOIN _compose_group_names AS gn
      ON gn.upid = b.upid
      AND gn.group_key = b.group_key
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
  s.host_id,
  s.composite_key_hash,
  s.parent_composite_key_hash,
  s.group_key,
  s.is_groupless,
  s.status,
  s.paused_duration_ns,
  s.real_duration_ns,
  s.active_dur_ns,
  max(0, s.active_dur_ns - coalesce(cd.child_active_dur_ns, 0)) AS self_active_dur_ns,
  s.real_start_ns,
  s.active_start_ns,
  s.dirty1,
  s.dirty2,
  s.is_forced_recompose,
  s.has_changed_params,
  s.dirty_summary,
  s.invalidating_state_ids_csv,
  s.flow_in_ids_csv
FROM spans AS s
LEFT JOIN child_durs AS cd USING (slice_id)
ORDER BY
  s.ts,
  s.slice_id;

CREATE PERFETTO INDEX _android_compose_recompose_pass_idx ON android_compose_recompose_spans(
  upid,
  pass_id
);

CREATE PERFETTO INDEX _android_compose_recompose_slice_idx ON android_compose_recompose_spans(
  slice_id
);
