#!/usr/bin/env python3
# Copyright (C) 2026 The Android Open Source Project
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#      http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

from python.generators.diff_tests.testing import Csv, Path
from python.generators.diff_tests.testing import DiffTestBlueprint
from python.generators.diff_tests.testing import MetricV2SpecTextproto
from python.generators.diff_tests.testing import TestSuite


class ComposeStdlib(TestSuite):

  def test_android_compose_passes_and_clock(self):
    return DiffTestBlueprint(
        trace=Path('compose_synth_trace.py'),
        query="""
        INCLUDE PERFETTO MODULE android.compose.passes;
        INCLUDE PERFETTO MODULE android.compose.clock;

        SELECT
          p.pass_id,
          p.pass_kind,
          p.active_dur_ns,
          p.self_active_dur_ns,
          p.self_paused_duration_ns,
          p.is_nested,
          p.parent_pass_slice_id IS NOT NULL AS has_parent_pass,
          p.tid,
          p.thread_name,
          p.frame_id,
          p.jank_tag,
          p.is_jank,
          (SELECT count() FROM android_compose_clock_state c WHERE c.utid = p.utid) AS clock_spans
        FROM android_compose_passes AS p
        ORDER BY p.pass_id;
        """,
        out=Csv("""
        "pass_id","pass_kind","active_dur_ns","self_active_dur_ns","self_paused_duration_ns","is_nested","has_parent_pass","tid","thread_name","frame_id","jank_tag","is_jank","clock_spans"
        10,"COMPOSE_PASS_RECOMPOSE",3500000,3500000,500000,0,0,101,"main",500,"Self Jank",1,2
        11,"COMPOSE_PASS_APPLY",900000,900000,100000,0,0,101,"main",500,"Self Jank",1,2
        12,"COMPOSE_PASS_MEASURE",3700000,3350000,250000,0,0,101,"main",500,"Self Jank",1,2
        13,"COMPOSE_PASS_RECOMPOSE",350000,350000,50000,1,1,101,"main",500,"Self Jank",1,2
        """))

  def test_android_compose_recompose_dirty_and_ui_self_time(self):
    return DiffTestBlueprint(
        trace=Path('compose_synth_trace.py'),
        query="""
        INCLUDE PERFETTO MODULE android.compose.recompose;
        INCLUDE PERFETTO MODULE android.compose.ui;

        SELECT
          'RECOMP' AS tag,
          name,
          '' AS composable_name,
          '' AS composition_path,
          status,
          active_dur_ns,
          self_active_dur_ns,
          dirty_summary AS detail
        FROM android_compose_recompose_spans
        UNION ALL
        SELECT
          'UI' AS tag,
          name,
          composable_name,
          composition_path,
          status,
          active_dur_ns,
          self_active_dur_ns,
          coalesce(causes_csv, '') AS detail
        FROM android_compose_ui_spans
        ORDER BY tag, active_dur_ns DESC, self_active_dur_ns DESC, name ASC, detail ASC;
        """,
        out=Csv("""
        "tag","name","composable_name","composition_path","status","active_dur_ns","self_active_dur_ns","detail"
        "RECOMP","OuterCard (Card.kt:10)","","","GROUP_STATUS_INVALIDATED",2800000,1900000,"forced, p0:Different, p1:Same, p10:Different"
        "RECOMP","InnerLabel (Text.kt:20)","","","GROUP_STATUS_RECOMPOSED",900000,900000,"p0:Different, p1:Same, p2:Unstable"
        "RECOMP","AddedBadge (Badge.kt:30)","","","GROUP_STATUS_ADDED",300000,300000,"[NULL]"
        "RECOMP","InnerLabel (Text.kt:20)","","","GROUP_STATUS_RECOMPOSED",200000,200000,"p0:Same"
        "RECOMP","Header (Header.kt:5)","","","GROUP_STATUS_SKIPPED",0,0,"[NULL]"
        "UI","LayoutNode","RootScreen","RootScreen (Screen.kt:15)","UI_NODE_STATUS_EXECUTED",2900000,550000,"UI_CAUSE_STATE_DIRECT"
        "UI","LayoutNode","ItemRow","RootScreen > ItemRow (Row.kt:25)","UI_NODE_STATUS_EXECUTED",2000000,2000000,""
        "UI","LayoutNode","ItemRow","RootScreen > ItemRow (Row.kt:25)","UI_NODE_STATUS_CACHED",200000,200000,"UI_CAUSE_STATE_DIRECT"
        """))

  def test_android_compose_apply_invalidations_and_callstack(self):
    return DiffTestBlueprint(
        trace=Path('compose_synth_trace.py'),
        query="""
        INCLUDE PERFETTO MODULE android.compose.apply;
        INCLUDE PERFETTO MODULE android.compose.state;

        SELECT
          inv.kind,
          inv.write_thread_name,
          inv.state_display_name,
          inv.write_top_frame,
          inv.target_kind,
          inv.target_pass_id,
          inv.target_active_dur_ns,
          (
            SELECT group_concat(depth || ':' || name || '@' || line_number, '|')
            FROM android_compose_callstack_for_slice(inv.event_slice_id)
          ) AS callstack,
          (
            SELECT group_concat(
              name
              || ':' || active_dur_ns
              || '/' || self_active_dur_ns
              || ':' || (launched_effect_slice_id IS NOT NULL)
              || ':' || coalesce(composable_name, '')
              || ':' || coalesce(composition_path, ''),
              '|'
            )
            FROM (
              SELECT
                name,
                active_dur_ns,
                self_active_dur_ns,
                launched_effect_slice_id,
                composable_name,
                composition_path
              FROM android_compose_apply_ops
              ORDER BY ts, slice_id
            )
          ) AS apply_ops_summary
        FROM android_compose_invalidations AS inv
        ORDER BY inv.ts, inv.target_pass_id, inv.target_kind, inv.target_slice_id;
        """,
        out=Csv("""
        "kind","write_thread_name","state_display_name","write_top_frame","target_kind","target_pass_id","target_active_dur_ns","callstack","apply_ops_summary"
        "STATE_WRITE","BgWorker","counterState","updateCounter (Store.kt:45)","PASS",10,3500000,"3:androidx.compose.ui.profiler.StateTracer.onWrite@50|2:androidx.compose.runtime.snapshots.SnapshotKt.advanceGlobalSnapshot@200|1:updateCounter@45|0:onClick@12","LaunchedEffectImpl:350000/200000:1::|SideEffectOp:150000/150000:0:Header:Header (Header.kt:5)"
        "STATE_WRITE","BgWorker","counterState","updateCounter (Store.kt:45)","RECOMPOSE_SPAN",10,2800000,"3:androidx.compose.ui.profiler.StateTracer.onWrite@50|2:androidx.compose.runtime.snapshots.SnapshotKt.advanceGlobalSnapshot@200|1:updateCounter@45|0:onClick@12","LaunchedEffectImpl:350000/200000:1::|SideEffectOp:150000/150000:0:Header:Header (Header.kt:5)"
        "STATE_WRITE","BgWorker","counterState","updateCounter (Store.kt:45)","PASS",12,3700000,"3:androidx.compose.ui.profiler.StateTracer.onWrite@50|2:androidx.compose.runtime.snapshots.SnapshotKt.advanceGlobalSnapshot@200|1:updateCounter@45|0:onClick@12","LaunchedEffectImpl:350000/200000:1::|SideEffectOp:150000/150000:0:Header:Header (Header.kt:5)"
        "STATE_WRITE","BgWorker","counterState","updateCounter (Store.kt:45)","PASS",10,3500000,"3:androidx.compose.ui.profiler.StateTracer.onWrite@50|2:androidx.compose.runtime.snapshots.SnapshotKt.advanceGlobalSnapshot@200|1:updateCounter@45|0:onClick@12","LaunchedEffectImpl:350000/200000:1::|SideEffectOp:150000/150000:0:Header:Header (Header.kt:5)"
        "DIRECT_SCOPE_INVALIDATION","main","RecomposeScope.invalidate()","triggerRefresh (Screen.kt:88)","PASS",10,3500000,"0:triggerRefresh@88","LaunchedEffectImpl:350000/200000:1::|SideEffectOp:150000/150000:0:Header:Header (Header.kt:5)"
        """))

  def test_android_compose_slot_tree_at_lifecycle(self):
    return DiffTestBlueprint(
        trace=Path('compose_synth_trace.py'),
        query="""
        INCLUDE PERFETTO MODULE android.compose.slot_tree;

        WITH upid_row AS (
          SELECT DISTINCT upid FROM android_compose_slot_tree_events
        )
        SELECT
          265 AS target_ts,
          host_id,
          composite_key_hash,
          display_name,
          depth
        FROM android_compose_slot_tree_at(265, (SELECT upid FROM upid_row))
        UNION ALL
        SELECT
          285 AS target_ts,
          host_id,
          composite_key_hash,
          display_name,
          depth
        FROM android_compose_slot_tree_at(285, (SELECT upid FROM upid_row))
        ORDER BY target_ts, host_id, depth, composite_key_hash;
        """,
        out=Csv("""
        "target_ts","host_id","composite_key_hash","display_name","depth"
        265,1,100,"root",0
        265,1,201,"NewKeyRow",1
        265,1,300,"SubtreeRoot",1
        265,1,1003,"Header (Header.kt:5)",1
        265,1,301,"SubtreeLeaf",2
        265,1,302,"SubtreeGrandchild",3
        265,2,400,"SubHostRoot",0
        285,1,100,"root",0
        285,1,201,"NewKeyRow",1
        285,1,1003,"Header (Header.kt:5)",1
        285,2,401,"SubHostReborn",0
        """))

  def test_android_compose_triage_summary(self):
    return DiffTestBlueprint(
        trace=Path('compose_synth_trace.py'),
        query="""
        INCLUDE PERFETTO MODULE android.compose.triage;

        SELECT
          section,
          rank,
          item_name,
          detail,
          count,
          round(active_dur_ms, 2) AS active_ms,
          round(wall_dur_ms, 2) AS wall_ms,
          round(overhead_ms, 2) AS overhead_ms,
          frame_id,
          jank_tag
        FROM android_compose_triage_summary
        ORDER BY section, rank;
        """,
        out=Csv("""
        "section","rank","item_name","detail","count","active_ms","wall_ms","overhead_ms","frame_id","jank_tag"
        "APPLY_OPS",1,"APPLY_OP_ON_REMEMBERED: LaunchedEffectImpl","LaunchedEffectImpl",1,0.200000,"[NULL]","[NULL]","[NULL]","[NULL]"
        "APPLY_OPS",2,"APPLY_OP_SIDE_EFFECT: Header (Header.kt:5)","Header",1,0.150000,"[NULL]","[NULL]","[NULL]","[NULL]"
        "EFFICIENCY",1,"recompose_skip_pct","skip=0.0% (recomposed=3, skipped=0, added=0, invalidated=1)",4,"[NULL]","[NULL]","[NULL]","[NULL]","[NULL]"
        "EFFICIENCY",2,"ui_cache_hit_pct","cache=0.0% (executed=2, cached=0)",2,"[NULL]","[NULL]","[NULL]","[NULL]","[NULL]"
        "EFFICIENCY",3,"profiler_induced_jank","0 of 1 janky frames",0,"[NULL]","[NULL]",0.000000,"[NULL]","[NULL]"
        "EFFICIENCY",4,"apply_effects","cancelled_passes=0",2,0.400000,"[NULL]","[NULL]","[NULL]","[NULL]"
        "HOT_RECOMPOSITIONS",1,"OuterCard (Card.kt:10)","GROUP_STATUS_INVALIDATED | forced, p0:Different, p1:Same, p10:Different",1,1.900000,"[NULL]","[NULL]","[NULL]","[NULL]"
        "HOT_RECOMPOSITIONS",2,"InnerLabel (Text.kt:20)","GROUP_STATUS_RECOMPOSED | mixed (2 patterns)",2,1.100000,"[NULL]","[NULL]","[NULL]","[NULL]"
        "HOT_RECOMPOSITIONS",3,"AddedBadge (Badge.kt:30)","GROUP_STATUS_ADDED",1,0.300000,"[NULL]","[NULL]","[NULL]","[NULL]"
        "INVALIDATIONS",1,"counterState","STATE_WRITE -> PASS (2 passes) @ updateCounter (Store.kt:45)",2,7.200000,"[NULL]","[NULL]","[NULL]","[NULL]"
        "INVALIDATIONS",2,"RecomposeScope.invalidate()","DIRECT_SCOPE_INVALIDATION -> PASS (1 pass) @ triggerRefresh (Screen.kt:88)",1,3.500000,"[NULL]","[NULL]","[NULL]","[NULL]"
        "JANKY_FRAMES",1,"frame 500","App Deadline Missed | passes: COMPOSE_PASS_RECOMPOSE,COMPOSE_PASS_APPLY,COMPOSE_PASS_MEASURE",4,8.100000,11.000000,0.900000,500,"Self Jank"
        "PASS_TOTALS",1,"COMPOSE_PASS_RECOMPOSE","main | in-frame",2,3.850000,4.400000,0.550000,"[NULL]","[NULL]"
        "PASS_TOTALS",2,"COMPOSE_PASS_MEASURE","main | in-frame",1,3.350000,3.600000,0.250000,"[NULL]","[NULL]"
        "PASS_TOTALS",3,"COMPOSE_PASS_APPLY","main | in-frame",1,0.900000,1.000000,0.100000,"[NULL]","[NULL]"
        "SLOW_UI_NODES",1,"COMPOSE_PASS_MEASURE UI_ROLE_LAYOUT_NODE: RootScreen > ItemRow (Row.kt:25)","LayoutNode | UI_NODE_STATUS_EXECUTED",1,2.000000,"[NULL]","[NULL]","[NULL]","[NULL]"
        "SLOW_UI_NODES",2,"COMPOSE_PASS_MEASURE UI_ROLE_LAYOUT_NODE: RootScreen (Screen.kt:15)","LayoutNode | UI_NODE_STATUS_EXECUTED | UI_CAUSE_STATE_DIRECT",1,0.550000,"[NULL]","[NULL]","[NULL]","[NULL]"
        "SLOW_UI_NODES",3,"COMPOSE_PASS_MEASURE UI_ROLE_LAYOUT_NODE: RootScreen > ItemRow (Row.kt:25)","LayoutNode | UI_NODE_STATUS_CACHED | UI_CAUSE_STATE_DIRECT",1,0.200000,"[NULL]","[NULL]","[NULL]","[NULL]"
        """))

  def test_android_compose_passes_do_frame_attribution(self):
    return DiffTestBlueprint(
        trace=Path('compose_frame_synth_trace.py'),
        query="""
        INCLUDE PERFETTO MODULE android.compose.passes;

        SELECT
          pass_id,
          frame_id,
          frame_ts,
          frame_dur,
          expected_frame_dur_ns,
          jank_tag,
          is_jank,
          do_frame_id IS NOT NULL AS has_do_frame,
          actual_frame_timeline_id IS NOT NULL AS has_afs
        FROM android_compose_passes
        ORDER BY pass_id;
        """,
        out=Csv("""
        "pass_id","frame_id","frame_ts","frame_dur","expected_frame_dur_ns","jank_tag","is_jank","has_do_frame","has_afs"
        1,"[NULL]","[NULL]","[NULL]","[NULL]","[NULL]","[NULL]",0,0
        2,502,6000000,3500000,3500000,"No Jank",0,1,1
        3,"[NULL]","[NULL]","[NULL]","[NULL]","[NULL]","[NULL]",0,0
        4,501,1000000,9000000,8330000,"Self Jank",1,1,1
        5,"[NULL]","[NULL]","[NULL]","[NULL]","[NULL]","[NULL]",0,0
        6,504,12000000,1000000,"[NULL]","[NULL]","[NULL]",1,0
        7,503,11000000,4000000,"[NULL]","[NULL]","[NULL]",1,0
        8,501,800000000,6000000,"[NULL]","Self Jank",1,1,1
        9,505,810000000,6000000,5500000,"Self Jank",1,1,1
        """))

  def test_android_compose_janky_frames_triage(self):
    return DiffTestBlueprint(
        trace=Path('compose_frame_synth_trace.py'),
        query="""
        INCLUDE PERFETTO MODULE android.compose.triage;

        SELECT
          t.section,
          t.rank,
          t.item_name,
          t.detail,
          t.count,
          round(t.active_dur_ms, 2) AS active_ms,
          round(t.wall_dur_ms, 2) AS wall_ms,
          round(t.overhead_ms, 2) AS overhead_ms,
          t.frame_id,
          t.jank_tag,
          f.expected_frame_dur_ns,
          f.adjusted_frame_dur_ns,
          f.is_profiler_induced_jank
        FROM android_compose_triage_summary AS t
        LEFT JOIN android_compose_frames AS f
          ON t.section = 'JANKY_FRAMES'
          AND f.upid = t.upid
          AND f.frame_id = t.frame_id
          AND f.frame_dur_ns = CAST(round(t.wall_dur_ms * 1e6) AS INT)
          AND f.compose_paused_dur_ns = CAST(round(t.overhead_ms * 1e6) AS INT)
        WHERE t.section IN ('EFFICIENCY', 'JANKY_FRAMES', 'PASS_TOTALS')
        ORDER BY t.section, t.rank;
        """,
        out=Csv("""
        "section","rank","item_name","detail","count","active_ms","wall_ms","overhead_ms","frame_id","jank_tag","expected_frame_dur_ns","adjusted_frame_dur_ns","is_profiler_induced_jank"
        "EFFICIENCY",1,"out_of_frame_passes","26.9% of total pass active time",3,1.400000,1.400000,0.000000,"[NULL]","[NULL]","[NULL]","[NULL]","[NULL]"
        "EFFICIENCY",2,"profiler_induced_jank","1 of 3 janky frames",1,"[NULL]","[NULL]",0.600000,"[NULL]","[NULL]","[NULL]","[NULL]","[NULL]"
        "JANKY_FRAMES",1,"frame 505","App Deadline Missed | passes: COMPOSE_PASS_RECOMPOSE [profiler-induced]",1,0.700000,6.000000,0.600000,505,"Self Jank",5500000,5400000,1
        "JANKY_FRAMES",2,"frame 501","App Deadline Missed | passes: COMPOSE_PASS_RECOMPOSE",1,0.500000,6.000000,0.000000,501,"Self Jank","[NULL]",6000000,0
        "JANKY_FRAMES",3,"frame 501","App Deadline Missed | passes: COMPOSE_PASS_RECOMPOSE",1,0.200000,9.000000,0.050000,501,"Self Jank",8330000,8950000,0
        "PASS_TOTALS",1,"COMPOSE_PASS_RECOMPOSE","main | in-frame",3,1.800000,2.400000,0.600000,"[NULL]","[NULL]","[NULL]","[NULL]","[NULL]"
        "PASS_TOTALS",2,"COMPOSE_PASS_MEASURE","main | in-frame",1,1.800000,1.800000,0.000000,"[NULL]","[NULL]","[NULL]","[NULL]","[NULL]"
        "PASS_TOTALS",3,"COMPOSE_PASS_RECOMPOSE","BgWorker | out-of-frame",1,1.000000,1.000000,0.000000,"[NULL]","[NULL]","[NULL]","[NULL]","[NULL]"
        "PASS_TOTALS",4,"COMPOSE_PASS_RECOMPOSE","main | out-of-frame",1,0.400000,0.400000,0.000000,"[NULL]","[NULL]","[NULL]","[NULL]","[NULL]"
        "PASS_TOTALS",5,"COMPOSE_PASS_RECOMPOSE","unknown | in-frame",1,0.200000,0.250000,0.050000,"[NULL]","[NULL]","[NULL]","[NULL]","[NULL]"
        "PASS_TOTALS",6,"COMPOSE_PASS_APPLY","main | in-frame",1,0.000000,0.000000,0.000000,"[NULL]","[NULL]","[NULL]","[NULL]","[NULL]"
        "PASS_TOTALS",7,"COMPOSE_PASS_APPLY","main | out-of-frame",1,0.000000,0.000000,0.000000,"[NULL]","[NULL]","[NULL]","[NULL]","[NULL]"
        """))

  def test_android_compose_ui_phase_metric_v2(self):
    return DiffTestBlueprint(
        trace=Path('compose_synth_trace.py'),
        query=MetricV2SpecTextproto("""
          id: "android_compose_ui_phase_self_active_dur_ns"
          dimensions_specs {
            name: "process_name"
            type: STRING
          }
          dimensions_specs {
            name: "pass_kind"
            type: STRING
          }
          dimensions_specs {
            name: "role"
            type: STRING
          }
          dimensions_specs {
            name: "status"
            type: STRING
          }
          value: "self_active_dur_ns"
          unit: TIME_NANOS
          polarity: LOWER_IS_BETTER
          query {
            referenced_modules: "android.compose.ui"
            sql {
              sql: "SELECT coalesce(pr.name, 'unknown') AS process_name, u.pass_kind AS pass_kind, u.role AS role, u.status AS status, SUM(u.self_active_dur_ns) AS self_active_dur_ns FROM android_compose_ui_spans AS u LEFT JOIN process AS pr USING (upid) GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4"
              column_names: "process_name"
              column_names: "pass_kind"
              column_names: "role"
              column_names: "status"
              column_names: "self_active_dur_ns"
            }
          }
        """),
        out=Csv("""
          bundle_id: "android_compose_ui_phase_self_active_dur_ns"
          specs {
            id: "android_compose_ui_phase_self_active_dur_ns"
            dimensions_specs {
              name: "process_name"
              type: STRING
            }
            dimensions_specs {
              name: "pass_kind"
              type: STRING
            }
            dimensions_specs {
              name: "role"
              type: STRING
            }
            dimensions_specs {
              name: "status"
              type: STRING
            }
            value: "self_active_dur_ns"
            unit: TIME_NANOS
            polarity: LOWER_IS_BETTER
            query {
              referenced_modules: "android.compose.ui"
              sql {
                sql: "SELECT coalesce(pr.name, 'unknown') AS process_name, u.pass_kind AS pass_kind, u.role AS role, u.status AS status, SUM(u.self_active_dur_ns) AS self_active_dur_ns FROM android_compose_ui_spans AS u LEFT JOIN process AS pr USING (upid) GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4"
                column_names: "process_name"
                column_names: "pass_kind"
                column_names: "role"
                column_names: "status"
                column_names: "self_active_dur_ns"
              }
            }
          }
          row {
            values {
              double_value: 200000.0
            }
            dimension {
              string_value: "com.example.composeapp"
            }
            dimension {
              string_value: "COMPOSE_PASS_MEASURE"
            }
            dimension {
              string_value: "UI_ROLE_LAYOUT_NODE"
            }
            dimension {
              string_value: "UI_NODE_STATUS_CACHED"
            }
          }
          row {
            values {
              double_value: 2550000.0
            }
            dimension {
              string_value: "com.example.composeapp"
            }
            dimension {
              string_value: "COMPOSE_PASS_MEASURE"
            }
            dimension {
              string_value: "UI_ROLE_LAYOUT_NODE"
            }
            dimension {
              string_value: "UI_NODE_STATUS_EXECUTED"
            }
          }
        """))
