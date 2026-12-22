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
"""Synthetic trace testing non-identical Choreographer#doFrame vs FrameTimeline."""

import sys

from compose_synth_trace import (
    _build_compose_extension_descriptor,
    _encode_compose_pass,
    _frame_timeline_actual,
    _frame_timeline_end,
    _frame_timeline_expected,
    _named_track,
    _packet,
    _proc_track,
    _tag_bytes,
    _thread_track,
    _track_event,
)


def build_trace() -> bytes:
  PID = 200
  TID_MAIN = 201
  TID_RENDER = 202
  TID_WORKER = 203
  UUID_PROC = 10
  UUID_MAIN = 11
  UUID_RENDER = 12
  UUID_WORKER = 13
  UUID_RECOMP_MAIN = 20
  UUID_RECOMP_WORKER = 21
  UUID_RECOMP_LEGACY = 22

  T_BEGIN = 1
  T_END = 2
  T_INSTANT = 3

  out = bytearray()
  out.extend(
      _packet(
          0,
          _tag_bytes(72, _build_compose_extension_descriptor()),
          clear_state=True))
  out.extend(_packet(0, _proc_track(UUID_PROC, PID, 'com.example.frames')))
  out.extend(
      _packet(0, _thread_track(UUID_MAIN, UUID_PROC, PID, TID_MAIN, 'main')))
  out.extend(
      _packet(
          0,
          _thread_track(UUID_RENDER, UUID_PROC, PID, TID_RENDER,
                        'RenderThread')))
  out.extend(
      _packet(
          0, _thread_track(UUID_WORKER, UUID_PROC, PID, TID_WORKER,
                           'BgWorker')))
  out.extend(
      _packet(
          0,
          _named_track(UUID_RECOMP_MAIN, UUID_MAIN,
                       f'Compose:RecomposeDetails [{TID_MAIN}]')))
  out.extend(
      _packet(
          0,
          _named_track(UUID_RECOMP_WORKER, UUID_WORKER,
                       f'Compose:RecomposeDetails [{TID_WORKER}]')))
  out.extend(
      _packet(
          0,
          _named_track(UUID_RECOMP_LEGACY, UUID_PROC,
                       'Compose:RecomposeDetails')))

  # Frame 501: Self Jank actual_frame_timeline [1ms, 10ms) wraps wider than doFrame 501 [2ms, 5ms).
  out.extend(
      _packet(1_000_000, _frame_timeline_expected(1, 501, 51, PID,
                                                  'MainLayer')))
  out.extend(
      _packet(1_000_000,
              _frame_timeline_actual(2, 501, 51, PID, 'MainLayer', 2, 64)))
  out.extend(
      _packet(
          2_000_000,
          _track_event(UUID_MAIN, T_BEGIN, 'Choreographer#doFrame 501', 'gfx')))
  out.extend(
      _packet(4_500_000,
              _track_event(UUID_RENDER, T_BEGIN, 'DrawFrames 501', 'gfx')))
  out.extend(
      _packet(5_500_000,
              _track_event(UUID_RENDER, T_END, 'DrawFrames 501', 'gfx')))
  out.extend(
      _packet(
          5_000_000,
          _track_event(UUID_MAIN, T_END, 'Choreographer#doFrame 501', 'gfx')))
  out.extend(_packet(9_330_000, _frame_timeline_end(1)))
  out.extend(_packet(10_000_000, _frame_timeline_end(2)))

  # Frame 502: doFrame 502 [6ms, 9ms) with close No Jank timeline [6ms, 9.5ms) and
  # a distant Self Jank timeline reuse > 500ms away that must be ignored.
  out.extend(
      _packet(6_000_000, _frame_timeline_expected(3, 502, 52, PID,
                                                  'MainLayer')))
  out.extend(
      _packet(6_000_000,
              _frame_timeline_actual(4, 502, 52, PID, 'MainLayer', 1, 1)))
  out.extend(
      _packet(
          6_000_000,
          _track_event(UUID_MAIN, T_BEGIN, 'Choreographer#doFrame 502', 'gfx')))
  out.extend(
      _packet(8_500_000,
              _track_event(UUID_RENDER, T_BEGIN, 'DrawFrames 502', 'gfx')))
  out.extend(
      _packet(9_500_000,
              _track_event(UUID_RENDER, T_END, 'DrawFrames 502', 'gfx')))
  out.extend(
      _packet(
          9_000_000,
          _track_event(UUID_MAIN, T_END, 'Choreographer#doFrame 502', 'gfx')))
  out.extend(_packet(9_500_000, _frame_timeline_end(3)))
  out.extend(_packet(9_500_000, _frame_timeline_end(4)))

  # Frame 503 [11ms, 15ms) with unclosed actual_frame_timeline (dur = -1) enclosing
  # shorter DrawFrame-less / timeline-less doFrame 504 [12ms, 13ms).
  out.extend(
      _packet(11_000_000, _frame_timeline_expected(5, 503, 53, PID,
                                                   'MainLayer')))
  out.extend(
      _packet(11_000_000,
              _frame_timeline_actual(6, 503, 53, PID, 'MainLayer', 1, 1)))
  out.extend(
      _packet(
          11_000_000,
          _track_event(UUID_MAIN, T_BEGIN, 'Choreographer#doFrame 503', 'gfx')))
  out.extend(
      _packet(
          12_000_000,
          _track_event(UUID_MAIN, T_BEGIN, 'Choreographer#doFrame 504', 'gfx')))
  out.extend(
      _packet(
          13_000_000,
          _track_event(UUID_MAIN, T_END, 'Choreographer#doFrame 504', 'gfx')))
  out.extend(
      _packet(
          15_000_000,
          _track_event(UUID_MAIN, T_END, 'Choreographer#doFrame 503', 'gfx')))

  # Pass 1: runs inside afs 501 [1ms, 10ms) but finishes before doFrame 501 starts -> out of frame.
  out.extend(
      _packet(
          1_100_000,
          _track_event(
              UUID_MAIN,
              T_BEGIN,
              'Compose:recompose',
              'compose',
              ext_tag=3100,
              ext_payload=_encode_compose_pass(1, 1, 1, 0, 400_000))))
  out.extend(
      _packet(1_500_000,
              _track_event(UUID_MAIN, T_END, 'Compose:recompose', 'compose')))

  # Pass 4: legacy process-scoped pass (utid NULL) inside doFrame 501 -> frame 501 (Self Jank).
  # Paused 0.05ms out of 9ms vs 8.33ms expected -> real jank (is_profiler_induced_jank = 0).
  out.extend(
      _packet(
          2_200_000,
          _track_event(
              UUID_RECOMP_LEGACY,
              T_BEGIN,
              'Compose:recompose',
              'compose',
              ext_tag=3100,
              ext_payload=_encode_compose_pass(4, 1, 1, 50_000, 250_000))))
  out.extend(
      _packet(
          2_450_000,
          _track_event(UUID_RECOMP_LEGACY, T_END, 'Compose:recompose',
                       'compose')))

  # Pass 3: background-thread pass overlapping doFrame 501 -> out of frame (utid mismatch).
  out.extend(
      _packet(
          2_500_000,
          _track_event(
              UUID_WORKER,
              T_BEGIN,
              'Compose:recompose',
              'compose',
              ext_tag=3100,
              ext_payload=_encode_compose_pass(3, 1, 1, 0, 1_000_000))))
  out.extend(
      _packet(3_500_000,
              _track_event(UUID_WORKER, T_END, 'Compose:recompose', 'compose')))

  # Pass 5: zero-dur instant right at half-open end of doFrame 501 (ts = 5ms) -> out of frame.
  out.extend(
      _packet(
          5_000_000,
          _track_event(
              UUID_MAIN,
              T_INSTANT,
              'Compose:applyChanges',
              'compose',
              ext_tag=3100,
              ext_payload=_encode_compose_pass(5, 3, 1, 0, 0))))

  # Pass 2: UI-thread pass inside doFrame 502 while Self Jank afs 501 still open -> frame 502 (No Jank).
  out.extend(
      _packet(
          6_200_000,
          _track_event(
              UUID_MAIN,
              T_BEGIN,
              'Compose:measure',
              'compose',
              ext_tag=3100,
              ext_payload=_encode_compose_pass(2, 8, 1, 0, 1_800_000))))
  out.extend(
      _packet(8_000_000,
              _track_event(UUID_MAIN, T_END, 'Compose:measure', 'compose')))

  # Pass 7: inside doFrame 503 outside nested 504 (unclosed afs 503 dur=-1) -> frame 503, dur=4ms.
  out.extend(
      _packet(
          11_200_000,
          _track_event(
              UUID_MAIN,
              T_BEGIN,
              'Compose:recompose',
              'compose',
              ext_tag=3100,
              ext_payload=_encode_compose_pass(7, 1, 1, 0, 600_000))))
  out.extend(
      _packet(11_800_000,
              _track_event(UUID_MAIN, T_END, 'Compose:recompose', 'compose')))

  # Pass 6: zero-dur instant inside both doFrame 503 (4ms) and DrawFrame-less 504 (1ms) -> frame 504.
  out.extend(
      _packet(
          12_500_000,
          _track_event(
              UUID_MAIN,
              T_INSTANT,
              'Compose:applyChanges',
              'compose',
              ext_tag=3100,
              ext_payload=_encode_compose_pass(6, 3, 1, 0, 0))))

  # Far token 502 reuse > 500ms away (706ms) marked Self Jank; must not override close No Jank 502.
  out.extend(
      _packet(706_000_000,
              _frame_timeline_actual(7, 502, 54, PID, 'MainLayer', 2, 64)))
  out.extend(_packet(710_000_000, _frame_timeline_end(7)))

  # Second Choreographer#doFrame reusing frame_id 501 (> 500ms later, at 800ms) with Self Jank,
  # testing (upid, do_frame_id) grouping in JANKY_FRAMES.
  out.extend(
      _packet(800_000_000, _frame_timeline_expected(8, 501, 55, PID,
                                                    'MainLayer')))
  out.extend(
      _packet(800_000_000,
              _frame_timeline_actual(9, 501, 55, PID, 'MainLayer', 2, 64)))
  out.extend(
      _packet(
          800_000_000,
          _track_event(UUID_MAIN, T_BEGIN, 'Choreographer#doFrame 501', 'gfx')))
  out.extend(
      _packet(
          801_000_000,
          _track_event(
              UUID_MAIN,
              T_BEGIN,
              'Compose:recompose',
              'compose',
              ext_tag=3100,
              ext_payload=_encode_compose_pass(8, 1, 1, 0, 500_000))))
  out.extend(
      _packet(801_500_000,
              _track_event(UUID_MAIN, T_END, 'Compose:recompose', 'compose')))
  out.extend(
      _packet(
          805_000_000,
          _track_event(UUID_MAIN, T_END, 'Choreographer#doFrame 501', 'gfx')))
  out.extend(_packet(806_000_000, _frame_timeline_end(8)))
  out.extend(_packet(806_000_000, _frame_timeline_end(9)))

  # Frame 505 at 810ms with fresh surface_frame_token 505: dur = 6ms, expected = 5.5ms,
  # paused = 0.6ms -> adjusted = 5.4ms <= 5.5ms -> profiler-induced jank (is_profiler_induced_jank = 1).
  out.extend(
      _packet(810_000_000,
              _frame_timeline_expected(10, 505, 56, PID, 'MainLayer')))
  out.extend(
      _packet(810_000_000,
              _frame_timeline_actual(11, 505, 56, PID, 'MainLayer', 2, 64)))
  out.extend(
      _packet(
          810_000_000,
          _track_event(UUID_MAIN, T_BEGIN, 'Choreographer#doFrame 505', 'gfx')))
  out.extend(
      _packet(
          811_000_000,
          _track_event(
              UUID_MAIN,
              T_BEGIN,
              'Compose:recompose',
              'compose',
              ext_tag=3100,
              ext_payload=_encode_compose_pass(9, 1, 1, 600_000, 1_300_000))))
  out.extend(
      _packet(812_300_000,
              _track_event(UUID_MAIN, T_END, 'Compose:recompose', 'compose')))
  out.extend(
      _packet(
          815_000_000,
          _track_event(UUID_MAIN, T_END, 'Choreographer#doFrame 505', 'gfx')))
  out.extend(_packet(815_500_000, _frame_timeline_end(10)))
  out.extend(_packet(816_000_000, _frame_timeline_end(11)))

  return bytes(out)


if __name__ == '__main__':
  sys.stdout.buffer.write(build_trace())
  sys.stdout.buffer.flush()
