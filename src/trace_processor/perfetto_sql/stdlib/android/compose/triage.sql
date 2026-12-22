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

INCLUDE PERFETTO MODULE android.compose.passes;

INCLUDE PERFETTO MODULE android.compose.recompose;

INCLUDE PERFETTO MODULE android.compose.state;

INCLUDE PERFETTO MODULE android.compose.ui;

-- Single-query Compose UI Profiler triage summary surfacing non-overlapping
-- pass totals (`self_active_dur_ns` vs `self_paused_duration_ns`, split by
-- in-frame vs out-of-frame), janky frames (`is_jank = 1`) with profiler-induced
-- jank attribution, hot recomposed/added composables (`$dirty` decoded,
-- `self_active_dur_ns`), top invalidating state writes/direct invalidations
-- deduplicated per target pass, slowest UI nodes split by execution status and
-- exact invalidation causes, top apply operations / effects, and per-process
-- efficiency summary rows.
CREATE PERFETTO VIEW android_compose_triage_summary(
  -- Summary section (`PASS_TOTALS`, `JANKY_FRAMES`, `HOT_RECOMPOSITIONS`, `INVALIDATIONS`, `SLOW_UI_NODES`, `APPLY_OPS`, `EFFICIENCY`).
  section STRING,
  -- 1-based rank within each section and process (`1..N`, capped at 10 per process outside `PASS_TOTALS` and `EFFICIENCY`).
  rank LONG,
  -- Process ID.
  upid JOINID(process.id),
  -- Process name, when present in `process` table.
  process_name STRING,
  -- Primary subject label (pass kind, frame ID, composable name, state name, UI pass and composition path, apply op, or efficiency metric).
  item_name STRING,
  -- Contextual detail (thread and frame status, jank type/passes/profiler attribution, status and dirty summary, invalidation flow and callsite, UI node/status/causes, apply op/composable name, or efficiency breakdown).
  detail STRING,
  -- Event, frame, pass, or operation count.
  count LONG,
  -- Total non-overlapping self active duration in milliseconds (deduplicated target pass active duration for `INVALIDATIONS`, effects duration for `apply_effects`, or NULL for percentage/frame-count rows).
  active_dur_ms DOUBLE,
  -- Non-overlapping wall duration in milliseconds for `PASS_TOTALS` and `out_of_frame_passes`, frame duration for `JANKY_FRAMES`, or NULL otherwise.
  wall_dur_ms DOUBLE,
  -- Non-overlapping paused profiler overhead in milliseconds for `PASS_TOTALS`, `JANKY_FRAMES`, `out_of_frame_passes`, and `profiler_induced_jank`, or NULL otherwise.
  overhead_ms DOUBLE,
  -- Overlapping Android frame ID (`JANKY_FRAMES` section), if applicable.
  frame_id LONG,
  -- SurfaceFlinger jank tag (`JANKY_FRAMES` section), if applicable.
  jank_tag STRING
)
AS
WITH
  pass_totals AS (
    SELECT
      'PASS_TOTALS' AS section,
      row_number() OVER (
        PARTITION BY
          p.upid
        ORDER BY
          sum(p.self_active_dur_ns) DESC,
          sum(p.self_active_dur_ns + p.self_paused_duration_ns) DESC,
          count() DESC,
          p.pass_kind ASC,
          coalesce(p.thread_name, 'unknown') ASC,
          iif(p.do_frame_id IS NOT NULL, 1, 0) DESC
      ) AS rank,
      p.upid,
      pr.name AS process_name,
      p.pass_kind AS item_name,
      coalesce(p.thread_name, 'unknown')
      || iif(p.do_frame_id IS NOT NULL, ' | in-frame', ' | out-of-frame') AS detail,
      count() AS count,
      sum(p.self_active_dur_ns) / 1e6 AS active_dur_ms,
      sum(p.self_active_dur_ns + p.self_paused_duration_ns) / 1e6 AS wall_dur_ms,
      sum(p.self_paused_duration_ns) / 1e6 AS overhead_ms,
      NULL AS frame_id,
      NULL AS jank_tag
    FROM android_compose_passes AS p
    LEFT JOIN process AS pr USING (upid)
    GROUP BY
      p.upid,
      pr.name,
      p.pass_kind,
      coalesce(p.thread_name, 'unknown'),
      iif(p.do_frame_id IS NOT NULL, 1, 0)
  ),
  janky_frames_ranked AS (
    SELECT
      'JANKY_FRAMES' AS section,
      row_number() OVER (
        PARTITION BY
          f.upid
        ORDER BY
          f.compose_active_dur_ns DESC,
          f.frame_dur_ns DESC,
          f.do_frame_id ASC
      ) AS rank,
      f.upid,
      f.process_name,
      'frame ' || f.frame_id AS item_name,
      coalesce(f.jank_type, 'None') || ' | passes: '
      || coalesce(f.pass_kinds_csv, '')
      || iif(f.is_profiler_induced_jank = 1, ' [profiler-induced]', '') AS detail,
      f.pass_count AS count,
      f.compose_active_dur_ns / 1e6 AS active_dur_ms,
      f.frame_dur_ns / 1e6 AS wall_dur_ms,
      f.compose_paused_dur_ns / 1e6 AS overhead_ms,
      f.frame_id,
      coalesce(f.jank_tag, 'Unknown') AS jank_tag
    FROM android_compose_frames AS f
    WHERE
      f.is_jank = 1
  ),
  janky_frames AS (SELECT * FROM janky_frames_ranked WHERE rank <= 10),
  hot_recomp_agg AS (
    SELECT
      r.upid,
      pr.name AS process_name,
      iif(r.name != '', r.name, 'group#' || r.group_key) AS item_name,
      r.status,
      CASE
        WHEN count(DISTINCT nullif(r.dirty_summary, '')) = 1 THEN max(
          nullif(r.dirty_summary, '')
        )
        WHEN count(DISTINCT nullif(r.dirty_summary, '')) > 1 THEN 'mixed ('
        || count(DISTINCT nullif(r.dirty_summary, ''))
        || ' patterns)'
        ELSE ''
      END AS sample_dirty,
      count() AS count,
      sum(r.self_active_dur_ns) AS active_dur_ns
    FROM android_compose_recompose_spans AS r
    LEFT JOIN process AS pr USING (upid)
    WHERE
      r.status IN (
        'GROUP_STATUS_ADDED',
        'GROUP_STATUS_RECOMPOSED',
        'GROUP_STATUS_RECOMPOSED_PROVIDERS',
        'GROUP_STATUS_INVALIDATED'
      )
    GROUP BY
      r.upid,
      pr.name,
      iif(r.name != '', r.name, 'group#' || r.group_key),
      r.status
  ),
  hot_recomp_ranked AS (
    SELECT
      'HOT_RECOMPOSITIONS' AS section,
      row_number() OVER (
        PARTITION BY
          upid
        ORDER BY active_dur_ns DESC, count DESC, item_name ASC, status ASC
      ) AS rank,
      upid,
      process_name,
      item_name,
      status || iif(sample_dirty != '', ' | ' || sample_dirty, '') AS detail,
      count,
      active_dur_ns / 1e6 AS active_dur_ms,
      NULL AS wall_dur_ms,
      NULL AS overhead_ms,
      NULL AS frame_id,
      NULL AS jank_tag
    FROM hot_recomp_agg
  ),
  hot_recomp AS (SELECT * FROM hot_recomp_ranked WHERE rank <= 10),
  invalidation_base AS (
    SELECT
      inv.upid,
      pr.name AS process_name,
      iif(inv.state_display_name != '', inv.state_display_name, inv.kind) AS item_name,
      inv.kind,
      inv.write_top_frame,
      inv.event_slice_id,
      inv.target_slice_id,
      inv.target_active_dur_ns
    FROM android_compose_invalidations AS inv
    LEFT JOIN process AS pr USING (upid)
    WHERE
      inv.target_kind = 'PASS'
  ),
  invalidation_events AS (
    SELECT
      upid,
      process_name,
      item_name,
      kind,
      write_top_frame,
      count(DISTINCT event_slice_id) AS event_count
    FROM invalidation_base
    GROUP BY
      upid,
      process_name,
      item_name,
      kind,
      write_top_frame
  ),
  invalidation_targets AS (
    SELECT
      upid,
      item_name,
      kind,
      write_top_frame,
      target_slice_id,
      max(target_active_dur_ns) AS target_active_dur_ns
    FROM invalidation_base
    GROUP BY
      upid,
      item_name,
      kind,
      write_top_frame,
      target_slice_id
  ),
  invalidation_agg AS (
    SELECT
      e.upid,
      e.process_name,
      e.item_name,
      e.kind || ' -> PASS (' || count()
      || iif(count() = 1, ' pass)', ' passes)')
      || coalesce(' @ ' || e.write_top_frame, '') AS detail,
      e.event_count AS count,
      sum(t.target_active_dur_ns) AS target_active_ns
    FROM invalidation_events AS e
    JOIN invalidation_targets AS t
      ON t.upid = e.upid
      AND t.item_name = e.item_name
      AND t.kind = e.kind
      AND t.write_top_frame IS e.write_top_frame
    GROUP BY
      e.upid,
      e.process_name,
      e.item_name,
      e.kind,
      e.write_top_frame,
      e.event_count
  ),
  top_invalidations_ranked AS (
    SELECT
      'INVALIDATIONS' AS section,
      row_number() OVER (
        PARTITION BY
          upid
        ORDER BY target_active_ns DESC, count DESC, item_name ASC, detail ASC
      ) AS rank,
      upid,
      process_name,
      item_name,
      detail,
      count,
      target_active_ns / 1e6 AS active_dur_ms,
      NULL AS wall_dur_ms,
      NULL AS overhead_ms,
      NULL AS frame_id,
      NULL AS jank_tag
    FROM invalidation_agg
  ),
  top_invalidations AS (SELECT * FROM top_invalidations_ranked WHERE rank <= 10),
  ui_agg AS (
    SELECT
      u.upid,
      pr.name AS process_name,
      u.pass_kind || ' ' || u.role || ': '
      || coalesce(
        nullif(u.composition_path, ''),
        iif(u.name != '', u.name, 'node#' || u.node_id)
      ) AS item_name,
      iif(u.name != '', u.name, 'node#' || u.node_id) || ' | ' || u.status
      || iif(
        coalesce(u.causes_csv, '') != '',
        ' | ' || coalesce(u.causes_csv, ''),
        ''
      ) AS detail,
      count() AS count,
      sum(u.self_active_dur_ns) AS active_dur_ns
    FROM android_compose_ui_spans AS u
    LEFT JOIN process AS pr USING (upid)
    GROUP BY
      u.upid,
      pr.name,
      u.pass_kind,
      u.role,
      u.composition_path,
      iif(u.name != '', u.name, 'node#' || u.node_id),
      u.status,
      coalesce(nullif(u.causes_csv, ''), u.status)
  ),
  slow_ui_ranked AS (
    SELECT
      'SLOW_UI_NODES' AS section,
      row_number() OVER (
        PARTITION BY
          upid
        ORDER BY active_dur_ns DESC, count DESC, item_name ASC, detail ASC
      ) AS rank,
      upid,
      process_name,
      item_name,
      detail,
      count,
      active_dur_ns / 1e6 AS active_dur_ms,
      NULL AS wall_dur_ms,
      NULL AS overhead_ms,
      NULL AS frame_id,
      NULL AS jank_tag
    FROM ui_agg
  ),
  slow_ui AS (SELECT * FROM slow_ui_ranked WHERE rank <= 10),
  apply_ops_agg AS (
    SELECT
      a.upid,
      pr.name AS process_name,
      a.kind || ': '
      || coalesce(
        nullif(a.composition_path, ''),
        nullif(a.composable_name, ''),
        nullif(a.name, ''),
        a.kind
      ) AS item_name,
      max(coalesce(nullif(a.composable_name, ''), nullif(a.name, ''), a.kind)) AS detail,
      count() AS count,
      sum(a.self_active_dur_ns) AS active_dur_ns
    FROM android_compose_apply_ops AS a
    LEFT JOIN process AS pr USING (upid)
    GROUP BY
      a.upid,
      pr.name,
      a.kind,
      coalesce(
        nullif(a.composition_path, ''),
        nullif(a.composable_name, ''),
        nullif(a.name, ''),
        a.kind
      )
  ),
  apply_ops_ranked AS (
    SELECT
      'APPLY_OPS' AS section,
      row_number() OVER (
        PARTITION BY
          upid
        ORDER BY active_dur_ns DESC, count DESC, item_name ASC, detail ASC
      ) AS rank,
      upid,
      process_name,
      item_name,
      detail,
      count,
      active_dur_ns / 1e6 AS active_dur_ms,
      NULL AS wall_dur_ms,
      NULL AS overhead_ms,
      NULL AS frame_id,
      NULL AS jank_tag
    FROM apply_ops_agg
  ),
  apply_ops AS (SELECT * FROM apply_ops_ranked WHERE rank <= 10),
  efficiency_pass_stats AS (
    SELECT
      p.upid,
      pr.name AS process_name,
      sum(coalesce(p.recomposed_count, 0)) AS recomposed,
      sum(coalesce(p.skipped_count, 0)) AS skipped,
      sum(coalesce(p.added_count, 0)) AS added,
      sum(coalesce(p.invalidated_count, 0)) AS invalidated,
      sum(coalesce(p.executed_node_count, 0)) AS executed,
      sum(coalesce(p.cached_node_count, 0)) AS cached,
      sum(coalesce(p.apply_ops_count, 0)) AS apply_ops_count,
      sum(coalesce(p.effects_dur_ns, 0)) AS effects_dur_ns,
      sum(coalesce(p.cancelled, 0)) AS cancelled_passes,
      sum(iif(p.do_frame_id IS NULL, 1, 0)) AS out_of_frame_count,
      sum(iif(p.do_frame_id IS NULL, p.self_active_dur_ns, 0)) AS out_of_frame_active_ns,
      sum(
        iif(
          p.do_frame_id IS NULL,
          p.self_active_dur_ns + p.self_paused_duration_ns,
          0
        )
      ) AS out_of_frame_wall_ns,
      sum(iif(p.do_frame_id IS NULL, p.self_paused_duration_ns, 0)) AS out_of_frame_paused_ns,
      sum(p.self_active_dur_ns) AS total_active_ns
    FROM android_compose_passes AS p
    LEFT JOIN process AS pr USING (upid)
    GROUP BY
      p.upid,
      pr.name
  ),
  efficiency_frame_stats AS (
    SELECT
      f.upid,
      f.process_name,
      count() AS janky_count,
      sum(coalesce(f.is_profiler_induced_jank, 0)) AS profiler_induced_count,
      sum(iif(f.is_profiler_induced_jank = 1, f.compose_paused_dur_ns, 0)) AS profiler_induced_paused_ns
    FROM android_compose_frames AS f
    WHERE
      f.is_jank = 1
    GROUP BY
      f.upid,
      f.process_name
  ),
  efficiency_rows AS (
    SELECT
      1 AS sort_order,
      upid,
      process_name,
      'recompose_skip_pct' AS item_name,
      'skip='
      || round(
        100.0 * skipped / (recomposed + skipped + added + invalidated),
        1
      )
      || '% (recomposed='
      || recomposed
      || ', skipped='
      || skipped
      || ', added='
      || added
      || ', invalidated='
      || invalidated
      || ')' AS detail,
      (recomposed + skipped + added + invalidated) AS count,
      NULL AS active_dur_ms,
      NULL AS wall_dur_ms,
      NULL AS overhead_ms
    FROM efficiency_pass_stats
    WHERE
      (recomposed + skipped + added + invalidated) > 0
    UNION ALL
    SELECT
      2 AS sort_order,
      upid,
      process_name,
      'ui_cache_hit_pct' AS item_name,
      'cache=' || round(100.0 * cached / (executed + cached), 1)
      || '% (executed='
      || executed
      || ', cached='
      || cached
      || ')' AS detail,
      (executed + cached) AS count,
      NULL AS active_dur_ms,
      NULL AS wall_dur_ms,
      NULL AS overhead_ms
    FROM efficiency_pass_stats
    WHERE
      (executed + cached) > 0
    UNION ALL
    SELECT
      3 AS sort_order,
      upid,
      process_name,
      'out_of_frame_passes' AS item_name,
      coalesce(
        round(100.0 * out_of_frame_active_ns / nullif(total_active_ns, 0), 1),
        0.0
      )
      || '% of total pass active time' AS detail,
      out_of_frame_count AS count,
      out_of_frame_active_ns / 1e6 AS active_dur_ms,
      out_of_frame_wall_ns / 1e6 AS wall_dur_ms,
      out_of_frame_paused_ns / 1e6 AS overhead_ms
    FROM efficiency_pass_stats
    WHERE
      out_of_frame_count > 0
    UNION ALL
    SELECT
      4 AS sort_order,
      upid,
      process_name,
      'profiler_induced_jank' AS item_name,
      profiler_induced_count || ' of ' || janky_count || ' janky frames' AS detail,
      profiler_induced_count AS count,
      NULL AS active_dur_ms,
      NULL AS wall_dur_ms,
      profiler_induced_paused_ns / 1e6 AS overhead_ms
    FROM efficiency_frame_stats
    WHERE
      janky_count > 0
    UNION ALL
    SELECT
      5 AS sort_order,
      upid,
      process_name,
      'apply_effects' AS item_name,
      'cancelled_passes=' || cancelled_passes AS detail,
      apply_ops_count AS count,
      effects_dur_ns / 1e6 AS active_dur_ms,
      NULL AS wall_dur_ms,
      NULL AS overhead_ms
    FROM efficiency_pass_stats
    WHERE
      apply_ops_count > 0
      OR effects_dur_ns > 0
      OR cancelled_passes > 0
  ),
  efficiency AS (
    SELECT
      'EFFICIENCY' AS section,
      row_number() OVER (PARTITION BY upid ORDER BY sort_order ASC) AS rank,
      upid,
      process_name,
      item_name,
      detail,
      count,
      active_dur_ms,
      wall_dur_ms,
      overhead_ms,
      NULL AS frame_id,
      NULL AS jank_tag
    FROM efficiency_rows
  )
SELECT * FROM pass_totals
UNION ALL
SELECT * FROM janky_frames
UNION ALL
SELECT * FROM hot_recomp
UNION ALL
SELECT * FROM top_invalidations
UNION ALL
SELECT * FROM slow_ui
UNION ALL
SELECT * FROM apply_ops
UNION ALL
SELECT * FROM efficiency;
