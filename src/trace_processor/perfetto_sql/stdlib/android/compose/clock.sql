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

-- Per-thread running/paused intervals emitted on `Compose:ProfilerClock`
-- showing when the profiler pauseable clock was actively timing application
-- work vs paused inside profiler overhead.
CREATE PERFETTO TABLE android_compose_clock_state(
  -- Underlying slice ID on the `Compose:ProfilerClock` track.
  slice_id ID(slice.id),
  -- Process ID.
  upid JOINID(process.id),
  -- Thread ID when parented under a thread track, or NULL on legacy process-scoped `[shard]` tracks.
  utid JOINID(thread.id),
  -- Auxiliary clock track name (including optional `[shard]` suffix, which may
  -- be an OS `tid` or a legacy Java `Thread.id`).
  track_name STRING,
  -- Interval start timestamp.
  ts TIMESTAMP,
  -- Interval duration.
  dur DURATION,
  -- Clock state (`Running` or `Paused`).
  state STRING
)
AS
SELECT
  s.id AS slice_id,
  tc.upid,
  tc.utid,
  tc.track_name,
  s.ts,
  s.dur,
  coalesce(s.name, '') AS state
FROM slice AS s
JOIN track AS t ON t.id = s.track_id
JOIN _compose_track_context AS tc ON tc.track_id = t.id
WHERE
  _compose_track_match!(t, 'Compose:ProfilerClock')
  AND s.name IN ('Running', 'Paused')
  AND s.dur > 0
ORDER BY
  s.ts,
  s.id;

CREATE PERFETTO INDEX _android_compose_clock_state_upid_ts_idx ON android_compose_clock_state(
  upid,
  ts,
  slice_id
);
