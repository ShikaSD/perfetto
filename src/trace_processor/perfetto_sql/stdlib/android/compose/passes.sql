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

INCLUDE PERFETTO MODULE intervals.intersect;

CREATE PERFETTO TABLE _android_compose_passes_base AS
WITH
  pass_arg_sets AS (
    SELECT DISTINCT arg_set_id FROM args WHERE key = 'compose_pass.pass_id'
  )
SELECT
  s.id AS id,
  s.track_id AS track_id,
  tc.utid AS utid,
  tc.thread_name AS thread_name,
  tc.tid AS tid,
  tc.upid AS upid,
  s.ts AS ts,
  max(0, s.dur) AS dur,
  s.dur AS raw_dur,
  coalesce(s.name, '') AS name,
  cast_int!(extract_arg(s.arg_set_id, 'compose_pass.pass_id')) AS pass_id,
  coalesce(
    cast_string!(extract_arg(s.arg_set_id, 'compose_pass.pass_kind')),
    'COMPOSE_PASS_UNSPECIFIED'
  ) AS pass_kind,
  coalesce(cast_int!(extract_arg(s.arg_set_id, 'compose_pass.host_id')), 0) AS host_id,
  cast_int!(extract_arg(s.arg_set_id, 'compose_pass.parent_host_id')) AS parent_host_id,
  cast_int!(extract_arg(s.arg_set_id, 'compose_pass.parent_context_hash')) AS parent_context_hash,
  cast_int!(extract_arg(s.arg_set_id, 'compose_pass.recompose_pass_id')) AS recompose_pass_id,
  coalesce(cast_int!(extract_arg(s.arg_set_id, 'compose_pass.cancelled')), 0)
  != 0 AS cancelled,
  coalesce(
    cast_int!(extract_arg(s.arg_set_id, 'compose_pass.paused_duration_ns')),
    cast_int!(extract_arg(s.arg_set_id, 'compose_pass.listener_overhead_ns')),
    0
  ) AS paused_duration_ns,
  cast_int!(extract_arg(s.arg_set_id, 'compose_pass.real_duration_ns')) AS real_duration_ns,
  cast_int!(extract_arg(s.arg_set_id, 'compose_pass.real_start_ns')) AS real_start_ns,
  cast_int!(extract_arg(s.arg_set_id, 'compose_pass.active_start_ns')) AS active_start_ns,
  cast_int!(extract_arg(s.arg_set_id, 'compose_pass.recomposed_count')) AS recomposed_count,
  cast_int!(extract_arg(s.arg_set_id, 'compose_pass.skipped_count')) AS skipped_count,
  cast_int!(extract_arg(s.arg_set_id, 'compose_pass.added_count')) AS added_count,
  cast_int!(extract_arg(s.arg_set_id, 'compose_pass.invalidated_count')) AS invalidated_count,
  cast_int!(extract_arg(s.arg_set_id, 'compose_pass.apply_ops_count')) AS apply_ops_count,
  cast_int!(extract_arg(s.arg_set_id, 'compose_pass.effects_dur_ns')) AS effects_dur_ns,
  cast_int!(extract_arg(s.arg_set_id, 'compose_pass.executed_node_count')) AS executed_node_count,
  cast_int!(extract_arg(s.arg_set_id, 'compose_pass.cached_node_count')) AS cached_node_count
FROM slice AS s
JOIN pass_arg_sets AS pa USING (arg_set_id)
JOIN _compose_track_context AS tc ON tc.track_id = s.track_id;

CREATE PERFETTO INDEX _android_compose_passes_base_id_idx ON _android_compose_passes_base(
  id
);

CREATE PERFETTO TABLE _android_compose_do_frames AS
WITH
  raw_df AS (
    SELECT
      s.id,
      th.upid,
      tt.utid,
      s.ts,
      s.dur,
      iif(s.name = 'Choreographer#doFrame', NULL, str_split(s.name, ' ', 1)) AS token_str,
      iif(s.name = 'Choreographer#doFrame', NULL, str_split(s.name, ' ', 2)) AS trailing_str,
      s.name
    FROM slice AS s
    JOIN thread_track AS tt ON tt.id = s.track_id
    JOIN thread AS th ON th.utid = tt.utid
    WHERE
      s.dur > 0
      AND th.upid IS NOT NULL
      AND (s.name = 'Choreographer#doFrame'
      OR s.name GLOB 'Choreographer#doFrame [0-9]*'
      OR s.name GLOB 'Choreographer#doFrame -[0-9]*')
  )
SELECT
  id,
  upid,
  utid,
  ts,
  dur,
  CASE
    WHEN name = 'Choreographer#doFrame' THEN NULL
    WHEN token_str != ''
    AND token_str NOT GLOB '*[^0-9]*'
    AND cast_int!(token_str) > 0 THEN cast_int!(token_str)
    ELSE NULL
  END AS frame_id
FROM raw_df
WHERE
  name = 'Choreographer#doFrame'
  OR (trailing_str IS NULL
  AND ((name GLOB 'Choreographer#doFrame [0-9]*'
  AND token_str != ''
  AND token_str NOT GLOB '*[^0-9]*')
  OR (name GLOB 'Choreographer#doFrame -[0-9]*'
  AND length(token_str) > 1
  AND substr(token_str, 2) NOT GLOB '*[^0-9]*')));

CREATE PERFETTO INDEX _android_compose_do_frames_id_idx ON _android_compose_do_frames(
  id
);

CREATE PERFETTO TABLE _android_compose_actual_frame_timeline AS
SELECT
  id,
  upid,
  surface_frame_token,
  ts,
  dur,
  jank_type,
  jank_tag,
  CASE
    WHEN jank_tag = 'Self Jank'
    OR coalesce(jank_type, '') GLOB '*App Deadline Missed*'
    OR coalesce(jank_type, '') GLOB '*App Resynced Jitter*' THEN 2
    WHEN coalesce(jank_type, '') != ''
    AND jank_type != 'None' THEN 1
    ELSE 0
  END AS jank_rank
FROM actual_frame_timeline_slice
WHERE
  upid IS NOT NULL
  AND surface_frame_token IS NOT NULL
  AND surface_frame_token > 0
  AND dur > 0;

CREATE PERFETTO INDEX _android_compose_afs_upid_token_idx ON _android_compose_actual_frame_timeline(
  upid,
  surface_frame_token
);

CREATE PERFETTO TABLE _android_compose_expected_frame_timeline AS
SELECT id, upid, surface_frame_token, ts, dur
FROM expected_frame_timeline_slice
WHERE
  upid IS NOT NULL
  AND surface_frame_token IS NOT NULL
  AND surface_frame_token > 0
  AND dur > 0;

CREATE PERFETTO INDEX _android_compose_efs_upid_token_idx ON _android_compose_expected_frame_timeline(
  upid,
  surface_frame_token
);

CREATE PERFETTO TABLE _android_compose_do_frame_enriched AS
WITH
  afs_ranked AS (
    SELECT
      df.id AS do_frame_id,
      afs.id AS actual_frame_timeline_id,
      afs.ts AS afs_ts,
      afs.dur AS afs_dur,
      afs.jank_type,
      afs.jank_tag,
      (afs.jank_tag = 'Self Jank'
      OR coalesce(afs.jank_type, '') GLOB '*App Deadline Missed*'
      OR coalesce(afs.jank_type, '') GLOB '*App Resynced Jitter*') AS is_jank,
      row_number() OVER (
        PARTITION BY
          df.id
        ORDER BY
          CAST(abs(afs.ts - df.ts) / 20000000 AS INT) ASC,
          afs.jank_rank DESC,
          abs(afs.ts - df.ts) ASC,
          afs.dur DESC,
          afs.id ASC
      ) AS rn
    FROM _android_compose_do_frames AS df
    JOIN _android_compose_actual_frame_timeline AS afs
      ON afs.upid = df.upid
      AND afs.surface_frame_token = df.frame_id
      AND abs(afs.ts - df.ts) <= 500000000
    WHERE
      df.frame_id IS NOT NULL
  ),
  efs_ranked AS (
    SELECT
      df.id AS do_frame_id,
      efs.dur AS expected_frame_dur_ns,
      row_number() OVER (
        PARTITION BY
          df.id
        ORDER BY abs(efs.ts - df.ts) ASC, efs.dur DESC, efs.id ASC
      ) AS rn
    FROM _android_compose_do_frames AS df
    JOIN _android_compose_expected_frame_timeline AS efs
      ON efs.upid = df.upid
      AND efs.surface_frame_token = df.frame_id
      AND abs(efs.ts - df.ts) <= 500000000
    WHERE
      df.frame_id IS NOT NULL
  )
SELECT
  df.id,
  df.upid,
  df.utid,
  df.ts,
  df.dur,
  df.frame_id,
  a.actual_frame_timeline_id,
  coalesce(a.afs_ts, df.ts) AS frame_ts,
  coalesce(a.afs_dur, df.dur) AS frame_dur,
  e.expected_frame_dur_ns,
  a.jank_type,
  a.jank_tag,
  a.is_jank
FROM _android_compose_do_frames AS df
LEFT JOIN afs_ranked AS a ON a.do_frame_id = df.id AND a.rn = 1
LEFT JOIN efs_ranked AS e ON e.do_frame_id = df.id AND e.rn = 1;

CREATE PERFETTO INDEX _android_compose_dfe_id_idx ON _android_compose_do_frame_enriched(
  id
);

-- All Compose UI Profiler passes (recomposition, apply/effects, deactivation,
-- measure, layout, layer params, and draw) enriched with overhead-subtracted
-- `active_dur_ns` and pre-joined frame timeline/jank metadata.
CREATE PERFETTO TABLE android_compose_passes(
  -- Pass slice ID.
  slice_id ID(slice.id),
  -- Track ID on which the pass slice was recorded.
  track_id JOINID(track.id),
  -- Thread ID of the pass thread, when thread-scoped.
  utid JOINID(thread.id),
  -- Name of the thread executing the pass, if known.
  thread_name STRING,
  -- OS thread ID (`tid`) of the thread executing the pass, if known.
  tid LONG,
  -- Process ID.
  upid JOINID(process.id),
  -- Pass slice start timestamp.
  ts TIMESTAMP,
  -- Raw pass slice duration (`-1` if unclosed).
  dur DURATION,
  -- Pass slice name (e.g. `Compose:recompose`, `Compose:measure`).
  name STRING,
  -- Profiler-assigned unique pass ID.
  pass_id LONG,
  -- Pass kind enum (`COMPOSE_PASS_*`).
  pass_kind STRING,
  -- Composition host or View owner identity hash.
  host_id LONG,
  -- Parent composition host ID for subcompositions, if any.
  parent_host_id LONG,
  -- Parent composition context composite key hash, if any.
  parent_context_hash LONG,
  -- Associated recomposition pass ID for apply passes, if any.
  recompose_pass_id LONG,
  -- Whether the pass was cancelled (`1` if cancelled).
  cancelled BOOL,
  -- Time spent paused inside profiler instrumentation during this pass.
  paused_duration_ns DURATION,
  -- Total wall duration recorded by the profiler clock, if recorded.
  real_duration_ns DURATION,
  -- Active execution duration (wall duration minus clamped paused overhead).
  active_dur_ns DURATION,
  -- Monotonic start timestamp from profiler clock.
  real_start_ns LONG,
  -- Pause-adjusted start timestamp for timeline alignment.
  active_start_ns LONG,
  -- Number of recomposed groups in this pass (recompose passes).
  recomposed_count LONG,
  -- Number of skipped groups in this pass (recompose passes).
  skipped_count LONG,
  -- Number of newly added groups in this pass (recompose passes).
  added_count LONG,
  -- Number of invalidated groups in this pass (recompose passes).
  invalidated_count LONG,
  -- Number of apply operations executed (apply passes).
  apply_ops_count LONG,
  -- Time spent executing remembered/forgotten/side effects (apply passes).
  effects_dur_ns DURATION,
  -- Number of UI nodes executed during measure/layout/draw/layerParams.
  executed_node_count LONG,
  -- Number of UI nodes reused from cache.
  cached_node_count LONG,
  -- Vsync frame token parsed from the matched `Choreographer#doFrame` slice, if present.
  frame_id LONG,
  -- Matched `Choreographer#doFrame` slice ID, if present.
  do_frame_id JOINID(slice.id),
  -- Correlated `actual_frame_timeline_slice` ID matched by `(upid, surface_frame_token)`, if present.
  actual_frame_timeline_id JOINID(slice.id),
  -- Start timestamp of the correlated `actual_frame_timeline_slice` or `Choreographer#doFrame` fallback, if present.
  frame_ts TIMESTAMP,
  -- Duration of the correlated `actual_frame_timeline_slice` or `Choreographer#doFrame` fallback, if present.
  frame_dur DURATION,
  -- SurfaceFlinger/HWUI jank classification string, if present.
  jank_type STRING,
  -- SurfaceFlinger jank tag (`Self Jank`, `No Jank`, etc.), if present.
  jank_tag STRING,
  -- Whether the correlated frame represents app-side jank (`1` = janky, `0` = non-jank, NULL = no frame or missing SurfaceFlinger timeline).
  is_jank BOOL,
  -- Enclosing outer Compose pass slice ID on the same `upid` and compatible `utid`, or NULL for top-level passes.
  parent_pass_slice_id JOINID(slice.id),
  -- `1` when enclosed inside an outer Compose pass, `0` otherwise.
  is_nested BOOL,
  -- Pass `active_dur_ns` minus direct child Compose passes' `active_dur_ns` (clamped `>= 0`).
  self_active_dur_ns DURATION,
  -- Pass clamped `paused_duration_ns` minus direct child Compose passes' clamped `paused_duration_ns` (clamped `>= 0`).
  self_paused_duration_ns DURATION,
  -- Expected frame duration from `expected_frame_timeline_slice` matched by `(upid, surface_frame_token)`, if present.
  expected_frame_dur_ns DURATION
)
AS
WITH
  pass_timings AS (
    SELECT
      b.id,
      _compose_active_dur!(
        b.raw_dur,
        b.real_duration_ns,
        b.paused_duration_ns,
        b.ts
      ) AS active_dur_ns,
      _compose_clamped_paused_dur!(
        b.raw_dur,
        b.real_duration_ns,
        b.paused_duration_ns,
        b.ts
      ) AS clamped_paused_dur_ns
    FROM _android_compose_passes_base AS b
  ),
  pass_nesting_candidates AS (
    SELECT
      c.id AS child_slice_id,
      p.id AS parent_pass_slice_id,
      row_number() OVER (
        PARTITION BY
          c.id
        ORDER BY p.dur ASC, p.ts DESC, p.id DESC
      ) AS rn
    FROM _interval_intersect!(
      (_android_compose_passes_base, _android_compose_passes_base),
      (upid)
    ) AS ii
    JOIN _android_compose_passes_base AS p ON p.id = ii.id_0
    JOIN _android_compose_passes_base AS c ON c.id = ii.id_1
    WHERE
      p.id != c.id
      AND p.raw_dur > 0
      AND c.raw_dur > 0
      AND (c.utid IS NULL OR p.utid IS NULL OR c.utid = p.utid)
      AND p.ts <= c.ts
      AND p.ts + p.dur >= c.ts + c.dur
      AND (p.dur > c.dur OR (p.dur = c.dur AND p.id < c.id))
  ),
  pass_parents AS (
    SELECT child_slice_id, parent_pass_slice_id
    FROM pass_nesting_candidates
    WHERE
      rn = 1
  ),
  direct_child_sums AS (
    SELECT
      pp.parent_pass_slice_id AS slice_id,
      sum(pt.active_dur_ns) AS child_active_dur_ns,
      sum(pt.clamped_paused_dur_ns) AS child_paused_dur_ns
    FROM pass_parents AS pp
    JOIN pass_timings AS pt ON pt.id = pp.child_slice_id
    GROUP BY
      pp.parent_pass_slice_id
  ),
  frame_candidates AS (
    SELECT
      ii.id_0 AS slice_id,
      df.frame_id,
      df.id AS do_frame_id,
      df.actual_frame_timeline_id,
      df.frame_ts,
      df.frame_dur,
      df.expected_frame_dur_ns,
      df.jank_type,
      df.jank_tag,
      df.is_jank,
      row_number() OVER (
        PARTITION BY
          ii.id_0
        ORDER BY ii.dur DESC, df.dur ASC, df.id ASC
      ) AS rank_in_pass
    FROM _interval_intersect!(
      (_android_compose_passes_base, _android_compose_do_frames),
      (upid)
    ) AS ii
    JOIN _android_compose_passes_base AS b ON b.id = ii.id_0
    JOIN _android_compose_do_frame_enriched AS df ON df.id = ii.id_1
    WHERE
      b.utid IS NULL
      OR df.utid = b.utid
  )
SELECT
  b.id AS slice_id,
  b.track_id,
  b.utid,
  b.thread_name,
  b.tid,
  b.upid,
  b.ts,
  b.raw_dur AS dur,
  b.name,
  b.pass_id,
  b.pass_kind,
  b.host_id,
  b.parent_host_id,
  b.parent_context_hash,
  b.recompose_pass_id,
  b.cancelled,
  b.paused_duration_ns,
  b.real_duration_ns,
  pt.active_dur_ns,
  b.real_start_ns,
  b.active_start_ns,
  b.recomposed_count,
  b.skipped_count,
  b.added_count,
  b.invalidated_count,
  b.apply_ops_count,
  b.effects_dur_ns,
  b.executed_node_count,
  b.cached_node_count,
  fc.frame_id,
  fc.do_frame_id,
  fc.actual_frame_timeline_id,
  fc.frame_ts,
  fc.frame_dur,
  fc.jank_type,
  fc.jank_tag,
  fc.is_jank,
  pp.parent_pass_slice_id,
  (pp.parent_pass_slice_id IS NOT NULL) AS is_nested,
  max(0, pt.active_dur_ns - coalesce(dcs.child_active_dur_ns, 0)) AS self_active_dur_ns,
  max(0, pt.clamped_paused_dur_ns - coalesce(dcs.child_paused_dur_ns, 0)) AS self_paused_duration_ns,
  fc.expected_frame_dur_ns
FROM _android_compose_passes_base AS b
JOIN pass_timings AS pt ON pt.id = b.id
LEFT JOIN pass_parents AS pp ON pp.child_slice_id = b.id
LEFT JOIN direct_child_sums AS dcs ON dcs.slice_id = b.id
LEFT JOIN frame_candidates AS fc ON fc.slice_id = b.id AND fc.rank_in_pass = 1
ORDER BY
  b.ts,
  b.id;

CREATE PERFETTO INDEX _android_compose_passes_slice_id_idx ON android_compose_passes(
  slice_id
);

CREATE PERFETTO INDEX _android_compose_passes_upid_pass_id_idx ON android_compose_passes(
  upid,
  pass_id
);

-- Per-frame aggregation of Compose UI Profiler passes, combining frame timeline
-- durations, jank flags, non-overlapping Compose active/paused overhead totals,
-- profiler-induced jank attribution, and pass counters.
CREATE PERFETTO TABLE android_compose_frames(
  -- Process ID.
  upid JOINID(process.id),
  -- Process name, when present in `process` table.
  process_name STRING,
  -- Matched `Choreographer#doFrame` slice ID.
  do_frame_id JOINID(slice.id),
  -- Vsync frame token parsed from `Choreographer#doFrame`.
  frame_id LONG,
  -- Correlated `actual_frame_timeline_slice` ID, if present.
  actual_frame_timeline_id JOINID(slice.id),
  -- Frame start timestamp from `actual_frame_timeline_slice` or `Choreographer#doFrame`.
  frame_ts TIMESTAMP,
  -- Actual frame duration in nanoseconds.
  frame_dur_ns DURATION,
  -- Expected frame duration in nanoseconds from `expected_frame_timeline_slice`, if present.
  expected_frame_dur_ns DURATION,
  -- SurfaceFlinger/HWUI jank classification string, if present.
  jank_type STRING,
  -- SurfaceFlinger jank tag (`Self Jank`, `No Jank`, etc.), if present.
  jank_tag STRING,
  -- Whether the frame represents app-side jank (`1` = janky, `0` = non-jank, NULL = missing timeline).
  is_jank BOOL,
  -- Number of Compose passes attributed to this frame.
  pass_count LONG,
  -- Number of cancelled Compose passes in this frame.
  cancelled_pass_count LONG,
  -- Comma-separated distinct `pass_kind` values in this frame, ordered by first occurrence.
  pass_kinds_csv STRING,
  -- Total non-overlapping Compose active duration in this frame.
  compose_active_dur_ns DURATION,
  -- Total non-overlapping Compose profiler paused overhead in this frame.
  compose_paused_dur_ns DURATION,
  -- Total non-overlapping Compose wall duration (`compose_active_dur_ns + compose_paused_dur_ns`).
  compose_wall_dur_ns DURATION,
  -- Frame duration minus Compose profiler paused overhead (clamped `>= 0`).
  adjusted_frame_dur_ns DURATION,
  -- `1` if the frame janked over `expected_frame_dur_ns` solely due to `compose_paused_dur_ns`, `0` otherwise.
  is_profiler_induced_jank BOOL,
  -- Total recomposed group count across passes in this frame.
  recomposed_count LONG,
  -- Total skipped group count across passes in this frame.
  skipped_count LONG,
  -- Total added group count across passes in this frame.
  added_count LONG,
  -- Total invalidated group count across passes in this frame.
  invalidated_count LONG,
  -- Total apply operations count across passes in this frame.
  apply_ops_count LONG,
  -- Total effects duration in nanoseconds across passes in this frame.
  effects_dur_ns DURATION,
  -- Total executed UI node count across passes in this frame.
  executed_node_count LONG,
  -- Total cached UI node count across passes in this frame.
  cached_node_count LONG
)
AS
WITH
  ordered_pass_kinds AS (
    SELECT upid, do_frame_id, pass_kind, min(ts) AS first_ts
    FROM android_compose_passes
    WHERE
      do_frame_id IS NOT NULL
    GROUP BY
      upid,
      do_frame_id,
      pass_kind
  ),
  pass_kinds_agg AS (
    SELECT
      upid,
      do_frame_id,
      group_concat(pass_kind, ',' ORDER BY first_ts ASC, pass_kind ASC) AS pass_kinds_csv
    FROM ordered_pass_kinds
    GROUP BY
      upid,
      do_frame_id
  ),
  frame_agg AS (
    SELECT
      p.upid,
      p.do_frame_id,
      max(p.frame_id) AS frame_id,
      max(p.actual_frame_timeline_id) AS actual_frame_timeline_id,
      min(p.frame_ts) AS frame_ts,
      max(p.frame_dur) AS frame_dur_ns,
      max(p.expected_frame_dur_ns) AS expected_frame_dur_ns,
      max(p.jank_type) AS jank_type,
      max(p.jank_tag) AS jank_tag,
      max(p.is_jank) AS is_jank,
      count() AS pass_count,
      sum(coalesce(p.cancelled, 0)) AS cancelled_pass_count,
      sum(p.self_active_dur_ns) AS compose_active_dur_ns,
      sum(p.self_paused_duration_ns) AS compose_paused_dur_ns,
      sum(p.self_active_dur_ns + p.self_paused_duration_ns) AS compose_wall_dur_ns,
      max(0, max(p.frame_dur) - sum(p.self_paused_duration_ns)) AS adjusted_frame_dur_ns,
      CASE
        WHEN max(p.is_jank) = 1
        AND max(p.expected_frame_dur_ns) IS NOT NULL
        AND max(p.frame_dur) > max(p.expected_frame_dur_ns)
        AND (max(p.frame_dur) - sum(p.self_paused_duration_ns))
        <= max(p.expected_frame_dur_ns) THEN 1
        ELSE 0
      END AS is_profiler_induced_jank,
      sum(coalesce(p.recomposed_count, 0)) AS recomposed_count,
      sum(coalesce(p.skipped_count, 0)) AS skipped_count,
      sum(coalesce(p.added_count, 0)) AS added_count,
      sum(coalesce(p.invalidated_count, 0)) AS invalidated_count,
      sum(coalesce(p.apply_ops_count, 0)) AS apply_ops_count,
      sum(coalesce(p.effects_dur_ns, 0)) AS effects_dur_ns,
      sum(coalesce(p.executed_node_count, 0)) AS executed_node_count,
      sum(coalesce(p.cached_node_count, 0)) AS cached_node_count
    FROM android_compose_passes AS p
    WHERE
      p.do_frame_id IS NOT NULL
    GROUP BY
      p.upid,
      p.do_frame_id
  )
SELECT
  fa.upid,
  pr.name AS process_name,
  fa.do_frame_id,
  fa.frame_id,
  fa.actual_frame_timeline_id,
  fa.frame_ts,
  fa.frame_dur_ns,
  fa.expected_frame_dur_ns,
  fa.jank_type,
  fa.jank_tag,
  fa.is_jank,
  fa.pass_count,
  fa.cancelled_pass_count,
  pka.pass_kinds_csv,
  fa.compose_active_dur_ns,
  fa.compose_paused_dur_ns,
  fa.compose_wall_dur_ns,
  fa.adjusted_frame_dur_ns,
  fa.is_profiler_induced_jank,
  fa.recomposed_count,
  fa.skipped_count,
  fa.added_count,
  fa.invalidated_count,
  fa.apply_ops_count,
  fa.effects_dur_ns,
  fa.executed_node_count,
  fa.cached_node_count
FROM frame_agg AS fa
LEFT JOIN process AS pr USING (upid)
LEFT JOIN pass_kinds_agg AS pka USING (upid, do_frame_id)
ORDER BY
  fa.frame_ts ASC,
  fa.upid ASC,
  fa.do_frame_id ASC;

CREATE PERFETTO INDEX _android_compose_frames_upid_idx ON android_compose_frames(
  upid,
  do_frame_id
);
