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
"""Generates a synthetic Perfetto binary trace exercising Compose UI Profiler stdlib."""

import struct
import sys


def _varint(value: int) -> bytes:
  v = value & 0xFFFFFFFFFFFFFFFF
  out = bytearray()
  while True:
    b = v & 0x7F
    v >>= 7
    if v:
      out.append(b | 0x80)
    else:
      out.append(b)
      return bytes(out)


def _tag_varint(field_num: int, value: int) -> bytes:
  return _varint((field_num << 3) | 0) + _varint(value)


def _tag_fixed64(field_num: int, value: int) -> bytes:
  return _varint((field_num << 3) | 1) + struct.pack('<Q',
                                                     value & 0xFFFFFFFFFFFFFFFF)


def _tag_bytes(field_num: int, payload: bytes) -> bytes:
  return _varint((field_num << 3) | 2) + _varint(len(payload)) + payload


def _tag_str(field_num: int, text: str) -> bytes:
  return _tag_bytes(field_num, text.encode('utf-8'))


def _enum_val(name: str, number: int) -> bytes:
  return _tag_str(1, name) + _tag_varint(2, number)


def _enum_desc(name: str, values) -> bytes:
  out = bytearray(_tag_str(1, name))
  for v_name, v_num in values:
    out.extend(_tag_bytes(2, _enum_val(v_name, v_num)))
  return bytes(out)


def _field_desc(name: str,
                number: int,
                field_type: int,
                repeated: bool = False,
                type_name: str = None,
                extendee: str = None) -> bytes:
  out = bytearray()
  out.extend(_tag_str(1, name))
  if extendee is not None:
    out.extend(_tag_str(2, extendee))
  out.extend(_tag_varint(3, number))
  out.extend(_tag_varint(4, 3 if repeated else 1))
  out.extend(_tag_varint(5, field_type))
  if type_name is not None:
    out.extend(_tag_str(6, type_name))
  return bytes(out)


def _msg_desc(name: str, fields, extensions=()) -> bytes:
  out = bytearray(_tag_str(1, name))
  for f in fields:
    out.extend(_tag_bytes(2, _field_desc(*f)))
  for e in extensions:
    out.extend(_tag_bytes(6, _field_desc(*e)))
  return bytes(out)


# FieldDescriptorProto.Type constants
T_INT64 = 3
T_UINT64 = 4
T_INT32 = 5
T_BOOL = 8
T_STRING = 9
T_MESSAGE = 11
T_UINT32 = 13
T_ENUM = 14


def _build_compose_extension_descriptor() -> bytes:
  pass_kind_enum = _enum_desc('ComposePassKind', [
      ('COMPOSE_PASS_UNSPECIFIED', 0),
      ('COMPOSE_PASS_RECOMPOSE', 1),
      ('COMPOSE_PASS_APPLY', 3),
      ('COMPOSE_PASS_MEASURE', 8),
  ])
  group_status_enum = _enum_desc('ComposeGroupStatus', [
      ('GROUP_STATUS_UNSPECIFIED', 0),
      ('GROUP_STATUS_RECOMPOSED', 1),
      ('GROUP_STATUS_INVALIDATED', 3),
      ('GROUP_STATUS_SKIPPED', 4),
      ('GROUP_STATUS_ADDED', 7),
  ])
  apply_op_kind_enum = _enum_desc('ComposeApplyOpKind', [
      ('APPLY_OP_UNSPECIFIED', 0),
      ('APPLY_OP_ON_REMEMBERED', 14),
      ('APPLY_OP_SIDE_EFFECT', 17),
  ])
  ui_status_enum = _enum_desc('ComposeUiNodeStatus', [
      ('UI_NODE_STATUS_UNSPECIFIED', 0),
      ('UI_NODE_STATUS_EXECUTED', 1),
      ('UI_NODE_STATUS_CACHED', 3),
  ])
  ui_role_enum = _enum_desc('ComposeUiSpanRole', [
      ('UI_ROLE_UNSPECIFIED', 0),
      ('UI_ROLE_LAYOUT_NODE', 1),
      ('UI_ROLE_MODIFIER_NODE', 2),
  ])
  ui_cause_enum = _enum_desc('ComposeUiInvalidationCause', [
      ('UI_CAUSE_UNSPECIFIED', 0),
      ('UI_CAUSE_STATE_DIRECT', 1),
  ])
  state_kind_enum = _enum_desc('ComposeStateEventKind', [
      ('STATE_EVENT_UNSPECIFIED', 0),
      ('STATE_READ_COMPOSITION', 1),
      ('STATE_WRITE', 9),
      ('DIRECT_SCOPE_INVALIDATION', 10),
  ])

  compose_pass_msg = _msg_desc('ComposePass', [
      ('pass_id', 1, T_UINT64),
      ('pass_kind', 2, T_ENUM, False,
       '.androidx.compose.profiler.ComposePassKind'),
      ('host_id', 3, T_INT32),
      ('parent_host_id', 4, T_INT32),
      ('parent_context_hash', 5, T_INT64),
      ('recompose_pass_id', 6, T_UINT64),
      ('cancelled', 7, T_BOOL),
      ('paused_duration_ns', 8, T_UINT64),
      ('recomposed_count', 9, T_UINT32),
      ('skipped_count', 10, T_UINT32),
      ('added_count', 11, T_UINT32),
      ('invalidated_count', 12, T_UINT32),
      ('apply_ops_count', 13, T_UINT32),
      ('effects_dur_ns', 14, T_UINT64),
      ('executed_node_count', 15, T_UINT32),
      ('cached_node_count', 16, T_UINT32),
      ('real_duration_ns', 17, T_UINT64),
      ('real_start_ns', 18, T_INT64),
      ('active_start_ns', 19, T_INT64),
  ])
  tree_node_msg = _msg_desc('ComposeTreeNode', [
      ('host_id', 1, T_INT32),
      ('parent_host_id', 2, T_INT32),
      ('parent_context_hash', 3, T_INT64),
      ('composite_key_hash', 4, T_INT64),
      ('parent_composite_key_hash', 5, T_INT64),
      ('composite_key_hash_32', 6, T_INT32),
      ('group_key', 7, T_INT32),
      ('scope_id', 8, T_INT32),
      ('node_id', 9, T_INT32),
      ('is_full_snapshot_reset', 10, T_BOOL),
      ('removed_subtree', 11, T_BOOL),
      ('deactivated_subtree', 12, T_BOOL),
      ('host_disposed', 13, T_BOOL),
      ('replaced_composite_key_hash', 14, T_INT64),
  ])
  group_span_msg = _msg_desc('ComposeGroupSpan', [
      ('pass_id', 1, T_UINT64),
      ('host_id', 2, T_INT32),
      ('composite_key_hash', 3, T_INT64),
      ('parent_composite_key_hash', 4, T_INT64),
      ('group_key', 5, T_INT32),
      ('is_groupless', 6, T_BOOL),
      ('status', 7, T_ENUM, False,
       '.androidx.compose.profiler.ComposeGroupStatus'),
      ('paused_duration_ns', 8, T_UINT64),
      ('dirty1', 9, T_INT32),
      ('dirty2', 10, T_INT32),
      ('invalidating_state_ids', 11, T_INT32, True),
      ('real_duration_ns', 12, T_UINT64),
      ('real_start_ns', 13, T_INT64),
      ('active_start_ns', 14, T_INT64),
  ])
  apply_op_msg = _msg_desc('ComposeApplyOp', [
      ('pass_id', 1, T_UINT64),
      ('recompose_pass_id', 2, T_UINT64),
      ('host_id', 3, T_INT32),
      ('kind', 4, T_ENUM, False,
       '.androidx.compose.profiler.ComposeApplyOpKind'),
      ('composite_key_hash', 5, T_INT64),
      ('node_id', 6, T_INT32),
      ('real_duration_ns', 7, T_UINT64),
      ('paused_duration_ns', 8, T_UINT64),
      ('real_start_ns', 9, T_INT64),
      ('active_start_ns', 10, T_INT64),
  ])
  ui_node_msg = _msg_desc('ComposeUiNodeSpan', [
      ('pass_id', 1, T_UINT64),
      ('owner_id', 2, T_INT32),
      ('pass_kind', 3, T_ENUM, False,
       '.androidx.compose.profiler.ComposePassKind'),
      ('role', 4, T_ENUM, False,
       '.androidx.compose.profiler.ComposeUiSpanRole'),
      ('status', 5, T_ENUM, False,
       '.androidx.compose.profiler.ComposeUiNodeStatus'),
      ('node_id', 6, T_INT32),
      ('parent_node_id', 7, T_INT32),
      ('semantics_id', 8, T_INT32),
      ('composite_key_hash_32', 9, T_INT32),
      ('owning_layer_node_id', 10, T_INT32),
      ('paused_duration_ns', 11, T_UINT64),
      ('causes', 12, T_ENUM, True,
       '.androidx.compose.profiler.ComposeUiInvalidationCause'),
      ('invalidating_state_ids', 13, T_INT32, True),
      ('real_duration_ns', 14, T_UINT64),
      ('real_start_ns', 15, T_INT64),
      ('active_start_ns', 16, T_INT64),
  ])
  state_event_msg = _msg_desc('ComposeStateEvent', [
      ('kind', 1, T_ENUM, False,
       '.androidx.compose.profiler.ComposeStateEventKind'),
      ('pass_id', 2, T_UINT64),
      ('host_id', 3, T_INT32),
      ('state_id', 4, T_INT32),
      ('indirect_state_id', 5, T_INT32),
      ('state_display_name', 6, T_STRING),
      ('composite_key_hash', 7, T_INT64),
      ('node_id', 8, T_INT32),
      ('modifier_or_policy_name', 9, T_STRING),
      ('paused_duration_ns', 10, T_UINT64),
  ])
  ext_holder_msg = _msg_desc(
      'ComposeProfilerExtension',
      [],
      extensions=[
          ('compose_pass', 3100, T_MESSAGE, False,
           '.androidx.compose.profiler.ComposePass',
           '.perfetto.protos.TrackEvent'),
          ('compose_tree_node', 3101, T_MESSAGE, False,
           '.androidx.compose.profiler.ComposeTreeNode',
           '.perfetto.protos.TrackEvent'),
          ('compose_group', 3102, T_MESSAGE, False,
           '.androidx.compose.profiler.ComposeGroupSpan',
           '.perfetto.protos.TrackEvent'),
          ('compose_apply_op', 3103, T_MESSAGE, False,
           '.androidx.compose.profiler.ComposeApplyOp',
           '.perfetto.protos.TrackEvent'),
          ('compose_ui_node', 3104, T_MESSAGE, False,
           '.androidx.compose.profiler.ComposeUiNodeSpan',
           '.perfetto.protos.TrackEvent'),
          ('compose_state_event', 3105, T_MESSAGE, False,
           '.androidx.compose.profiler.ComposeStateEvent',
           '.perfetto.protos.TrackEvent'),
      ],
  )

  file_proto = bytearray()
  file_proto.extend(_tag_str(1, 'compose_profiler_extension.proto'))
  file_proto.extend(_tag_str(2, 'androidx.compose.profiler'))
  for m in (
      compose_pass_msg,
      tree_node_msg,
      group_span_msg,
      apply_op_msg,
      ui_node_msg,
      state_event_msg,
      ext_holder_msg,
  ):
    file_proto.extend(_tag_bytes(4, m))
  for e in (
      pass_kind_enum,
      group_status_enum,
      apply_op_kind_enum,
      ui_status_enum,
      ui_role_enum,
      ui_cause_enum,
      state_kind_enum,
  ):
    file_proto.extend(_tag_bytes(5, e))

  file_desc_set = _tag_bytes(1, bytes(file_proto))
  return _tag_bytes(1, file_desc_set)


def _packet(ts: int,
            payload: bytes,
            seq_id: int = 1,
            clear_state: bool = False) -> bytes:
  pkt = bytearray()
  pkt.extend(_tag_varint(8, ts))
  pkt.extend(_tag_varint(10, seq_id))
  if clear_state:
    pkt.extend(_tag_varint(41, 1))
  pkt.extend(payload)
  return _tag_bytes(1, bytes(pkt))


def _proc_track(uuid: int, pid: int, name: str) -> bytes:
  proc = _tag_varint(1, pid) + _tag_str(6, name)
  td = _tag_varint(1, uuid) + _tag_bytes(3, proc)
  return _tag_bytes(60, td)


def _thread_track(uuid: int, parent_uuid: int, pid: int, tid: int,
                  name: str) -> bytes:
  th = _tag_varint(1, pid) + _tag_varint(2, tid) + _tag_str(5, name)
  td = _tag_varint(1, uuid) + _tag_varint(5, parent_uuid) + _tag_bytes(4, th)
  return _tag_bytes(60, td)


def _named_track(uuid: int, parent_uuid: int, name: str) -> bytes:
  td = _tag_varint(1, uuid) + _tag_varint(5, parent_uuid) + _tag_str(2, name)
  return _tag_bytes(60, td)


def _track_event(track_uuid: int,
                 ev_type: int,
                 name: str = '',
                 category: str = None,
                 flow_ids=(),
                 term_flow_ids=(),
                 callstack_frames=(),
                 ext_tag: int = None,
                 ext_payload: bytes = None) -> bytes:
  te = bytearray()
  if category is not None:
    te.extend(_tag_str(22, category))
  if name:
    te.extend(_tag_str(23, name))
  te.extend(_tag_varint(9, ev_type))
  te.extend(_tag_varint(11, track_uuid))
  for fid in flow_ids:
    te.extend(_tag_fixed64(47, fid))
  for fid in term_flow_ids:
    te.extend(_tag_fixed64(48, fid))
  if callstack_frames:
    cs = bytearray()
    for fn, src, line in callstack_frames:
      fr = _tag_str(1, fn) + _tag_str(2, src) + _tag_varint(3, line)
      cs.extend(_tag_bytes(1, fr))
    te.extend(_tag_bytes(55, bytes(cs)))
  if ext_tag is not None and ext_payload is not None:
    te.extend(_tag_bytes(ext_tag, ext_payload))
  return _tag_bytes(11, bytes(te))


def _encode_compose_pass(pass_id: int,
                         pass_kind: int,
                         host_id: int,
                         paused_ns: int,
                         real_ns: int,
                         recompose_pass_id: int = None,
                         recomposed_count: int = None,
                         invalidated_count: int = None,
                         apply_ops_count: int = None,
                         effects_dur_ns: int = None,
                         executed_node_count: int = None) -> bytes:
  m = bytearray()
  m.extend(_tag_varint(1, pass_id))
  m.extend(_tag_varint(2, pass_kind))
  m.extend(_tag_varint(3, host_id))
  if recompose_pass_id is not None:
    m.extend(_tag_varint(6, recompose_pass_id))
  m.extend(_tag_varint(8, paused_ns))
  if recomposed_count is not None:
    m.extend(_tag_varint(9, recomposed_count))
  if invalidated_count is not None:
    m.extend(_tag_varint(12, invalidated_count))
  if apply_ops_count is not None:
    m.extend(_tag_varint(13, apply_ops_count))
  if effects_dur_ns is not None:
    m.extend(_tag_varint(14, effects_dur_ns))
  if executed_node_count is not None:
    m.extend(_tag_varint(15, executed_node_count))
  m.extend(_tag_varint(17, real_ns))
  return bytes(m)


def _encode_tree_node(host_id: int,
                      composite_key_hash: int,
                      parent_hash: int = 0,
                      group_key: int = 0,
                      scope_id: int = 0,
                      node_id: int = None,
                      parent_host_id: int = None,
                      parent_context_hash: int = None,
                      reset: bool = False,
                      removed: bool = False,
                      deactivated: bool = False,
                      disposed: bool = False,
                      replaced_hash: int = None) -> bytes:
  m = bytearray()
  m.extend(_tag_varint(1, host_id))
  if parent_host_id is not None:
    m.extend(_tag_varint(2, parent_host_id))
  if parent_context_hash is not None:
    m.extend(_tag_varint(3, parent_context_hash))
  m.extend(_tag_varint(4, composite_key_hash))
  m.extend(_tag_varint(5, parent_hash))
  m.extend(_tag_varint(6, composite_key_hash & 0xFFFFFFFF))
  m.extend(_tag_varint(7, group_key))
  m.extend(_tag_varint(8, scope_id))
  if node_id is not None:
    m.extend(_tag_varint(9, node_id))
  if reset:
    m.extend(_tag_varint(10, 1))
  if removed:
    m.extend(_tag_varint(11, 1))
  if deactivated:
    m.extend(_tag_varint(12, 1))
  if disposed:
    m.extend(_tag_varint(13, 1))
  if replaced_hash is not None:
    m.extend(_tag_varint(14, replaced_hash))
  return bytes(m)


def _encode_group_span(pass_id: int,
                       host_id: int,
                       composite_key_hash: int,
                       parent_hash: int,
                       group_key: int,
                       status: int,
                       paused_ns: int,
                       real_ns: int,
                       dirty1: int = 0,
                       dirty2: int = -1,
                       state_ids=()) -> bytes:
  m = bytearray()
  m.extend(_tag_varint(1, pass_id))
  m.extend(_tag_varint(2, host_id))
  m.extend(_tag_varint(3, composite_key_hash))
  m.extend(_tag_varint(4, parent_hash))
  m.extend(_tag_varint(5, group_key))
  m.extend(_tag_varint(6, 0))
  m.extend(_tag_varint(7, status))
  m.extend(_tag_varint(8, paused_ns))
  m.extend(_tag_varint(9, dirty1))
  m.extend(_tag_varint(10, dirty2))
  for sid in state_ids:
    m.extend(_tag_varint(11, sid))
  m.extend(_tag_varint(12, real_ns))
  return bytes(m)


def _encode_apply_op(pass_id: int,
                     recompose_pass_id: int,
                     host_id: int,
                     kind: int,
                     paused_ns: int,
                     real_ns: int,
                     composite_key_hash: int = 0) -> bytes:
  m = bytearray()
  m.extend(_tag_varint(1, pass_id))
  m.extend(_tag_varint(2, recompose_pass_id))
  m.extend(_tag_varint(3, host_id))
  m.extend(_tag_varint(4, kind))
  m.extend(_tag_varint(5, composite_key_hash))
  m.extend(_tag_varint(7, real_ns))
  m.extend(_tag_varint(8, paused_ns))
  return bytes(m)


def _encode_ui_node(
    pass_id: int,
    owner_id: int,
    pass_kind: int,
    role: int,
    status: int,
    node_id: int,
    paused_ns: int,
    real_ns: int,
    parent_node_id: int = None,
    causes=(),
    state_ids=()) -> bytes:
  m = bytearray()
  m.extend(_tag_varint(1, pass_id))
  m.extend(_tag_varint(2, owner_id))
  m.extend(_tag_varint(3, pass_kind))
  m.extend(_tag_varint(4, role))
  m.extend(_tag_varint(5, status))
  m.extend(_tag_varint(6, node_id))
  if parent_node_id is not None:
    m.extend(_tag_varint(7, parent_node_id))
  m.extend(_tag_varint(11, paused_ns))
  for c in causes:
    m.extend(_tag_varint(12, c))
  for sid in state_ids:
    m.extend(_tag_varint(13, sid))
  m.extend(_tag_varint(14, real_ns))
  return bytes(m)


def _encode_state_event(kind: int,
                        host_id: int,
                        state_id: int,
                        display_name: str,
                        pass_id: int = None) -> bytes:
  m = bytearray()
  m.extend(_tag_varint(1, kind))
  if pass_id is not None:
    m.extend(_tag_varint(2, pass_id))
  m.extend(_tag_varint(3, host_id))
  m.extend(_tag_varint(4, state_id))
  m.extend(_tag_str(6, display_name))
  return bytes(m)


def _frame_timeline_expected(cookie: int, token: int, display_token: int,
                             pid: int, layer: str) -> bytes:
  inner = (
      _tag_varint(1, cookie) + _tag_varint(2, token) +
      _tag_varint(3, display_token) + _tag_varint(4, pid) + _tag_str(5, layer))
  return _tag_bytes(76, _tag_bytes(3, inner))


def _frame_timeline_actual(cookie: int, token: int, display_token: int,
                           pid: int, layer: str, present_type: int,
                           jank_type: int) -> bytes:
  inner = (
      _tag_varint(1, cookie) + _tag_varint(2, token) +
      _tag_varint(3, display_token) + _tag_varint(4, pid) + _tag_str(5, layer) +
      _tag_varint(6, present_type) + _tag_varint(7, 0) + _tag_varint(8, 0) +
      _tag_varint(9, jank_type) + _tag_varint(10, 1))
  return _tag_bytes(76, _tag_bytes(4, inner))


def _frame_timeline_end(cookie: int) -> bytes:
  return _tag_bytes(76, _tag_bytes(5, _tag_varint(1, cookie)))


def build_trace() -> bytes:
  PID = 100
  TID_MAIN = 101
  TID_RENDER = 102
  TID_WORKER = 103
  UUID_PROC = 10
  UUID_MAIN = 11
  UUID_RENDER = 12
  UUID_WORKER = 13
  UUID_RECOMP = 20
  UUID_APPLY = 21
  UUID_CLOCK = 22
  UUID_STATE = 23
  UUID_SLOT = 24
  UUID_UI = 25

  T_BEGIN = 1
  T_END = 2
  T_INSTANT = 3

  out = bytearray()
  # Extension descriptor + process/thread/auxiliary track tree.
  out.extend(
      _packet(
          0,
          _tag_bytes(72, _build_compose_extension_descriptor()),
          clear_state=True))
  out.extend(_packet(0, _proc_track(UUID_PROC, PID, 'com.example.composeapp')))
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
          _named_track(UUID_RECOMP, UUID_MAIN,
                       'Compose:RecomposeDetails [101]')))
  out.extend(
      _packet(0,
              _named_track(UUID_APPLY, UUID_MAIN,
                           'Compose:ApplyDetails [101]')))
  out.extend(
      _packet(
          0, _named_track(UUID_CLOCK, UUID_MAIN,
                          'Compose:ProfilerClock [101]')))
  out.extend(
      _packet(0, _named_track(UUID_STATE, UUID_MAIN,
                              'Compose:StateReads [101]')))
  out.extend(_packet(0, _named_track(UUID_SLOT, UUID_PROC, 'Compose:SlotTree')))
  out.extend(_packet(0, _named_track(UUID_UI, UUID_PROC, 'Compose:UiDetails')))

  # SlotTree timeline before passes (timestamps 100..282) covering reset, rename fallback,
  # reuseKey replacement, grandchild tombstone propagation, and post-disposal reuse.
  slot_events = [
      (100, 'StaleNode', _encode_tree_node(1, 10, 0, 10)),
      (200, '', _encode_tree_node(1, 0, 0, 0, reset=True)),
      (210, 'root', _encode_tree_node(1, 100, 0, 100)),
      (220, 'Header (Header.kt:5)', _encode_tree_node(1, 1003, 100, 1003)),
      (230, 'OldKeyRow', _encode_tree_node(1, 200, 100, 200)),
      (240, 'NewKeyRow', _encode_tree_node(1, 201, 100, 201,
                                           replaced_hash=200)),
      (250, 'SubtreeRoot', _encode_tree_node(1, 300, 100, 300)),
      (255, 'SubtreeLeaf', _encode_tree_node(1, 301, 300, 301)),
      (257, 'SubtreeGrandchild', _encode_tree_node(1, 302, 301, 302)),
      (260, 'SubHostRoot',
       _encode_tree_node(
           2, 400, 0, 400, parent_host_id=1, parent_context_hash=201)),
      (270, 'SubtreeRoot', _encode_tree_node(1, 300, 100, 300, removed=True)),
      (280, '', _encode_tree_node(2, 0, 0, 0, disposed=True)),
      (282, 'SubHostReborn',
       _encode_tree_node(
           2, 401, 0, 401, parent_host_id=1, parent_context_hash=201)),
  ]
  for ts, label, ext in slot_events:
    out.extend(
        _packet(
            ts,
            _track_event(
                UUID_SLOT,
                T_INSTANT,
                label,
                'compose',
                ext_tag=3101,
                ext_payload=ext)))

  # Two state writes on BgWorker (fan-in to Pass 10 + 2-hop flow to OuterCard, with
  # Compose runtime/profiler boilerplate frames at the leaf) + Direct invalidation.
  write_callstack = (
      ('onClick', 'Click.kt', 12),
      ('updateCounter', 'Store.kt', 45),
      ('androidx.compose.runtime.snapshots.SnapshotKt.advanceGlobalSnapshot',
       'Snapshot.kt', 200),
      ('androidx.compose.ui.profiler.StateTracer.onWrite', 'StateTracer.kt',
       50),
  )
  out.extend(
      _packet(
          900_000,
          _track_event(
              UUID_WORKER,
              T_INSTANT,
              'State write of counterState',
              'compose',
              flow_ids=(9001, 9002),
              callstack_frames=write_callstack,
              ext_tag=3105,
              ext_payload=_encode_state_event(9, 1, 5001, 'counterState'),
          )))
  out.extend(
      _packet(
          950_000,
          _track_event(
              UUID_WORKER,
              T_INSTANT,
              'State write of counterState',
              'compose',
              flow_ids=(9005,),
              callstack_frames=write_callstack,
              ext_tag=3105,
              ext_payload=_encode_state_event(9, 1, 5001, 'counterState'),
          )))
  out.extend(
      _packet(
          1_050_000,
          _track_event(
              UUID_MAIN,
              T_INSTANT,
              'RecomposeScope.invalidate()',
              'compose',
              flow_ids=(9004,),
              callstack_frames=(('triggerRefresh', 'Screen.kt', 88),),
              ext_tag=3105,
              ext_payload=_encode_state_event(10, 1, 0,
                                              'RecomposeScope.invalidate()'),
          )))

  # Overlapping Android Frame 500 (Choreographer#doFrame 500 + DrawFrames 500 + Self Jank).
  out.extend(
      _packet(1_000_000, _frame_timeline_expected(1, 500, 50, PID,
                                                  'MainLayer')))
  out.extend(
      _packet(1_000_000,
              _frame_timeline_actual(2, 500, 50, PID, 'MainLayer', 2, 64)))
  out.extend(
      _packet(
          1_000_000,
          _track_event(UUID_MAIN, T_BEGIN, 'Choreographer#doFrame 500', 'gfx')))
  out.extend(
      _packet(11_200_000,
              _track_event(UUID_RENDER, T_BEGIN, 'DrawFrames 500', 'gfx')))
  out.extend(
      _packet(12_000_000,
              _track_event(UUID_RENDER, T_END, 'DrawFrames 500', 'gfx')))
  out.extend(
      _packet(
          12_000_000,
          _track_event(UUID_MAIN, T_END, 'Choreographer#doFrame 500', 'gfx')))
  out.extend(_packet(12_000_000, _frame_timeline_end(1)))
  out.extend(_packet(12_000_000, _frame_timeline_end(2)))

  # Recompose Pass 10 + Clock + State read + Nested RecomposeDetails + Added group + Empty name fallback.
  # Flow 9001 continues through Pass 10 to OuterCard (2-hop trace_id chain); 9004 & 9005 terminate here.
  out.extend(
      _packet(
          1_100_000,
          _track_event(
              UUID_MAIN,
              T_BEGIN,
              'Recomposer:recompose',
              'compose',
              flow_ids=(9001,),
              term_flow_ids=(9004, 9005),
              ext_tag=3100,
              ext_payload=_encode_compose_pass(
                  10,
                  1,
                  1,
                  500_000,
                  4_000_000,
                  recomposed_count=2,
                  invalidated_count=1),
          )))
  out.extend(
      _packet(1_100_000, _track_event(UUID_CLOCK, T_BEGIN, 'Running',
                                      'compose')))
  out.extend(
      _packet(1_800_000, _track_event(UUID_CLOCK, T_END, 'Running', 'compose')))
  out.extend(
      _packet(1_800_000, _track_event(UUID_CLOCK, T_BEGIN, 'Paused',
                                      'compose')))
  out.extend(
      _packet(2_000_000, _track_event(UUID_CLOCK, T_END, 'Paused', 'compose')))

  out.extend(
      _packet(
          1_150_000,
          _track_event(
              UUID_STATE,
              T_INSTANT,
              'State read of counterState',
              'compose',
              ext_tag=3105,
              ext_payload=_encode_state_event(
                  1, 1, 5001, 'counterState', pass_id=10),
          )))

  # dirty1 = forced (1) | p0:Different (2<<1) | p1:Same (1<<4) = 1 | 4 | 16 = 21
  # dirty2 = p10:Different (2<<1) = 4
  out.extend(
      _packet(
          1_200_000,
          _track_event(
              UUID_RECOMP,
              T_BEGIN,
              'OuterCard (Card.kt:10)',
              'compose',
              term_flow_ids=(9001,),
              ext_tag=3102,
              ext_payload=_encode_group_span(
                  10,
                  1,
                  201,
                  100,
                  201,
                  3,
                  200_000,
                  3_000_000,
                  dirty1=21,
                  dirty2=4,
                  state_ids=(5001,)),
          )))
  # dirty1 = p0:Different (2<<1) | p1:Same (1<<4) | p2:Unstable (4<<7) = 4 | 16 | 512 = 532, dirty2 = -1 (absent)
  out.extend(
      _packet(
          1_500_000,
          _track_event(
              UUID_RECOMP,
              T_BEGIN,
              'InnerLabel (Text.kt:20)',
              'compose',
              ext_tag=3102,
              ext_payload=_encode_group_span(
                  10,
                  1,
                  202,
                  201,
                  202,
                  1,
                  100_000,
                  1_000_000,
                  dirty1=532,
                  dirty2=-1),
          )))
  out.extend(
      _packet(
          2_500_000,
          _track_event(UUID_RECOMP, T_END, 'InnerLabel (Text.kt:20)',
                       'compose')))
  out.extend(
      _packet(
          4_200_000,
          _track_event(UUID_RECOMP, T_END, 'OuterCard (Card.kt:10)',
                       'compose')))
  out.extend(
      _packet(
          4_300_000,
          _track_event(
              UUID_RECOMP,
              T_INSTANT,
              '',
              'compose',
              ext_tag=3102,
              ext_payload=_encode_group_span(10, 1, 1003, 100, 1003, 4, 0, 0),
          )))
  out.extend(
      _packet(
          4_400_000,
          _track_event(
              UUID_RECOMP,
              T_BEGIN,
              'AddedBadge (Badge.kt:30)',
              'compose',
              ext_tag=3102,
              ext_payload=_encode_group_span(
                  10, 1, 203, 100, 203, 7, 0, 300_000, dirty1=0, dirty2=-1),
          )))
  out.extend(
      _packet(
          4_700_000,
          _track_event(UUID_RECOMP, T_END, 'AddedBadge (Badge.kt:30)',
                       'compose')))
  out.extend(
      _packet(5_100_000,
              _track_event(UUID_MAIN, T_END, 'Recomposer:recompose',
                           'compose')))

  # Apply Pass 11 + nested ApplyOps + LaunchedEffect vs non-LaunchedEffect flow.
  out.extend(
      _packet(
          5_200_000,
          _track_event(
              UUID_MAIN,
              T_BEGIN,
              'Compose:applyChanges',
              'compose',
              ext_tag=3100,
              ext_payload=_encode_compose_pass(
                  11,
                  3,
                  1,
                  100_000,
                  1_000_000,
                  recompose_pass_id=10,
                  apply_ops_count=2,
                  effects_dur_ns=400_000),
          )))
  out.extend(
      _packet(
          5_300_000,
          _track_event(
              UUID_APPLY,
              T_BEGIN,
              'LaunchedEffectImpl',
              'compose',
              flow_ids=(9003,),
              ext_tag=3103,
              ext_payload=_encode_apply_op(11, 10, 1, 14, 50_000, 400_000, 201),
          )))
  out.extend(
      _packet(
          5_400_000,
          _track_event(
              UUID_APPLY,
              T_BEGIN,
              'SideEffectOp',
              'compose',
              flow_ids=(9006,),
              ext_tag=3103,
              ext_payload=_encode_apply_op(11, 10, 1, 17, 0, 150_000, 1003),
          )))
  out.extend(
      _packet(5_550_000,
              _track_event(UUID_APPLY, T_END, 'SideEffectOp', 'compose')))
  out.extend(
      _packet(5_700_000,
              _track_event(UUID_APPLY, T_END, 'LaunchedEffectImpl', 'compose')))
  out.extend(
      _packet(
          5_800_000,
          _track_event(
              UUID_MAIN,
              T_BEGIN,
              'Compose:LaunchedEffect',
              'compose',
              term_flow_ids=(9003,),
          )))
  out.extend(
      _packet(
          5_900_000,
          _track_event(UUID_MAIN, T_END, 'Compose:LaunchedEffect', 'compose')))
  out.extend(
      _packet(
          5_950_000,
          _track_event(
              UUID_MAIN,
              T_BEGIN,
              'NotLaunchedEffect',
              'compose',
              term_flow_ids=(9006,),
          )))
  out.extend(
      _packet(6_000_000,
              _track_event(UUID_MAIN, T_END, 'NotLaunchedEffect', 'compose')))
  out.extend(
      _packet(6_200_000,
              _track_event(UUID_MAIN, T_END, 'Compose:applyChanges',
                           'compose')))

  # Measure Pass 12 + nested UI LayoutNode spans + nested subcomposition Pass 13
  # + CACHED UI span on node 301 with UI_CAUSE_STATE_DIRECT.
  ui_slot_events = [
      (6_900_000,
       'androidx.compose.runtime.CompositionLocalProvider (CompositionLocal.kt:456)',
       _encode_tree_node(1, 500, 100, 415205898)),
      (6_910_000, 'com.example.RootScreen (Screen.kt:10)',
       _encode_tree_node(1, 501, 500, 501)),
      (6_920_000, 'com.example.RootScreen.<anonymous> (Screen.kt:12)',
       _encode_tree_node(1, 502, 501, 502)),
      (6_930_000, 'com.example.RootScreen (Screen.kt:15)',
       _encode_tree_node(1, 503, 502, 503, node_id=300)),
      (6_940_000, 'com.example.ItemRow (Row.kt:25)',
       _encode_tree_node(1, 504, 503, 504)),
      (6_950_000, '', _encode_tree_node(1, 505, 504, 125, node_id=301)),
  ]
  for ts, label, ext in ui_slot_events:
    out.extend(
        _packet(
            ts,
            _track_event(
                UUID_SLOT,
                T_INSTANT,
                label,
                'compose',
                ext_tag=3101,
                ext_payload=ext)))

  out.extend(
      _packet(
          7_000_000,
          _track_event(
              UUID_MAIN,
              T_BEGIN,
              'Compose:measure',
              'compose',
              term_flow_ids=(9002,),
              ext_tag=3100,
              ext_payload=_encode_compose_pass(
                  12, 8, 1, 300_000, 4_000_000, executed_node_count=2),
          )))
  out.extend(
      _packet(
          7_100_000,
          _track_event(
              UUID_UI,
              T_BEGIN,
              'LayoutNode',
              'compose',
              ext_tag=3104,
              ext_payload=_encode_ui_node(
                  12,
                  1,
                  8,
                  1,
                  1,
                  300,
                  100_000,
                  3_000_000,
                  causes=(1,),
                  state_ids=(5001,)),
          )))
  out.extend(
      _packet(
          7_500_000,
          _track_event(
              UUID_UI,
              T_BEGIN,
              'LayoutNode',
              'compose',
              ext_tag=3104,
              ext_payload=_encode_ui_node(
                  12, 1, 8, 1, 1, 301, 0, 2_000_000, parent_node_id=300),
          )))
  out.extend(
      _packet(9_500_000, _track_event(UUID_UI, T_END, 'LayoutNode', 'compose')))
  # Nested subcomposition Pass 13 inside Measure Pass 12 and inside LayoutNode 300 (outside 301).
  out.extend(
      _packet(
          9_600_000,
          _track_event(
              UUID_MAIN,
              T_BEGIN,
              'Recomposer:recompose',
              'compose',
              ext_tag=3100,
              ext_payload=_encode_compose_pass(
                  13, 1, 2, 50_000, 400_000, recomposed_count=1),
          )))
  # Second InnerLabel span with different dirty_summary ('p0:Same') to test heterogeneous dirty_summary handling.
  out.extend(
      _packet(
          9_700_000,
          _track_event(
              UUID_RECOMP,
              T_BEGIN,
              'InnerLabel (Text.kt:20)',
              'compose',
              ext_tag=3102,
              ext_payload=_encode_group_span(
                  13, 2, 202, 100, 202, 1, 0, 200_000, dirty1=2, dirty2=-1),
          )))
  out.extend(
      _packet(
          9_900_000,
          _track_event(UUID_RECOMP, T_END, 'InnerLabel (Text.kt:20)',
                       'compose')))
  out.extend(
      _packet(10_000_000,
              _track_event(UUID_MAIN, T_END, 'Recomposer:recompose',
                           'compose')))
  out.extend(
      _packet(10_100_000, _track_event(UUID_UI, T_END, 'LayoutNode',
                                       'compose')))
  # Cached span on node 301 with cause, verifying status separation and exact causes_csv grouping.
  out.extend(
      _packet(
          10_200_000,
          _track_event(
              UUID_UI,
              T_BEGIN,
              'LayoutNode',
              'compose',
              ext_tag=3104,
              ext_payload=_encode_ui_node(
                  12,
                  1,
                  8,
                  1,
                  3,
                  301,
                  0,
                  200_000,
                  parent_node_id=300,
                  causes=(1,)),
          )))
  out.extend(
      _packet(10_400_000, _track_event(UUID_UI, T_END, 'LayoutNode',
                                       'compose')))
  out.extend(
      _packet(11_000_000,
              _track_event(UUID_MAIN, T_END, 'Compose:measure', 'compose')))

  return bytes(out)


if __name__ == '__main__':
  sys.stdout.buffer.write(build_trace())
  sys.stdout.buffer.flush()
