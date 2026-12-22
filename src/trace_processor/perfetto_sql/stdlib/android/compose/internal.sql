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

-- Matches either an unsharded Compose auxiliary track name or a sharded variant
-- (`<base_name> [<shard>]`). Escapes `[` as `[[]` for SQLite `GLOB`.
CREATE PERFETTO MACRO _compose_track_match(
  -- Track table alias.
  track_alias Expr,
  -- Base track name literal without shard suffix.
  base_name Expr
)
RETURNS Expr
AS (
  $track_alias.name = $base_name
  OR $track_alias.name GLOB ($base_name || ' [[]*')
);

-- Computes non-negative wall duration for Compose spans, falling back to slice
-- duration when `real_duration_ns` is not recorded and clamping open (`dur = -1`)
-- slices at `trace_end()`.
CREATE PERFETTO MACRO _compose_wall_dur(
  -- Raw slice duration (`slice.dur`).
  dur Expr,
  -- Wall duration reported by the Compose profiler extension.
  real_duration_ns Expr,
  -- Slice start timestamp (`slice.ts`).
  ts Expr
)
RETURNS Expr
AS max(
  0,
  coalesce(
    $real_duration_ns,
    iif(($dur) = -1, trace_end() - ($ts), max(0, $dur))
  )
);

-- Clamps non-negative paused profiler overhead to `_compose_wall_dur!`.
CREATE PERFETTO MACRO _compose_clamped_paused_dur(
  -- Raw slice duration (`slice.dur`).
  dur Expr,
  -- Wall duration reported by the Compose profiler extension.
  real_duration_ns Expr,
  -- Paused profiler overhead reported by the Compose profiler extension.
  paused_duration_ns Expr,
  -- Slice start timestamp (`slice.ts`).
  ts Expr
)
RETURNS Expr
AS min(
  max(0, coalesce($paused_duration_ns, 0)),
  _compose_wall_dur!($dur, $real_duration_ns, $ts)
);

-- Computes active duration (wall duration minus clamped paused profiler overhead)
-- for Compose spans.
CREATE PERFETTO MACRO _compose_active_dur(
  -- Raw slice duration (`slice.dur`).
  dur Expr,
  -- Wall duration reported by the Compose profiler extension.
  real_duration_ns Expr,
  -- Paused profiler overhead reported by the Compose profiler extension.
  paused_duration_ns Expr,
  -- Slice start timestamp (`slice.ts`).
  ts Expr
)
RETURNS Expr
AS max(
  0,
  _compose_wall_dur!($dur, $real_duration_ns, $ts)
  - _compose_clamped_paused_dur!($dur, $real_duration_ns, $paused_duration_ns, $ts)
);

-- Shared track context resolving `(track_id -> track_name, utid, thread_name, tid, upid)`
-- across thread-scoped tracks, parented child tracks, and legacy process-scoped tracks.
-- Note: On sharded auxiliary tracks (`<base_name> [<shard>]`), `[shard]` may be a
-- Java `Thread.id` on legacy process-scoped tracks or an OS `tid` on thread-scoped tracks.
CREATE PERFETTO VIEW _compose_track_context(
  -- Track ID (`track.id`).
  track_id ID(track.id),
  -- Track name (empty string when unnamed).
  track_name STRING,
  -- Thread ID when thread-scoped or parented under a thread track, else NULL
  -- (e.g. legacy process-scoped tracks where `[shard]` is a Java `Thread.id`).
  utid JOINID(thread.id),
  -- Thread name when `utid` is present, else NULL.
  thread_name STRING,
  -- OS thread ID (`tid`) when `utid` is present, else NULL (distinct from
  -- legacy Java `Thread.id` track shards).
  tid LONG,
  -- Process ID (`0` when unresolved).
  upid JOINID(process.id)
)
AS
SELECT
  t.id AS track_id,
  coalesce(t.name, '') AS track_name,
  coalesce(tt.utid, ptt.utid) AS utid,
  th.name AS thread_name,
  th.tid AS tid,
  coalesce(th.upid, pt.upid, ppt.upid, 0) AS upid
FROM track AS t
LEFT JOIN thread_track AS tt ON tt.id = t.id
LEFT JOIN thread_track AS ptt ON ptt.id = t.parent_id
LEFT JOIN thread AS th ON th.utid = coalesce(tt.utid, ptt.utid)
LEFT JOIN process_track AS pt ON pt.id = t.id
LEFT JOIN process_track AS ppt ON ppt.id = t.parent_id;

-- Lookup table mapping `(upid, group_key)` to a non-empty composable display name
-- resolved from `Compose:SlotTree` and `Compose:RecomposeDetails` slices.
CREATE PERFETTO TABLE _compose_group_names(
  -- Process ID.
  upid JOINID(process.id),
  -- Compose compiler group key.
  group_key LONG,
  -- Resolved display name for the group key.
  display_name STRING
)
AS
WITH
  raw_names AS (
    SELECT
      tc.upid,
      coalesce(
        cast_int!(extract_arg(s.arg_set_id, 'compose_tree_node.group_key')),
        cast_int!(extract_arg(s.arg_set_id, 'compose_group.group_key'))
      ) AS group_key,
      s.name AS display_name
    FROM slice AS s
    JOIN _compose_track_context AS tc ON tc.track_id = s.track_id
    WHERE
      (tc.track_name = 'Compose:SlotTree'
      OR tc.track_name = 'Compose:RecomposeDetails'
      OR tc.track_name GLOB 'Compose:RecomposeDetails [[]*')
      AND s.name IS NOT NULL
      AND s.name != ''
  )
SELECT upid, group_key, min(display_name) AS display_name
FROM raw_names
WHERE
  group_key IS NOT NULL
  AND group_key != 0
GROUP BY
  upid,
  group_key;
