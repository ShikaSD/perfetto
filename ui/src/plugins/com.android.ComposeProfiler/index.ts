// Copyright (C) 2026 The Android Open Source Project
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//      http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import './styles.scss';
import m from 'mithril';
import {Time} from '../../base/time';
import type {PerfettoPlugin} from '../../public/plugin';
import type {Trace} from '../../public/trace';
import type {TrackEventSelection} from '../../public/selection';
import {SLICE_TRACK_KIND} from '../../public/track_kinds';
import {TrackNode} from '../../public/workspace';
import TrackEventPlugin from '../dev.perfetto.TrackEvent';
import {ComposeProfilerController} from './details_panel';
import {
  isAuxiliaryTrackName,
  materializeComposeProfilerTables,
} from './sql_loader';

const PROFILER_TAB_URI = 'com.android.ComposeProfiler#tab';
const RAW_DATA_GROUP_NAME = 'Compose Profiler (Raw Data)';

interface TrackContainerLike {
  readonly children: ReadonlyArray<TrackNode>;
  removeChild(child: TrackNode): void;
  addChildInOrder(child: TrackNode): void;
}

interface HiddenAuxTrack {
  readonly node: TrackNode;
  readonly parent: TrackContainerLike;
}

interface V59SelectionManagerWithTabs {
  registerTrackEventSelectionTab(tab: {
    id: string;
    name: string;
    priority?: number;
    render: (
      selection: TrackEventSelection,
    ) =>
      {readonly isLoading: boolean; readonly content: m.Children} | undefined;
  }): void;
}

function hideAuxiliaryTracks(ctx: Trace, hiddenList: HiddenAuxTrack[]): void {
  const toHide: HiddenAuxTrack[] = [];
  for (const node of ctx.defaultWorkspace.flatTracksOrdered) {
    if (isAuxiliaryTrackName(node.name)) {
      const parent = node.parent ?? ctx.defaultWorkspace;
      toHide.push({node, parent});
    }
  }
  for (const entry of toHide) {
    entry.parent.removeChild(entry.node);
    hiddenList.push(entry);
  }
}

function showAuxiliaryTracks(ctx: Trace, hiddenList: HiddenAuxTrack[]): void {
  if (hiddenList.length === 0) return;

  const byParent = new Map<TrackContainerLike, TrackNode[]>();
  for (const {node, parent} of hiddenList) {
    let list = byParent.get(parent);
    if (!list) {
      list = [];
      byParent.set(parent, list);
    }
    list.push(node);
  }
  hiddenList.length = 0;

  for (const [parent, nodes] of byParent) {
    const existingContainer = parent.children.find(
      (c) => c.name === RAW_DATA_GROUP_NAME,
    );
    const container =
      existingContainer ??
      new TrackNode({
        name: RAW_DATA_GROUP_NAME,
        collapsed: true,
        sortOrder: 1000,
      });
    if (!existingContainer) {
      parent.addChildInOrder(container);
    }
    for (const n of nodes) {
      container.addChildLast(n);
    }
  }
  ctx.raf.scheduleFullRedraw();
}

export default class ComposeProfilerPlugin implements PerfettoPlugin {
  static readonly id = 'com.android.ComposeProfiler';
  static readonly description =
    'Compose UI Profiler: recomposition stacks, invalidating state writes, apply/effects breakdown, and measure/layout/draw attribution.';
  static readonly dependencies = [TrackEventPlugin];

  async onTraceLoad(ctx: Trace): Promise<void> {
    const hasComposeProfiler = await materializeComposeProfilerTables(
      ctx.engine,
    );
    if (!hasComposeProfiler) {
      return;
    }

    const hiddenAuxTracks: HiddenAuxTrack[] = [];
    hideAuxiliaryTracks(ctx, hiddenAuxTracks);

    const controller = new ComposeProfilerController(ctx);
    await controller.ensurePassesLoaded();

    const isSliceTrackUri = (trackUri: string) => {
      const track = ctx.tracks.getTrack(trackUri);
      const isSliceTrack =
        track?.renderer.getDataset?.()?.src === 'slice' ||
        track?.renderer.rootTableName === 'slice' ||
        (track?.tags?.kinds?.includes(SLICE_TRACK_KIND) ?? false);
      return {track, isSliceTrack};
    };

    let lastSelectionKey: string | undefined;
    let lastSliceMatched = false;
    let isSyncing = false;

    const selMgr =
      ctx.selection as unknown as Partial<V59SelectionManagerWithTabs>;
    if (typeof selMgr.registerTrackEventSelectionTab === 'function') {
      selMgr.registerTrackEventSelectionTab({
        id: 'com.android.ComposeProfiler',
        name: 'Compose Profiler',
        priority: 20,
        render: (selection: TrackEventSelection) => {
          const {track, isSliceTrack} = isSliceTrackUri(selection.trackUri);
          if (!isSliceTrack) {
            return undefined;
          }

          const selectionKey = `${selection.trackUri}:${selection.eventId}`;
          if (selectionKey !== lastSelectionKey) {
            lastSelectionKey = selectionKey;
            lastSliceMatched = false;
            isSyncing = true;
            void controller
              .syncFromSliceSelection(selection.eventId, track?.tags?.trackIds)
              .then((matched) => {
                if (lastSelectionKey === selectionKey) {
                  lastSliceMatched = matched;
                  isSyncing = false;
                  ctx.raf.scheduleFullRedraw();
                }
              });
            return {
              isLoading: true,
              content: m('div', 'Loading Compose Profiler…'),
            };
          }

          if (isSyncing) {
            return {
              isLoading: true,
              content: m('div', 'Loading Compose Profiler…'),
            };
          }

          if (!lastSliceMatched) {
            return undefined;
          }

          return {
            isLoading: false,
            content: controller.render(),
          };
        },
      });
    } else {
      // Perfetto v58 fallback: watch track_event selections via raf redraw callback
      // and open/update the Compose Profiler drawer tab when a Compose slice is selected.
      let v58LastKey: string | undefined;
      ctx.trash.use(
        ctx.raf.addCanvasRedrawCallback(() => {
          const sel = ctx.selection.selection;
          if (sel.kind !== 'track_event') {
            v58LastKey = undefined;
            return;
          }
          const key = `${sel.trackUri}:${sel.eventId}`;
          if (key === v58LastKey) return;
          v58LastKey = key;

          const {track, isSliceTrack} = isSliceTrackUri(sel.trackUri);
          if (!isSliceTrack) return;

          void controller
            .syncFromSliceSelection(sel.eventId, track?.tags?.trackIds)
            .then((matched) => {
              if (matched && v58LastKey === key) {
                ctx.tabs.showTab(PROFILER_TAB_URI);
                ctx.raf.scheduleFullRedraw();
              }
            });
        }),
      );
    }

    ctx.tabs.registerTab({
      uri: PROFILER_TAB_URI,
      isEphemeral: false,
      content: {
        getTitle: () => 'Compose Profiler',
        render: () => controller.render(),
      },
    });

    ctx.commands.registerCommand({
      id: 'com.android.ComposeProfiler#OpenProfiler',
      name: 'Compose Profiler: Open Profiler',
      callback: async () => {
        await controller.openDefaultPass();
        ctx.tabs.showTab(PROFILER_TAB_URI);
        ctx.raf.scheduleFullRedraw();
      },
    });

    ctx.commands.registerCommand({
      id: 'com.android.ComposeProfiler#ShowRawTracks',
      name: 'Compose Profiler: Show Raw Auxiliary Tracks',
      callback: () => {
        showAuxiliaryTracks(ctx, hiddenAuxTracks);
      },
    });

    ctx.sidebar.addMenuItem({
      section: 'current_trace',
      text: 'Open Compose Profiler',
      icon: 'layers',
      tooltip:
        'Inspect Compose UI passes, invalidating writes, apply & layout trees',
      commandId: 'com.android.ComposeProfiler#OpenProfiler',
    });

    ctx.onTraceReady.addListener(async () => {
      hideAuxiliaryTracks(ctx, hiddenAuxTracks);
      await controller.openDefaultPass();
      const defaultPass = controller.getSelectedPass();
      if (defaultPass !== undefined) {
        const targetTrackId = defaultPass.atraceTrackId ?? defaultPass.trackId;
        const targetTrack = ctx.tracks.findTrack((t) =>
          t.tags?.trackIds?.includes(targetTrackId),
        );
        if (targetTrack !== undefined) {
          const trackNode = ctx.defaultWorkspace.getTrackByUri(targetTrack.uri);
          let cur = trackNode?.parent;
          while (cur) {
            cur.expand();
            cur = cur.parent;
          }
        }
        const passDur = defaultPass.dur > 0n ? defaultPass.dur : 0n;
        const passMid = defaultPass.ts + passDur / 2n;
        const halfWin = passDur > 30_000_000n ? passDur : 35_000_000n;
        const winStart = passMid - halfWin;
        const winEnd = passMid + halfWin;
        const applyViewport = () => {
          ctx.timeline.panSpanIntoView(
            Time.fromRaw(winStart),
            Time.fromRaw(winEnd),
            {align: 'zoom', margin: 0.1},
          );
          if (targetTrack !== undefined) {
            ctx.scrollTo({
              track: {uri: targetTrack.uri, expandGroup: true},
            });
          }
          ctx.raf.scheduleFullRedraw();
        };
        if (defaultPass.atraceSliceId !== undefined) {
          ctx.selection.selectSqlEvent('slice', defaultPass.atraceSliceId, {
            scrollToSelection: true,
            switchToCurrentSelectionTab: false,
          });
        }
        applyViewport();
        setTimeout(applyViewport, 120);
      }
      ctx.tabs.showTab(PROFILER_TAB_URI);
      ctx.raf.scheduleFullRedraw();
    });
  }
}
