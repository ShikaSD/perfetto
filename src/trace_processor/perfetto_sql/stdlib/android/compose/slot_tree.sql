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

INCLUDE PERFETTO MODULE graphs.scan;

-- Raw slot-tree delta stream emitted on `Compose:SlotTree`, enriched with
-- resolved group display names from `Compose:RecomposeDetails` when needed.
CREATE PERFETTO TABLE android_compose_slot_tree_events(
  -- Underlying `Compose:SlotTree` slice ID.
  slice_id ID(slice.id),
  -- Process ID.
  upid JOINID(process.id),
  -- Event timestamp.
  ts TIMESTAMP,
  -- Composition host identity hash.
  host_id LONG,
  -- Parent host identity hash for subcompositions, if any.
  parent_host_id LONG,
  -- Parent composition context composite key hash, if any.
  parent_context_hash LONG,
  -- 64-bit composite key hash identifying the node in its host.
  composite_key_hash LONG,
  -- Parent composite key hash (`0` at host root).
  parent_composite_key_hash LONG,
  -- Low 32 bits of the composite key hash.
  composite_key_hash_32 LONG,
  -- Compiler/runtime group key.
  group_key LONG,
  -- RecomposeScope identity hash (`0` if none).
  scope_id LONG,
  -- Emitted applier node identity hash (`LayoutNode`/`View`), if present.
  node_id LONG,
  -- Resolved display name for this slot-tree node.
  display_name STRING,
  -- Whether this event clears the host snapshot before applying this node (`1` = true).
  is_full_snapshot_reset BOOL,
  -- Whether this event removes the subtree rooted at `composite_key_hash` (`1` = true).
  removed_subtree BOOL,
  -- Whether this event marks the subtree rooted at `composite_key_hash` deactivated (`1` = true).
  deactivated_subtree BOOL,
  -- Whether the composition `host_id` was disposed (`1` = true).
  host_disposed BOOL,
  -- Previous composite key hash replaced by `composite_key_hash` on `reuseKey=207` key changes.
  replaced_composite_key_hash LONG
)
AS
WITH
  tree_slices AS (
    SELECT
      s.id AS slice_id,
      tc.upid AS upid,
      s.ts AS ts,
      coalesce(s.name, '') AS raw_name,
      coalesce(
        cast_int!(extract_arg(s.arg_set_id, 'compose_tree_node.host_id')),
        0
      ) AS host_id,
      cast_int!(extract_arg(s.arg_set_id, 'compose_tree_node.parent_host_id')) AS parent_host_id,
      cast_int!(
        extract_arg(s.arg_set_id, 'compose_tree_node.parent_context_hash')
      ) AS parent_context_hash,
      coalesce(
        cast_int!(
          extract_arg(s.arg_set_id, 'compose_tree_node.composite_key_hash')
        ),
        0
      ) AS composite_key_hash,
      coalesce(
        cast_int!(
          extract_arg(
            s.arg_set_id,
            'compose_tree_node.parent_composite_key_hash'
          )
        ),
        0
      ) AS parent_composite_key_hash,
      coalesce(
        cast_int!(
          extract_arg(s.arg_set_id, 'compose_tree_node.composite_key_hash_32')
        ),
        0
      ) AS composite_key_hash_32,
      coalesce(
        cast_int!(extract_arg(s.arg_set_id, 'compose_tree_node.group_key')),
        0
      ) AS group_key,
      coalesce(
        cast_int!(extract_arg(s.arg_set_id, 'compose_tree_node.scope_id')),
        0
      ) AS scope_id,
      cast_int!(extract_arg(s.arg_set_id, 'compose_tree_node.node_id')) AS node_id,
      coalesce(
        cast_int!(
          extract_arg(s.arg_set_id, 'compose_tree_node.is_full_snapshot_reset')
        ),
        0
      )
      != 0 AS is_full_snapshot_reset,
      coalesce(
        cast_int!(
          extract_arg(s.arg_set_id, 'compose_tree_node.removed_subtree')
        ),
        0
      )
      != 0 AS removed_subtree,
      coalesce(
        cast_int!(
          extract_arg(s.arg_set_id, 'compose_tree_node.deactivated_subtree')
        ),
        0
      )
      != 0 AS deactivated_subtree,
      coalesce(
        cast_int!(extract_arg(s.arg_set_id, 'compose_tree_node.host_disposed')),
        0
      )
      != 0 AS host_disposed,
      cast_int!(
        extract_arg(
          s.arg_set_id,
          'compose_tree_node.replaced_composite_key_hash'
        )
      ) AS replaced_composite_key_hash
    FROM slice AS s
    JOIN _compose_track_context AS tc ON tc.track_id = s.track_id
    WHERE
      tc.track_name = 'Compose:SlotTree'
  )
SELECT
  ts_row.slice_id,
  ts_row.upid,
  ts_row.ts,
  ts_row.host_id,
  ts_row.parent_host_id,
  ts_row.parent_context_hash,
  ts_row.composite_key_hash,
  ts_row.parent_composite_key_hash,
  ts_row.composite_key_hash_32,
  ts_row.group_key,
  ts_row.scope_id,
  ts_row.node_id,
  iif(ts_row.raw_name != '', ts_row.raw_name, coalesce(gn.display_name, '')) AS display_name,
  ts_row.is_full_snapshot_reset,
  ts_row.removed_subtree,
  ts_row.deactivated_subtree,
  ts_row.host_disposed,
  ts_row.replaced_composite_key_hash
FROM tree_slices AS ts_row
LEFT JOIN _compose_group_names AS gn
  ON gn.upid = ts_row.upid
  AND gn.group_key = ts_row.group_key
ORDER BY
  ts_row.ts,
  ts_row.slice_id;

CREATE PERFETTO INDEX _android_compose_slot_tree_upid_ts_idx ON android_compose_slot_tree_events(
  upid,
  ts,
  slice_id
);

CREATE PERFETTO TABLE _android_compose_slot_path_nodes AS
WITH
  latest_slot_events AS (
    SELECT
      upid,
      host_id,
      composite_key_hash,
      composite_key_hash_32,
      parent_composite_key_hash,
      parent_host_id,
      parent_context_hash,
      node_id,
      group_key,
      display_name,
      row_number() OVER (
        PARTITION BY
          upid,
          host_id,
          composite_key_hash
        ORDER BY
          iif(removed_subtree = 0 AND deactivated_subtree = 0, 0, 1),
          ts DESC,
          slice_id DESC
      ) AS rn
    FROM android_compose_slot_tree_events
    WHERE
      host_disposed = 0
      AND composite_key_hash != 0
  ),
  split_names AS (
    SELECT
      row_number() OVER (ORDER BY upid, host_id, composite_key_hash) AS id,
      upid,
      host_id,
      composite_key_hash,
      composite_key_hash_32,
      parent_composite_key_hash,
      parent_host_id,
      parent_context_hash,
      node_id,
      group_key,
      display_name,
      iif(
        instr(display_name, ' (') > 0,
        substr(display_name, 1, instr(display_name, ' (') - 1),
        display_name
      ) AS fqn,
      iif(
        instr(display_name, ' (') > 0,
        substr(display_name, instr(display_name, ' (') + 1),
        ''
      ) AS loc
    FROM latest_slot_events
    WHERE
      rn = 1
  )
SELECT
  id,
  upid,
  host_id,
  composite_key_hash,
  composite_key_hash_32,
  parent_composite_key_hash,
  parent_host_id,
  parent_context_hash,
  node_id,
  nullif(loc, '') AS loc,
  iif(
    display_name = ''
    OR group_key IN (
      100,
      125,
      -127,
      200,
      201,
      202,
      203,
      204,
      206,
      207,
      126665345,
      1000
    )
    OR fqn GLOB '*<anonymous>*'
    OR fqn GLOB '*lambda$*'
    OR fqn GLOB 'androidx.compose.runtime.CompositionLocalProvider*'
    OR fqn GLOB 'androidx.compose.runtime.saveable.SaveableStateHolderImpl.SaveableStateProvider*'
    OR fqn GLOB 'androidx.compose.ui.platform.WrappedComposition*'
    OR fqn GLOB 'androidx.compose.ui.platform.ComposeViewContext*'
    OR fqn GLOB 'androidx.compose.ui.platform.ComposeUiSharedResources*'
    OR fqn GLOB 'androidx.compose.ui.platform.ProvideCommonCompositionLocals*'
    OR fqn GLOB 'androidx.compose.ui.platform.AbstractComposeView*'
    OR fqn GLOB 'androidx.compose.ui.platform.ComposeView.*',
    NULL,
    coalesce(
      str_split(fqn, '.', length(fqn) - length(replace(fqn, '.', ''))),
      nullif(fqn, '')
    )
  ) AS seg_short
FROM split_names;

CREATE PERFETTO INDEX _android_compose_slot_path_nodes_key_idx ON _android_compose_slot_path_nodes(
  upid,
  host_id,
  composite_key_hash
);

CREATE PERFETTO TABLE _android_compose_slot_path_edges AS
SELECT p.id AS source_node_id, c.id AS dest_node_id
FROM _android_compose_slot_path_nodes AS c
JOIN _android_compose_slot_path_nodes AS p
  ON p.upid = c.upid
  AND p.host_id = c.host_id
  AND p.composite_key_hash = c.parent_composite_key_hash
WHERE
  c.parent_composite_key_hash != 0
  AND p.id != c.id
UNION ALL
SELECT a.id AS source_node_id, c.id AS dest_node_id
FROM _android_compose_slot_path_nodes AS c
JOIN _android_compose_slot_path_nodes AS a
  ON a.upid = c.upid
  AND a.host_id = c.parent_host_id
  AND a.composite_key_hash = c.parent_context_hash
WHERE
  c.parent_composite_key_hash = 0
  AND c.parent_host_id != 0
  AND c.parent_context_hash != 0
  AND a.id != c.id;

CREATE PERFETTO TABLE _android_compose_slot_path_roots AS
SELECT
  n.id,
  n.seg_short AS short_path,
  n.seg_short AS last_short,
  iif(n.seg_short IS NOT NULL, n.loc, NULL) AS last_loc,
  ' > ' AS sep,
  0 AS depth
FROM _android_compose_slot_path_nodes AS n
LEFT JOIN _android_compose_slot_path_edges AS e ON e.dest_node_id = n.id
WHERE
  e.dest_node_id IS NULL;

-- Resolved `@Composable` ancestry paths for every active Compose slot node.
--
-- Walks slot-group parent pointers and `parent_host_id` +
-- `parent_context_hash` subcomposition boundaries top-down, skipping
-- internal runtime groups, anonymous/lambda wrappers, and host/provider
-- bootstrap boilerplate, collapsing consecutive duplicate short names, and
-- preserving the trailing `(File.kt:line)` source location.
CREATE PERFETTO TABLE android_compose_slot_paths(
  -- Process ID (`process.upid`) owning the Compose tree.
  upid LONG,
  -- Compose composition host ID.
  host_id LONG,
  -- Full 64-bit slot-group composite key hash.
  composite_key_hash LONG,
  -- Low 32 bits of the slot-group composite key hash.
  composite_key_hash_32 LONG,
  -- Latest attached `LayoutNode` ID (`0` when unattached).
  node_id LONG,
  -- Leaf short `@Composable` name, or `''` if none exists on the path.
  composable_name STRING,
  -- Filtered `@Composable` ancestry path joined with `' > '` and trailing location.
  composition_path STRING
)
AS
SELECT
  n.upid,
  n.host_id,
  n.composite_key_hash,
  n.composite_key_hash_32,
  coalesce(n.node_id, 0) AS node_id,
  coalesce(s.last_short, '') AS composable_name,
  iif(
    s.short_path IS NOT NULL
    AND s.last_loc IS NOT NULL,
    s.short_path || ' ' || s.last_loc,
    coalesce(s.short_path, '')
  ) AS composition_path
FROM _graph_scan!(
  _android_compose_slot_path_edges,
  _android_compose_slot_path_roots,
  (short_path, last_short, last_loc, sep, depth),
  (
    SELECT
      t.id,
      CASE
        WHEN n.seg_short IS NULL THEN t.short_path
        WHEN n.seg_short = t.last_short THEN t.short_path
        WHEN t.short_path IS NULL THEN n.seg_short
        ELSE t.short_path || t.sep || n.seg_short
      END AS short_path,
      coalesce(n.seg_short, t.last_short) AS last_short,
      iif(n.seg_short IS NOT NULL, n.loc, t.last_loc) AS last_loc,
      t.sep AS sep,
      t.depth + 1 AS depth
    FROM $table AS t
    JOIN _android_compose_slot_path_nodes AS n
      ON n.id = t.id
    WHERE
      t.depth < 256
  )
) AS s
JOIN _android_compose_slot_path_nodes AS n ON n.id = s.id;

CREATE PERFETTO INDEX _android_compose_slot_paths_key_idx ON android_compose_slot_paths(
  upid,
  host_id,
  composite_key_hash
);

CREATE PERFETTO INDEX _android_compose_slot_paths_node_idx ON android_compose_slot_paths(
  upid,
  node_id
);

CREATE PERFETTO INDEX _android_compose_slot_paths_h32_idx ON android_compose_slot_paths(
  upid,
  composite_key_hash_32
);

CREATE PERFETTO TABLE _android_compose_slot_tree_meta AS
WITH
  ordered AS (
    SELECT
      slice_id,
      upid,
      host_id,
      composite_key_hash,
      removed_subtree,
      deactivated_subtree,
      host_disposed,
      is_full_snapshot_reset,
      replaced_composite_key_hash,
      row_number() OVER (ORDER BY ts, slice_id) AS global_seq
    FROM android_compose_slot_tree_events
  ),
  host_epoch AS (
    SELECT
      *,
      sum(iif(host_disposed = 1 OR is_full_snapshot_reset = 1, 1, 0)) OVER (
        PARTITION BY
          upid,
          host_id
        ORDER BY global_seq
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
      ) AS epoch
    FROM ordered
  ),
  del_stream AS (
    SELECT
      upid,
      host_id,
      epoch,
      composite_key_hash AS target_hash,
      global_seq AS del_seq,
      NULL AS upsert_slice_id,
      global_seq AS sort_seq
    FROM host_epoch
    WHERE
      (removed_subtree = 1 OR deactivated_subtree = 1)
      AND host_disposed = 0
    UNION ALL
    SELECT
      upid,
      host_id,
      epoch,
      replaced_composite_key_hash AS target_hash,
      global_seq AS del_seq,
      NULL AS upsert_slice_id,
      global_seq AS sort_seq
    FROM host_epoch
    WHERE
      replaced_composite_key_hash IS NOT NULL
      AND replaced_composite_key_hash != 0
      AND host_disposed = 0
    UNION ALL
    SELECT
      upid,
      host_id,
      epoch,
      composite_key_hash AS target_hash,
      0 AS del_seq,
      slice_id AS upsert_slice_id,
      global_seq AS sort_seq
    FROM host_epoch
    WHERE
      removed_subtree = 0
      AND deactivated_subtree = 0
      AND host_disposed = 0
  ),
  with_own_del AS (
    SELECT
      upsert_slice_id AS slice_id,
      coalesce(
        max(del_seq) OVER (
          PARTITION BY
            upid,
            host_id,
            epoch,
            target_hash
          ORDER BY sort_seq, iif(upsert_slice_id IS NULL, 0, 1)
          ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ),
        0
      ) AS own_del_seq
    FROM del_stream
  )
SELECT o.slice_id, o.global_seq, coalesce(w.own_del_seq, 0) AS own_del_seq
FROM ordered AS o
LEFT JOIN with_own_del AS w ON w.slice_id = o.slice_id;

CREATE PERFETTO INDEX _android_compose_slot_tree_meta_slice_idx ON _android_compose_slot_tree_meta(
  slice_id
);

-- Reconstructs the active Compose slot tree at `target_ts` for `target_upid` by
-- replaying snapshot resets, host disposals, subtree removals/deactivations, and
-- `reuseKey=207` key replacements.
CREATE PERFETTO FUNCTION android_compose_slot_tree_at(
  -- Target timestamp up to which slot-tree deltas are applied.
  target_ts TIMESTAMP,
  -- Target process ID (`upid`).
  target_upid JOINID(process.id)
)
RETURNS TABLE(
  -- Sequence ID (`slice_id`) of the latest event defining this live node.
  slice_id JOINID(slice.id),
  -- Process ID.
  upid JOINID(process.id),
  -- Composition host identity hash.
  host_id LONG,
  -- Parent host identity hash for subcompositions, if any.
  parent_host_id LONG,
  -- Parent composition context composite key hash, if any.
  parent_context_hash LONG,
  -- 64-bit composite key hash of the active node.
  composite_key_hash LONG,
  -- Parent composite key hash.
  parent_composite_key_hash LONG,
  -- Low 32 bits of `composite_key_hash`.
  composite_key_hash_32 LONG,
  -- Compiler/runtime group key.
  group_key LONG,
  -- Associated `RecomposeScope` identity hash (`0` if none).
  scope_id LONG,
  -- Emitted applier node identity hash, if any.
  node_id LONG,
  -- Resolved display name of the node.
  display_name STRING,
  -- Depth inside the host tree (`0` at host root).
  depth LONG
)
AS
WITH
  ordered_events AS (
    SELECT e.*, m.global_seq AS seq, m.own_del_seq
    FROM android_compose_slot_tree_events AS e
    JOIN _android_compose_slot_tree_meta AS m ON m.slice_id = e.slice_id
    WHERE
      e.upid = $target_upid
      AND e.ts <= $target_ts
  ),
  host_boundaries AS (
    SELECT
      host_id,
      max(iif(host_disposed = 1 OR is_full_snapshot_reset = 1, seq, 0)) AS boundary_seq
    FROM ordered_events
    GROUP BY
      host_id
  ),
  post_reset_events AS (
    SELECT e.*
    FROM ordered_events AS e
    JOIN host_boundaries AS hb ON hb.host_id = e.host_id
    WHERE
      e.seq >= hb.boundary_seq
      AND NOT (e.seq = hb.boundary_seq
      AND e.is_full_snapshot_reset = 1
      AND e.composite_key_hash = 0
      AND e.group_key = 0
      AND e.display_name = '')
      AND e.host_disposed = 0
  ),
  deletions AS (
    SELECT host_id, composite_key_hash AS target_hash, max(seq) AS del_seq
    FROM (
      SELECT host_id, composite_key_hash, seq
      FROM post_reset_events
      WHERE
        removed_subtree = 1
        OR deactivated_subtree = 1
      UNION ALL
      SELECT host_id, replaced_composite_key_hash AS composite_key_hash, seq
      FROM post_reset_events
      WHERE
        replaced_composite_key_hash IS NOT NULL
        AND replaced_composite_key_hash != 0
    )
    GROUP BY
      host_id,
      target_hash
  ),
  upserts AS (
    SELECT
      *,
      row_number() OVER (
        PARTITION BY
          host_id,
          composite_key_hash
        ORDER BY seq DESC
      ) AS rank_desc
    FROM post_reset_events
    WHERE
      removed_subtree = 0
      AND deactivated_subtree = 0
  ),
  latest_upserts AS (SELECT * FROM upserts WHERE rank_desc = 1),
  seen_hashes AS (
    SELECT DISTINCT host_id, composite_key_hash FROM post_reset_events
  ),
  alive_nodes AS (
    SELECT u.*
    FROM latest_upserts AS u
    LEFT JOIN deletions AS d
      ON d.host_id = u.host_id
      AND d.target_hash = u.composite_key_hash
    WHERE
      u.seq > coalesce(d.del_seq, 0)
  ),
  root_nodes AS (
    SELECT a.slice_id AS id, 0 AS depth, a.own_del_seq AS inherited_removed_seq
    FROM alive_nodes AS a
    WHERE
      a.parent_composite_key_hash = 0
      OR NOT EXISTS (
        SELECT 1
        FROM seen_hashes AS sh
        WHERE
          sh.host_id = a.host_id
          AND sh.composite_key_hash = a.parent_composite_key_hash
      )
  ),
  edges AS (
    SELECT parent.slice_id AS source_node_id, child.slice_id AS dest_node_id
    FROM alive_nodes AS child
    JOIN alive_nodes AS parent
      ON parent.host_id = child.host_id
      AND parent.composite_key_hash = child.parent_composite_key_hash
      AND parent.slice_id != child.slice_id
  )
SELECT
  a.slice_id,
  a.upid,
  a.host_id,
  a.parent_host_id,
  a.parent_context_hash,
  a.composite_key_hash,
  a.parent_composite_key_hash,
  a.composite_key_hash_32,
  a.group_key,
  a.scope_id,
  a.node_id,
  a.display_name,
  scan.depth
FROM _graph_scan!(
  edges,
  root_nodes,
  (depth, inherited_removed_seq),
  (
    SELECT
      t.id,
      t.depth + 1 AS depth,
      max(t.inherited_removed_seq, m.own_del_seq) AS inherited_removed_seq
    FROM $table AS t
    JOIN _android_compose_slot_tree_meta AS m
      ON m.slice_id = t.id
    WHERE
      m.global_seq > t.inherited_removed_seq
      AND t.depth < 256
  )
) AS scan
JOIN alive_nodes AS a ON a.slice_id = scan.id
ORDER BY
  a.host_id,
  scan.depth,
  a.seq;
