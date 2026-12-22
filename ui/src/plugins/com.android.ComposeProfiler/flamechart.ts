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

import m from 'mithril';
import {DisposableStack} from '../../base/disposable_stack';
import {
  bindEventListener,
  elementIsEditable,
  toHTMLElement,
} from '../../base/dom_utils';
import {HighPrecisionTime} from '../../base/high_precision_time';
import {HighPrecisionTimeSpan} from '../../base/high_precision_time_span';
import type {MithrilEvent} from '../../base/mithril_utils';
import {cropText} from '../../base/string_utils';
import {TimeScale} from '../../base/time_scale';
import {KeyMapping} from '../../base/wasd_key_mapping';
import {Time} from '../../base/time';
import {
  type DragConfig,
  ZonedInteractionHandler,
  type Zone,
} from '../../base/zoned_interaction_handler';
import {getColorForSlice} from '../../components/colorizer';
import {
  VirtualOverlayCanvas,
  type VirtualOverlayCanvasApi,
  type VirtualOverlayCanvasDrawContext,
} from '../../widgets/virtual_overlay_canvas';
import {
  type AlignedClockStateSpan,
  type ComposeClockState,
  type ComposeClockStateSpan,
  type ComposePassKind,
  type ComposePassRow,
  type ProfilerSubview,
  type ProfilerTreeNode,
  type ProfilerTreeResult,
  alignClockSpansToTree,
  applyOpColor,
  cleanUiSliceLabel,
  formatApplyOpShortLabel,
  formatFlameBarLabel,
  formatNs,
  isApplyPass,
  isRecomposePass,
  isUiPass,
  uiSubtabLabels,
} from './model';

export interface ComposeFlameChartAttrs {
  readonly tree: ProfilerTreeResult;
  readonly passKind: ComposePassKind;
  readonly subview: ProfilerSubview;
  readonly compactRows: boolean;
  readonly subtractOverhead: boolean;
  readonly clockSpans?: ReadonlyArray<ComposeClockStateSpan>;
  readonly selectedNodeId?: string;
  readonly selectedWriteKey?: string;
  readonly searchQuery: string;
  readonly focusRequestSeq?: number;
  readonly focusRequestMode?: 'scroll' | 'zoom';
  readonly onSelectNode: (node: ProfilerTreeNode) => void;
  readonly onOpenNestedPass?: (pass: ComposePassRow) => void;
  readonly onSearchChange: (q: string) => void;
}

export interface ClockPixelBucket {
  readonly pausedCount: number;
  readonly pausedDurNs: bigint;
  readonly runningCount: number;
  readonly runningDurNs: bigint;
}

export interface ClockHitResult {
  readonly span: AlignedClockStateSpan;
  readonly bucket?: ClockPixelBucket;
}

interface ClockTooltipState {
  readonly hit: ClockHitResult;
  readonly clientX: number;
  readonly clientY: number;
}

interface TooltipState {
  readonly node: ProfilerTreeNode;
  readonly clientX: number;
  readonly clientY: number;
}

interface TickInfo {
  readonly offsetNs: number;
  readonly x: number;
  readonly isMajor: boolean;
}

const RULER_HEIGHT_PX = 20;
export const CLOCK_STRIP_HEIGHT_PX = 18;
export const CLOCK_RUNNING_FILL = '#81c995';
export const CLOCK_PAUSED_FILL = '#f28b82';
export const NESTED_RECOMPOSE_FILL = '#ede7f6';
export const NESTED_RECOMPOSE_HOVER_FILL = '#dfd4f2';
export const NESTED_RECOMPOSE_BORDER = '#673ab7';
export const NESTED_APPLY_FILL = '#e0f2f1';
export const NESTED_APPLY_HOVER_FILL = '#cceae7';
export const NESTED_APPLY_BORDER = '#00796b';
export const NESTED_UI_FILL = '#e8f0fe';
export const NESTED_UI_HOVER_FILL = '#d2e3fc';
export const NESTED_UI_BORDER = '#1a73e8';
const CLOCK_RUNNING_HOVER_FILL = '#5bb974';
const CLOCK_PAUSED_HOVER_FILL = '#e85d52';
const PAD_X_PX = 8;
const MIN_ZOOM_DURATION_NS = 10;
export const MIN_SLICE_DRAW_PX = 1.5;
const MIN_PX_PER_TICK_STEP = 110;
const WHEEL_ZOOM_SPEED = -0.02;

export function hitTestClockSpan(
  spans: ReadonlyArray<AlignedClockStateSpan>,
  timeScale: TimeScale,
  viewportX: number,
): ClockHitResult | undefined {
  if (spans.length === 0) return undefined;

  const hp = timeScale.pxToHpTime(viewportX);
  const targetNs = hp.integral + BigInt(Math.round(hp.fractional));

  let lo = 0;
  let hi = spans.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (spans[mid]!.startNs <= targetNs) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  let hitIdx = -1;
  if (
    idx >= 0 &&
    spans[idx]!.startNs <= targetNs &&
    targetNs < spans[idx]!.endNs
  ) {
    hitIdx = idx;
  } else {
    let bestDist = Infinity;
    for (const candIdx of [idx, idx + 1]) {
      if (candIdx < 0 || candIdx >= spans.length) continue;
      const s = spans[candIdx]!;
      const x0 = timeScale.timeToPx(Time.fromRaw(s.startNs));
      const x1 = timeScale.timeToPx(Time.fromRaw(s.endNs));
      if (viewportX >= x0 - 2 && viewportX <= x1 + 2) {
        const dist =
          viewportX < x0 ? x0 - viewportX : viewportX > x1 ? viewportX - x1 : 0;
        if (dist < bestDist) {
          bestDist = dist;
          hitIdx = candIdx;
        }
      }
    }
  }

  if (hitIdx < 0) return undefined;

  const colLeft = viewportX - 0.5;
  const colRight = viewportX + 0.5;
  const colLeftHp = timeScale.pxToHpTime(colLeft);
  const colRightHp = timeScale.pxToHpTime(colRight);
  const colStartNs =
    colLeftHp.integral + BigInt(Math.round(colLeftHp.fractional));
  const colEndNs =
    colRightHp.integral + BigInt(Math.round(colRightHp.fractional));

  let overlapCount = 0;
  let hasSubPixel = false;
  let pausedCount = 0;
  let pausedDurNs = 0n;
  let runningCount = 0;
  let runningDurNs = 0n;

  const accumulate = (s: AlignedClockStateSpan, x0: number, x1: number) => {
    overlapCount++;
    if (x1 - x0 < 1.0) {
      hasSubPixel = true;
    }
    const ovStart = s.startNs > colStartNs ? s.startNs : colStartNs;
    const ovEnd = s.endNs < colEndNs ? s.endNs : colEndNs;
    const clippedDur = ovEnd > ovStart ? ovEnd - ovStart : 0n;
    if (s.state === 'Paused') {
      pausedCount++;
      pausedDurNs += clippedDur;
    } else {
      runningCount++;
      runningDurNs += clippedDur;
    }
  };

  for (let i = hitIdx; i >= 0; i--) {
    const s = spans[i]!;
    const x0 = timeScale.timeToPx(Time.fromRaw(s.startNs));
    const x1 = timeScale.timeToPx(Time.fromRaw(s.endNs));
    if (x1 < colLeft) break;
    if (x0 <= colRight) {
      accumulate(s, x0, x1);
    }
  }
  for (let i = hitIdx + 1; i < spans.length; i++) {
    const s = spans[i]!;
    const x0 = timeScale.timeToPx(Time.fromRaw(s.startNs));
    const x1 = timeScale.timeToPx(Time.fromRaw(s.endNs));
    if (x0 > colRight) break;
    if (x1 >= colLeft) {
      accumulate(s, x0, x1);
    }
  }

  const hitSpan = spans[hitIdx]!;
  if (overlapCount >= 2 && hasSubPixel) {
    return {
      span: hitSpan,
      bucket: {
        pausedCount,
        pausedDurNs,
        runningCount,
        runningDurNs,
      },
    };
  }
  return {span: hitSpan};
}

export interface NodeScreenBounds {
  readonly drawLeft: number;
  readonly drawRight: number;
}

/**
 * Computes screen-space horizontal bounds `[drawLeft, drawRight]` top-down in
 * DFS pre-order (`tree.allNodes`) so every child bar stays strictly inside its
 * parent's rendered `[drawLeft, drawRight]` bounds even when `< minSlicePx` wide.
 */
export function computeFlameScreenBounds(
  tree: ProfilerTreeResult,
  fullStart: HighPrecisionTime,
  fullDurationNs: number,
  timeScale: TimeScale,
  minSlicePx: number = MIN_SLICE_DRAW_PX,
): Map<string, NodeScreenBounds> {
  const bounds = new Map<string, NodeScreenBounds>();
  for (const n of tree.allNodes) {
    const startHp = fullStart.addNumber(n.xStartNorm * fullDurationNs);
    const endHp = fullStart.addNumber(
      (n.xStartNorm + n.xWidthNorm) * fullDurationNs,
    );
    const rawLeft = timeScale.hpTimeToPx(startHp);
    const rawRight = timeScale.hpTimeToPx(endHp);

    let drawLeft: number;
    let drawRight: number;
    const parentBounds = n.parent ? bounds.get(n.parent.id) : undefined;
    if (!parentBounds) {
      drawLeft = rawLeft;
      drawRight = Math.max(rawLeft + minSlicePx, rawRight);
    } else {
      const pLeft = parentBounds.drawLeft;
      const pRight = parentBounds.drawRight;
      const pW = pRight - pLeft;
      if (pW <= minSlicePx) {
        drawLeft = pLeft;
        drawRight = pRight;
      } else {
        drawLeft = Math.max(pLeft, Math.min(pRight - minSlicePx, rawLeft));
        drawRight = Math.min(pRight, Math.max(drawLeft + minSlicePx, rawRight));
      }
    }
    bounds.set(n.id, {drawLeft, drawRight});
  }
  return bounds;
}

// Perfetto timeline WASD parameters (mirrored from wasd_navigation_handler.ts)
const INITIAL_PAN_STEP_PX = 50;
const INITIAL_ZOOM_STEP = 0.1;
const SNAP_FACTOR = 0.4;
const ACCELERATION_PER_MS = 1 / 50;
const KEYBOARD_PAN_PX_PER_FRAME = 8;
const ZOOM_RATIO_PER_FRAME = 0.008;
const ANIMATION_DURATION_MS = 180;

const TICK_PATTERN = [1, 2, 5];

/**
 * Truncates long qualified Kotlin/Compose names by dropping leading package
 * segments before clipping with `cropText`, preserving readability at narrow widths.
 */
export function fitFlameLabel(
  label: string,
  availPx: number,
  charWidthPx: number,
): string {
  if (availPx <= 10) return '';
  const match = label.match(/^(.*?)(\s\(.*\))$/);
  const name = match ? match[1]! : label;
  const tail = match ? match[2]! : '';
  const parts = name.split('.');
  for (let keep = parts.length; keep >= 1; keep--) {
    const cand = parts.slice(parts.length - keep).join('.') + tail;
    if (cand.length * charWidthPx <= availPx) return cand;
  }
  const bare = parts[parts.length - 1] ?? name;
  return cropText(bare, charWidthPx, availPx);
}

function badgeLabel(badge: ProfilerTreeNode['badge']): string | undefined {
  return badge;
}

function badgeColors(badge: ProfilerTreeNode['badge']): {
  bg: string;
  border: string;
  fg: string;
} {
  switch (badge) {
    case 'ADDED':
    case 'NEW NODE':
      return {bg: '#eaffef', border: '#0d7a2b', fg: '#0d7a2b'};
    case 'SKIPPED':
    case 'CACHED':
      return {bg: '#f4f4f4', border: '#7a7a7a', fg: '#555555'};
    case 'INVALIDATED':
    case 'REMEASURE':
    case 'RELAYOUT':
    case 'REDRAW':
      return {bg: '#e8f0fe', border: '#1a73e8', fg: '#1558d6'};
    case 'PAUSED':
      return {bg: '#eceff1', border: '#546e7a', fg: '#37474f'};
    default:
      return {bg: '#ffffff', border: '#444444', fg: '#444444'};
  }
}

function getTickStepNs(visibleDurNs: number, maxMajorTicks: number): number {
  const minStep = Math.max(1, visibleDurNs / Math.max(1, maxMajorTicks));
  let mag = 1;
  while (mag * 10 <= minStep) mag *= 10;
  for (let exp = mag; ; exp *= 10) {
    for (const mVal of TICK_PATTERN) {
      const step = exp * mVal;
      if (step >= minStep) {
        return step;
      }
    }
  }
}

function formatRelativeTickLabel(offsetNs: number, stepNs: number): string {
  if (Math.abs(offsetNs) < 0.5) return '0';
  const sign = offsetNs < 0 ? '-' : '+';
  const absNs = Math.abs(offsetNs);
  if (stepNs >= 1_000_000 || absNs >= 1_000_000) {
    const ms = absNs / 1_000_000;
    const decimals =
      stepNs >= 1_000_000
        ? 0
        : stepNs >= 100_000
          ? 1
          : stepNs >= 10_000
            ? 2
            : 3;
    return `${sign}${ms.toFixed(decimals)} ms`;
  }
  if (stepNs >= 1_000 || absNs >= 1_000) {
    const us = absNs / 1_000;
    const decimals = stepNs >= 1_000 ? 0 : stepNs >= 100 ? 1 : 2;
    return `${sign}${us.toFixed(decimals)} µs`;
  }
  return `${sign}${Math.round(absNs)} ns`;
}

function formatRelativeCursorTime(offsetNs: number): string {
  if (Math.abs(offsetNs) < 0.5) return '0 ns';
  const prefix = offsetNs >= 0 ? '+' : '-';
  const rounded = BigInt(Math.max(0, Math.round(Math.abs(offsetNs))));
  return `${prefix}${formatNs(rounded)}`;
}

function createHatchPattern(
  ctx: CanvasRenderingContext2D,
  bg: string,
  stripe: string,
): CanvasPattern | string {
  if (typeof document === 'undefined') return bg;
  const tile = document.createElement('canvas');
  tile.width = 10;
  tile.height = 10;
  const tctx = tile.getContext('2d');
  if (!tctx) return bg;
  tctx.fillStyle = bg;
  tctx.fillRect(0, 0, 10, 10);
  tctx.strokeStyle = stripe;
  tctx.lineWidth = 4;
  tctx.beginPath();
  tctx.moveTo(-2, 10);
  tctx.lineTo(10, -2);
  tctx.moveTo(0, 12);
  tctx.lineTo(12, 0);
  tctx.stroke();
  return ctx.createPattern(tile, 'repeat') ?? bg;
}

function createNestedHatchPattern(
  ctx: CanvasRenderingContext2D,
  bg: string,
  stripe: string,
): CanvasPattern | string {
  if (typeof document === 'undefined') return bg;
  const tile = document.createElement('canvas');
  tile.width = 8;
  tile.height = 8;
  const tctx = tile.getContext('2d');
  if (!tctx) return bg;
  tctx.fillStyle = bg;
  tctx.fillRect(0, 0, 8, 8);
  tctx.strokeStyle = stripe;
  tctx.lineWidth = 1.5;
  tctx.beginPath();
  tctx.moveTo(-1, 5);
  tctx.lineTo(5, -1);
  tctx.moveTo(3, 9);
  tctx.lineTo(9, 3);
  tctx.stroke();
  return ctx.createPattern(tile, 'repeat') ?? bg;
}

export class ComposeFlameChart implements m.ClassComponent<ComposeFlameChartAttrs> {
  private readonly trash = new DisposableStack();

  private fullStartTs = Time.fromRaw(0n);
  private fullEndTs = Time.fromRaw(1n);
  private fullSpan = new HighPrecisionTimeSpan(
    new HighPrecisionTime(Time.fromRaw(0n)),
    1,
  );
  private visibleSpan = new HighPrecisionTimeSpan(
    new HighPrecisionTime(Time.fromRaw(0n)),
    1,
  );
  private targetSpan?: HighPrecisionTimeSpan;
  private animStartSpan?: HighPrecisionTimeSpan;
  private animStartTimeMs = 0;
  private animRafId?: number;

  private lastTreeRef?: ProfilerTreeResult;
  private lastFocusRequestSeq?: number;
  private latestAttrs?: ComposeFlameChartAttrs;
  private nodesByDepth = new Map<number, ProfilerTreeNode[]>();

  private cachedBoundsTree?: ProfilerTreeResult;
  private cachedBoundsVisStartKey?: string;
  private cachedBoundsVisDur?: number;
  private cachedBoundsWidth?: number;
  private cachedScreenBounds?: Map<string, NodeScreenBounds>;
  private cachedRingPixelBounds?: Map<string, {left: number; right: number}>;

  private paneEl?: HTMLElement;
  private viewportEl?: HTMLElement;
  private rulerCanvasEl?: HTMLCanvasElement;
  private clockCanvasEl?: HTMLCanvasElement;
  private scrollEl?: HTMLElement;
  private canvasApi?: VirtualOverlayCanvasApi;
  private zonedInteraction?: ZonedInteractionHandler;
  private resizeObserver?: ResizeObserver;

  private viewportWidth = 880;
  private isPointerInside = false;
  private hasFocusWithin = false;

  private hoverNode?: ProfilerTreeNode;
  private hoverRulerOffsetNs?: number;
  private hoverScrollX?: number;
  private tooltip?: TooltipState;

  private lastClockTreeRef?: ProfilerTreeResult;
  private lastClockSpansRef?: ReadonlyArray<ComposeClockStateSpan>;
  private lastClockSubtractOverhead?: boolean;
  private alignedClockSpans: AlignedClockStateSpan[] = [];
  private clockRunningTotalNs = 0n;
  private clockPausedTotalNs = 0n;
  private hoverClockHit?: ClockHitResult;
  private clockTooltip?: ClockTooltipState;

  private brushStartHp?: HighPrecisionTime;
  private brushEndHp?: HighPrecisionTime;
  private panDragScale?: TimeScale;
  private dragDidMove = false;

  private readonly keysDown = new Set<string>();
  private keyRafId?: number;
  private lastKeyFrameMs = 0;
  private panVelocityPx = 0;
  private zoomVelocity = 0;

  private hatchSkipped?: CanvasPattern | string;
  private hatchSkippedDim?: CanvasPattern | string;
  private hatchBoundary?: CanvasPattern | string;
  private hatchNestedRecompose?: CanvasPattern | string;
  private hatchNestedRecomposeHover?: CanvasPattern | string;
  private hatchNestedApply?: CanvasPattern | string;
  private hatchNestedApplyHover?: CanvasPattern | string;
  private hatchNestedUi?: CanvasPattern | string;
  private hatchNestedUiHover?: CanvasPattern | string;
  private hasNestedRecompose = false;
  private hasNestedApply = false;
  private hasNestedUi = false;

  private syncTree(tree: ProfilerTreeResult): void {
    this.lastTreeRef = tree;
    this.fullStartTs = Time.fromRaw(tree.boundsStartTs);
    const durNs = tree.boundsDurNs > 0n ? tree.boundsDurNs : 1n;
    this.fullEndTs = Time.fromRaw(tree.boundsStartTs + durNs);
    this.fullSpan = HighPrecisionTimeSpan.fromTime(
      this.fullStartTs,
      this.fullEndTs,
    );
    this.cancelAnimations();
    this.visibleSpan = this.fullSpan;
    this.targetSpan = undefined;
    this.brushStartHp = undefined;
    this.brushEndHp = undefined;
    this.hoverNode = undefined;
    this.tooltip = undefined;
    this.hoverClockHit = undefined;
    this.clockTooltip = undefined;
    this.cachedScreenBounds = undefined;
    this.cachedRingPixelBounds = undefined;
    this.cachedBoundsTree = undefined;

    this.nodesByDepth.clear();
    this.hasNestedRecompose = false;
    this.hasNestedApply = false;
    this.hasNestedUi = false;
    for (const node of tree.allNodes) {
      let arr = this.nodesByDepth.get(node.depth);
      if (!arr) {
        arr = [];
        this.nodesByDepth.set(node.depth, arr);
      }
      arr.push(node);
      if (node.nestedPass !== undefined) {
        if (isRecomposePass(node.nestedPass.passKind)) {
          this.hasNestedRecompose = true;
        } else if (isApplyPass(node.nestedPass.passKind)) {
          this.hasNestedApply = true;
        } else {
          this.hasNestedUi = true;
        }
      }
    }
    if (this.scrollEl) {
      this.scrollEl.scrollTop = 0;
    }
    if (typeof requestAnimationFrame !== 'undefined') {
      requestAnimationFrame(() => {
        if (this.viewportEl) {
          this.updateZones();
          this.redrawAll();
        }
      });
    }
  }

  private minZoomNs(): number {
    return Math.min(MIN_ZOOM_DURATION_NS, Math.max(1, this.fullSpan.duration));
  }

  private clampSpan(span: HighPrecisionTimeSpan): HighPrecisionTimeSpan {
    return span
      .clampDuration(this.minZoomNs())
      .fitWithin(this.fullStartTs, this.fullEndTs);
  }

  private setVisibleSpanImmediate(span: HighPrecisionTimeSpan): void {
    this.cancelSmoothAnimation();
    this.hoverClockHit = undefined;
    this.clockTooltip = undefined;
    this.visibleSpan = this.clampSpan(span);
    this.targetSpan = this.visibleSpan;
    this.redrawAll();
    this.syncZoneCursor();
  }

  private animateToSpan(target: HighPrecisionTimeSpan): void {
    const clamped = this.clampSpan(target);
    this.cancelSmoothAnimation();
    this.hoverClockHit = undefined;
    this.clockTooltip = undefined;
    this.animStartSpan = this.visibleSpan;
    this.targetSpan = clamped;
    this.animStartTimeMs = performance.now();

    const step = (now: number) => {
      if (!this.animStartSpan || !this.targetSpan) return;
      const t = Math.min(
        1,
        (now - this.animStartTimeMs) / ANIMATION_DURATION_MS,
      );
      const ease = 1 - Math.pow(1 - t, 3);
      const startDelta = this.targetSpan.start
        .sub(this.animStartSpan.start)
        .toNumber();
      const curStart = this.animStartSpan.start.addNumber(startDelta * ease);
      const durNs =
        this.animStartSpan.duration +
        (this.targetSpan.duration - this.animStartSpan.duration) * ease;
      this.visibleSpan = this.clampSpan(
        new HighPrecisionTimeSpan(curStart, durNs),
      );
      this.redrawAll();
      if (t < 1) {
        this.animRafId = requestAnimationFrame(step);
      } else {
        this.visibleSpan = this.targetSpan;
        this.animRafId = undefined;
        this.animStartSpan = undefined;
        this.redrawAll();
        m.redraw();
      }
    };
    this.animRafId = requestAnimationFrame(step);
  }

  private cancelSmoothAnimation(): void {
    if (this.animRafId !== undefined) {
      cancelAnimationFrame(this.animRafId);
      this.animRafId = undefined;
    }
    this.animStartSpan = undefined;
  }

  private cancelAnimations(): void {
    this.cancelSmoothAnimation();
    if (this.keyRafId !== undefined) {
      cancelAnimationFrame(this.keyRafId);
      this.keyRafId = undefined;
    }
    this.keysDown.clear();
    this.panVelocityPx = 0;
    this.zoomVelocity = 0;
  }

  private isZoomed(): boolean {
    return (
      this.visibleSpan.duration < this.fullSpan.duration * 0.999 ||
      Math.abs(this.visibleSpan.start.sub(this.fullSpan.start).toNumber()) > 0.5
    );
  }

  private resetZoom(animate = false): void {
    if (animate) {
      this.animateToSpan(this.fullSpan);
    } else {
      this.setVisibleSpanImmediate(this.fullSpan);
      m.redraw();
    }
  }

  private focusNode(node: ProfilerTreeNode, animate = true): void {
    const nodeStart = this.fullSpan.start.addNumber(
      node.xStartNorm * this.fullSpan.duration,
    );
    const rawDur = Math.max(
      this.minZoomNs(),
      node.xWidthNorm * this.fullSpan.duration,
    );
    const pad = rawDur * 0.06;
    const span = new HighPrecisionTimeSpan(
      nodeStart.subNumber(pad),
      rawDur + pad * 2,
    );
    if (animate) {
      this.animateToSpan(span);
    } else {
      this.setVisibleSpanImmediate(span);
    }
  }

  private bringNodeIntoView(
    node: ProfilerTreeNode,
    mode: 'scroll' | 'zoom',
  ): void {
    if (this.scrollEl) {
      const {topPad, rowPitch, sliceHeight} = this.rowGeometry();
      const yTop = topPad + node.depth * rowPitch;
      const yBottom = yTop + sliceHeight;
      const viewTop = this.scrollEl.scrollTop;
      const viewH = this.scrollEl.clientHeight;
      if (viewH > 0 && (yTop < viewTop + 4 || yBottom > viewTop + viewH - 4)) {
        this.scrollEl.scrollTop = Math.max(
          0,
          yTop - Math.max(8, (viewH - sliceHeight) * 0.5),
        );
      }
    }

    if (mode === 'zoom') {
      this.focusNode(node, true);
      return;
    }

    const nodeStart = this.fullSpan.start.addNumber(
      node.xStartNorm * this.fullSpan.duration,
    );
    const nodeDur = Math.max(1, node.xWidthNorm * this.fullSpan.duration);
    const nodeEnd = nodeStart.addNumber(nodeDur);
    const visStart = this.visibleSpan.start;
    const visEnd = this.visibleSpan.end;

    // Pan horizontally only if the node is outside the current visible span.
    const isOutside =
      nodeEnd.sub(visStart).toNumber() <= 0 ||
      visEnd.sub(nodeStart).toNumber() <= 0;
    if (isOutside) {
      const visDur = Math.max(this.minZoomNs(), this.visibleSpan.duration);
      const nodeMid = nodeStart.addNumber(nodeDur * 0.5);
      const target = new HighPrecisionTimeSpan(
        nodeMid.subNumber(visDur * 0.5),
        visDur,
      );
      this.animateToSpan(target);
    } else {
      this.redrawAll();
    }
  }

  private usableWidth(totalWidth = this.viewportWidth): number {
    return Math.max(40, totalWidth - PAD_X_PX * 2);
  }

  private makeTimeScale(totalWidth = this.viewportWidth): TimeScale {
    const right = Math.max(PAD_X_PX + 1, totalWidth - PAD_X_PX);
    return new TimeScale(this.visibleSpan, {left: PAD_X_PX, right});
  }

  private rowGeometry(): {
    topPad: number;
    rowPitch: number;
    sliceHeight: number;
    charWidth: number;
    bottomPad: number;
  } {
    const compact = this.latestAttrs?.compactRows ?? false;
    return {
      topPad: 6,
      rowPitch: compact ? 15 : 20,
      sliceHeight: compact ? 13 : 18,
      charWidth: compact ? 5.2 : 5.7,
      bottomPad: 18,
    };
  }

  private getScreenBounds(
    width: number,
    ts?: TimeScale,
  ): Map<string, NodeScreenBounds> {
    const tree = this.latestAttrs?.tree;
    if (!tree) return new Map();
    const visStartKey = `${this.visibleSpan.start.integral.toString()}:${this.visibleSpan.start.fractional}`;
    const visDur = this.visibleSpan.duration;
    if (
      this.cachedScreenBounds &&
      this.cachedRingPixelBounds &&
      this.cachedBoundsTree === tree &&
      this.cachedBoundsVisStartKey === visStartKey &&
      this.cachedBoundsVisDur === visDur &&
      this.cachedBoundsWidth === width
    ) {
      return this.cachedScreenBounds;
    }
    const bounds = computeFlameScreenBounds(
      tree,
      this.fullSpan.start,
      this.fullSpan.duration,
      ts ?? this.makeTimeScale(width),
    );
    const ringPixelBounds = new Map<string, {left: number; right: number}>();
    for (const n of tree.allNodes) {
      if (!n.cachedRingGroupId) continue;
      const b = bounds.get(n.id);
      if (!b) continue;
      const cur = ringPixelBounds.get(n.cachedRingGroupId);
      if (!cur) {
        ringPixelBounds.set(n.cachedRingGroupId, {
          left: b.drawLeft,
          right: b.drawRight,
        });
      } else {
        if (b.drawLeft < cur.left) cur.left = b.drawLeft;
        if (b.drawRight > cur.right) cur.right = b.drawRight;
      }
    }
    this.cachedBoundsTree = tree;
    this.cachedBoundsVisStartKey = visStartKey;
    this.cachedBoundsVisDur = visDur;
    this.cachedBoundsWidth = width;
    this.cachedScreenBounds = bounds;
    this.cachedRingPixelBounds = ringPixelBounds;
    return bounds;
  }

  private hitTestNode(
    viewportX: number,
    canvasBodyY: number,
  ): ProfilerTreeNode | undefined {
    const {topPad, rowPitch, sliceHeight} = this.rowGeometry();
    const scrollTop = this.scrollEl?.scrollTop ?? 0;
    const virtualY = canvasBodyY + scrollTop;
    const relY = virtualY - topPad;
    if (relY < 0) return undefined;
    const depth = Math.floor(relY / rowPitch);
    const inRowY = relY - depth * rowPitch;
    if (inRowY > sliceHeight) return undefined;

    const nodes = this.nodesByDepth.get(depth);
    if (!nodes || nodes.length === 0 || !this.latestAttrs) return undefined;
    const width = this.scrollClientWidth();
    const screenBounds = this.getScreenBounds(width);

    let best: ProfilerTreeNode | undefined;
    let bestWidth = Infinity;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i]!;
      const nb = screenBounds.get(n.id);
      if (!nb) continue;
      const w = nb.drawRight - nb.drawLeft;
      const pad = w < 4 ? (4 - w) * 0.5 : 0;
      if (viewportX >= nb.drawLeft - pad && viewportX <= nb.drawRight + pad) {
        if (w < bestWidth) {
          best = n;
          bestWidth = w;
        }
      }
    }
    return best;
  }

  private syncClockSpans(attrs: ComposeFlameChartAttrs): void {
    if (
      this.lastClockTreeRef === attrs.tree &&
      this.lastClockSpansRef === attrs.clockSpans &&
      this.lastClockSubtractOverhead === attrs.subtractOverhead
    ) {
      return;
    }
    this.lastClockTreeRef = attrs.tree;
    this.lastClockSpansRef = attrs.clockSpans;
    this.lastClockSubtractOverhead = attrs.subtractOverhead;
    this.hoverClockHit = undefined;
    this.clockTooltip = undefined;

    if (
      attrs.subtractOverhead ||
      !attrs.clockSpans ||
      attrs.clockSpans.length === 0
    ) {
      this.alignedClockSpans = [];
      this.clockRunningTotalNs = 0n;
      this.clockPausedTotalNs = 0n;
      return;
    }

    const aligned = alignClockSpansToTree(attrs.clockSpans, attrs.tree);
    this.alignedClockSpans = aligned;
    let running = 0n;
    let paused = 0n;
    for (const s of aligned) {
      if (s.state === 'Running') {
        running += s.durNs;
      } else {
        paused += s.durNs;
      }
    }
    this.clockRunningTotalNs = running;
    this.clockPausedTotalNs = paused;
  }

  private isClockStripVisible(): boolean {
    return (
      !this.latestAttrs?.subtractOverhead && this.alignedClockSpans.length > 0
    );
  }

  private headerOffsetPx(): number {
    return (
      RULER_HEIGHT_PX + (this.isClockStripVisible() ? CLOCK_STRIP_HEIGHT_PX : 0)
    );
  }

  private scrollClientWidth(): number {
    if (this.scrollEl && this.scrollEl.clientWidth > 0) {
      return this.scrollEl.clientWidth;
    }
    return this.viewportWidth;
  }

  private redrawAll(): void {
    this.syncPaneDataset();
    this.drawRuler();
    this.drawClockStrip();
    this.canvasApi?.redrawCanvas();
  }

  private syncPaneDataset(): void {
    if (!this.paneEl) return;
    const viewOffset = Math.max(
      0,
      Math.round(this.visibleSpan.start.sub(this.fullSpan.start).toNumber()),
    );
    this.paneEl.dataset.viewStartNs = String(viewOffset);
    this.paneEl.dataset.viewDurNs = String(
      Math.round(this.visibleSpan.duration),
    );
    this.paneEl.dataset.fullDurNs = String(Math.round(this.fullSpan.duration));
    this.paneEl.dataset.zoomed = this.isZoomed() ? '1' : '0';
  }

  private computeTicks(width: number): {ticks: TickInfo[]; stepNs: number} {
    const usableW = this.usableWidth(width);
    const maxMajor = Math.max(2, Math.floor(usableW / MIN_PX_PER_TICK_STEP));
    const stepNs = getTickStepNs(
      Math.max(1, this.visibleSpan.duration),
      maxMajor,
    );
    const visStartOffset = this.visibleSpan.start
      .sub(this.fullSpan.start)
      .toNumber();
    const visEndOffset = this.visibleSpan.end
      .sub(this.fullSpan.start)
      .toNumber();
    const minorStepNs = stepNs / 5;
    const firstTick = Math.floor(visStartOffset / minorStepNs) * minorStepNs;
    const ts = this.makeTimeScale(width);

    const ticks: TickInfo[] = [];
    for (
      let off = firstTick;
      off <= visEndOffset + minorStepNs * 0.5;
      off += minorStepNs
    ) {
      const k = Math.round(off / minorStepNs);
      const isMajor = k % 5 === 0;
      const tHp = this.fullSpan.start.addNumber(off);
      const x = ts.hpTimeToPx(tHp);
      if (x >= PAD_X_PX - 1 && x <= width - PAD_X_PX + 1) {
        ticks.push({offsetNs: off, x, isMajor});
      }
    }
    return {ticks, stepNs};
  }

  private drawRuler(): void {
    const canvas = this.rulerCanvasEl;
    if (!canvas) return;
    const width = this.scrollClientWidth();
    if (width <= 0) return;

    const dpr =
      (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1;
    const style = canvas.style as CSSStyleDeclaration | undefined;
    if (style !== undefined) {
      style.width = `${width}px`;
    }
    const targetW = Math.max(1, Math.round(width * dpr));
    const targetH = Math.round(RULER_HEIGHT_PX * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, RULER_HEIGHT_PX);

    ctx.fillStyle = '#fafafa';
    ctx.fillRect(0, 0, width, RULER_HEIGHT_PX);

    // Brush range highlight in ruler
    const ts = this.makeTimeScale(width);
    if (this.brushStartHp && this.brushEndHp) {
      const bx0 = ts.hpTimeToPx(this.brushStartHp);
      const bx1 = ts.hpTimeToPx(this.brushEndHp);
      const left = Math.min(bx0, bx1);
      const right = Math.max(bx0, bx1);
      ctx.fillStyle = 'rgba(26, 115, 232, 0.18)';
      ctx.fillRect(left, 0, Math.max(1, right - left), RULER_HEIGHT_PX);
      ctx.strokeStyle = '#1a73e8';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(left + 0.5, 0);
      ctx.lineTo(left + 0.5, RULER_HEIGHT_PX);
      ctx.moveTo(right + 0.5, 0);
      ctx.lineTo(right + 0.5, RULER_HEIGHT_PX);
      ctx.stroke();
    }

    const {ticks, stepNs} = this.computeTicks(width);
    ctx.font = '10px Inter, Roboto, -apple-system, sans-serif';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';

    let lastLabelRight = -100;
    for (const tick of ticks) {
      const px = Math.round(tick.x) + 0.5;
      ctx.strokeStyle = tick.isMajor ? '#9aa0a6' : '#d2d6da';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, tick.isMajor ? 4 : RULER_HEIGHT_PX - 5);
      ctx.lineTo(px, RULER_HEIGHT_PX);
      ctx.stroke();

      if (tick.isMajor && tick.x + 3 > lastLabelRight) {
        const label = formatRelativeTickLabel(tick.offsetNs, stepNs);
        const textW = ctx.measureText(label).width;
        if (tick.x + 4 + textW <= width - 4) {
          ctx.fillStyle = '#5f6368';
          ctx.fillText(label, tick.x + 4, 3);
          lastLabelRight = tick.x + 4 + textW + 8;
        }
      }
    }

    if (this.hoverRulerOffsetNs !== undefined) {
      const hx = ts.hpTimeToPx(
        this.fullSpan.start.addNumber(this.hoverRulerOffsetNs),
      );
      if (hx >= PAD_X_PX && hx <= width - PAD_X_PX) {
        ctx.strokeStyle = '#1a73e8';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(hx) + 0.5, 0);
        ctx.lineTo(Math.round(hx) + 0.5, RULER_HEIGHT_PX);
        ctx.stroke();
      }
    }

    ctx.strokeStyle = '#dadce0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, RULER_HEIGHT_PX - 0.5);
    ctx.lineTo(width, RULER_HEIGHT_PX - 0.5);
    ctx.stroke();
    ctx.restore();
  }

  private drawClockStrip(): void {
    const canvas = this.clockCanvasEl;
    if (!canvas || !this.isClockStripVisible()) return;
    const width = this.scrollClientWidth();
    if (width <= 0) return;

    const dpr =
      (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1;
    const style = canvas.style as CSSStyleDeclaration | undefined;
    if (style !== undefined) {
      style.width = `${width}px`;
    }
    const targetW = Math.max(1, Math.round(width * dpr));
    const targetH = Math.round(CLOCK_STRIP_HEIGHT_PX * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, CLOCK_STRIP_HEIGHT_PX);

    ctx.fillStyle = '#f8f9fa';
    ctx.fillRect(0, 0, width, CLOCK_STRIP_HEIGHT_PX);

    const {ticks} = this.computeTicks(width);
    ctx.strokeStyle = '#eceff1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const tick of ticks) {
      if (!tick.isMajor) continue;
      const px = Math.round(tick.x) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, CLOCK_STRIP_HEIGHT_PX - 1);
    }
    ctx.stroke();

    const ts = this.makeTimeScale(width);
    const spans = this.alignedClockSpans;
    const barY = 2;
    const barH = CLOCK_STRIP_HEIGHT_PX - 5;

    const visStartHp = ts.pxToHpTime(0);
    const visEndHp = ts.pxToHpTime(width);
    const visStartNs = visStartHp.integral;
    const visEndNs = visEndHp.integral + (visEndHp.fractional > 0 ? 1n : 0n);

    let lo = 0;
    let hi = spans.length - 1;
    let startIdx = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (spans[mid]!.startNs <= visStartNs) {
        startIdx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    const maxCol = Math.max(0, Math.ceil(width) - 1);
    const runningPx = new Float32Array(maxCol + 1);
    const pausedPx = new Float32Array(maxCol + 1);
    let hasSubPixel = false;

    const accumulateEdge = (
      edgeStart: number,
      edgeEnd: number,
      state: ComposeClockState,
    ) => {
      const cx0 = Math.max(0, edgeStart);
      const cx1 = Math.min(maxCol + 1, edgeEnd);
      if (cx1 <= cx0) return;
      hasSubPixel = true;
      const colEnd = Math.min(maxCol, Math.floor(cx1));
      for (let col = Math.floor(cx0); col <= colEnd; col++) {
        const frac = Math.min(cx1, col + 1) - Math.max(cx0, col);
        if (frac > 0) {
          if (state === 'Running') {
            runningPx[col] = (runningPx[col] ?? 0) + frac;
          } else {
            pausedPx[col] = (pausedPx[col] ?? 0) + frac;
          }
        }
      }
    };

    const wideDecorations: Array<{
      drawX: number;
      drawW: number;
      state: ComposeClockState;
      isHover: boolean;
    }> = [];
    let hoveredSubPixelBox: {x: number; w: number} | undefined;

    for (let i = startIdx; i < spans.length; i++) {
      const span = spans[i]!;
      if (span.startNs >= visEndNs) break;
      if (span.endNs <= visStartNs) continue;

      const x0 = ts.timeToPx(Time.fromRaw(span.startNs));
      const x1 = ts.timeToPx(Time.fromRaw(span.endNs));
      if (x1 <= 0 || x0 >= width) continue;

      const drawX = Math.max(0, x0);
      const drawRight = Math.min(width, x1);
      const drawW = drawRight - drawX;
      if (drawW <= 0) continue;

      const isHover = this.hoverClockHit?.span === span;
      const spanW = x1 - x0;

      if (spanW >= 1.0) {
        const interiorStart = Math.ceil(drawX);
        const interiorEnd = Math.floor(drawRight);
        if (interiorEnd > interiorStart) {
          ctx.fillStyle =
            span.state === 'Running'
              ? isHover
                ? CLOCK_RUNNING_HOVER_FILL
                : CLOCK_RUNNING_FILL
              : isHover
                ? CLOCK_PAUSED_HOVER_FILL
                : CLOCK_PAUSED_FILL;
          ctx.fillRect(interiorStart, barY, interiorEnd - interiorStart, barH);
          if (interiorStart > drawX) {
            accumulateEdge(
              drawX,
              Math.min(drawRight, interiorStart),
              span.state,
            );
          }
          if (drawRight > interiorEnd) {
            accumulateEdge(Math.max(drawX, interiorEnd), drawRight, span.state);
          }
          wideDecorations.push({
            drawX,
            drawW,
            state: span.state,
            isHover,
          });
        } else {
          accumulateEdge(drawX, drawRight, span.state);
          if (isHover) {
            hoveredSubPixelBox = {
              x: Math.max(0, Math.floor(x0)),
              w: Math.max(2, Math.ceil(drawW)),
            };
          }
        }
      } else {
        accumulateEdge(drawX, drawRight, span.state);
        if (isHover) {
          hoveredSubPixelBox = {
            x: Math.max(0, Math.floor(x0)),
            w: Math.max(2, Math.ceil(drawW)),
          };
        }
      }
    }

    if (hasSubPixel) {
      for (let col = 0; col <= maxCol; col++) {
        const r = runningPx[col]!;
        const p = pausedPx[col]!;
        const total = r + p;
        if (total <= 0) continue;
        if (p === 0) {
          ctx.fillStyle = CLOCK_RUNNING_FILL;
          ctx.fillRect(col, barY, 1, barH);
        } else if (r === 0) {
          ctx.fillStyle = CLOCK_PAUSED_FILL;
          ctx.fillRect(col, barY, 1, barH);
        } else {
          const pausedH = Math.max(
            1,
            Math.min(barH - 1, Math.round((p / total) * barH)),
          );
          ctx.fillStyle = CLOCK_PAUSED_FILL;
          ctx.fillRect(col, barY, 1, pausedH);
          ctx.fillStyle = CLOCK_RUNNING_FILL;
          ctx.fillRect(col, barY + pausedH, 1, barH - pausedH);
        }
      }
    }

    ctx.font = '10px Inter, Roboto, -apple-system, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    for (const dec of wideDecorations) {
      if (dec.drawW >= 4) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.fillRect(dec.drawX + dec.drawW - 1, barY, 1, barH);
      }
      if (
        dec.drawW >= 44 &&
        ctx.measureText(dec.state).width <= dec.drawW - 8
      ) {
        ctx.fillStyle = dec.state === 'Running' ? '#0d5223' : '#5c0f0b';
        ctx.fillText(
          dec.state,
          dec.drawX + dec.drawW * 0.5,
          barY + barH * 0.5 + 0.5,
        );
      }
      if (dec.isHover) {
        ctx.strokeStyle = '#202124';
        ctx.lineWidth = 1;
        ctx.strokeRect(
          dec.drawX + 0.5,
          barY + 0.5,
          Math.max(1, dec.drawW - 1),
          barH - 1,
        );
      }
    }

    if (hoveredSubPixelBox !== undefined) {
      ctx.strokeStyle = '#202124';
      ctx.lineWidth = 1;
      ctx.strokeRect(
        hoveredSubPixelBox.x + 0.5,
        barY + 0.5,
        Math.max(1, hoveredSubPixelBox.w - 1),
        barH - 1,
      );
    }

    if (this.brushStartHp && this.brushEndHp) {
      const bx0 = ts.hpTimeToPx(this.brushStartHp);
      const bx1 = ts.hpTimeToPx(this.brushEndHp);
      const left = Math.min(bx0, bx1);
      const right = Math.max(bx0, bx1);
      ctx.fillStyle = 'rgba(26, 115, 232, 0.18)';
      ctx.fillRect(left, 0, Math.max(1, right - left), CLOCK_STRIP_HEIGHT_PX);
      ctx.strokeStyle = '#1a73e8';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(left + 0.5, 0);
      ctx.lineTo(left + 0.5, CLOCK_STRIP_HEIGHT_PX);
      ctx.moveTo(right + 0.5, 0);
      ctx.lineTo(right + 0.5, CLOCK_STRIP_HEIGHT_PX);
      ctx.stroke();
    }

    if (this.hoverRulerOffsetNs !== undefined) {
      const hx = ts.hpTimeToPx(
        this.fullSpan.start.addNumber(this.hoverRulerOffsetNs),
      );
      if (hx >= PAD_X_PX && hx <= width - PAD_X_PX) {
        ctx.strokeStyle = '#1a73e8';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(hx) + 0.5, 0);
        ctx.lineTo(Math.round(hx) + 0.5, CLOCK_STRIP_HEIGHT_PX);
        ctx.stroke();
      }
    }

    ctx.strokeStyle = '#dadce0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, CLOCK_STRIP_HEIGHT_PX - 0.5);
    ctx.lineTo(width, CLOCK_STRIP_HEIGHT_PX - 0.5);
    ctx.stroke();
    ctx.restore();
  }

  private drawFlameCanvas(drawCtx: VirtualOverlayCanvasDrawContext): void {
    const attrs = this.latestAttrs;
    if (!attrs) return;
    const {ctx, virtualCanvasSize, viewportRect, canvasRect} = drawCtx;
    const {tree, subview, selectedNodeId, selectedWriteKey, searchQuery} =
      attrs;

    const width = virtualCanvasSize.width;
    if (width <= 0) return;

    if (this.hatchSkipped === undefined) {
      this.hatchSkipped = createHatchPattern(ctx, '#cfcfcf', '#b4b4b4');
    }
    if (this.hatchSkippedDim === undefined) {
      this.hatchSkippedDim = createHatchPattern(ctx, '#ededed', '#e3e3e3');
    }
    if (this.hatchBoundary === undefined) {
      this.hatchBoundary = createHatchPattern(ctx, '#ededed', '#e3e3e3');
    }
    if (this.hatchNestedRecompose === undefined) {
      this.hatchNestedRecompose = createNestedHatchPattern(
        ctx,
        NESTED_RECOMPOSE_FILL,
        'rgba(103, 58, 183, 0.10)',
      );
      this.hatchNestedRecomposeHover = createNestedHatchPattern(
        ctx,
        NESTED_RECOMPOSE_HOVER_FILL,
        'rgba(103, 58, 183, 0.14)',
      );
      this.hatchNestedApply = createNestedHatchPattern(
        ctx,
        NESTED_APPLY_FILL,
        'rgba(0, 121, 107, 0.10)',
      );
      this.hatchNestedApplyHover = createNestedHatchPattern(
        ctx,
        NESTED_APPLY_HOVER_FILL,
        'rgba(0, 121, 107, 0.14)',
      );
      this.hatchNestedUi = createNestedHatchPattern(
        ctx,
        NESTED_UI_FILL,
        'rgba(26, 115, 232, 0.10)',
      );
      this.hatchNestedUiHover = createNestedHatchPattern(
        ctx,
        NESTED_UI_HOVER_FILL,
        'rgba(26, 115, 232, 0.14)',
      );
    }

    const ts = this.makeTimeScale(width);
    const drawTop = Math.max(0, canvasRect.top);
    const drawBottom = Math.max(canvasRect.bottom, viewportRect.bottom);

    // 1. Subtle vertical gridlines matching top ruler major ticks
    const {ticks} = this.computeTicks(width);
    ctx.save();
    ctx.strokeStyle = '#eeeeee';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const tick of ticks) {
      if (!tick.isMajor) continue;
      const px = Math.round(tick.x) + 0.5;
      ctx.moveTo(px, drawTop);
      ctx.lineTo(px, drawBottom);
    }
    ctx.stroke();
    ctx.restore();

    // 2. Determine active write / search filtering
    const isWriteAttributionView =
      subview === 'invalidating_writes' || subview === 'ui_requests';
    const selectedWrite =
      isWriteAttributionView &&
      selectedWriteKey !== undefined &&
      selectedWriteKey.length > 0
        ? tree.writes.find((w) => w.writeKey === selectedWriteKey)
        : undefined;
    const activeRingIds = new Set<string>();
    if (selectedWrite !== undefined) {
      for (const bid of selectedWrite.boundaryNodeIds) {
        const bNode = tree.nodeById.get(bid);
        if (bNode?.cachedRingGroupId !== undefined) {
          activeRingIds.add(bNode.cachedRingGroupId);
        }
      }
    }
    const qLower = searchQuery.trim().toLowerCase();

    const {topPad, rowPitch, sliceHeight, charWidth} = this.rowGeometry();
    const minDepthVisible = Math.max(
      0,
      Math.floor((drawTop - topPad - sliceHeight) / rowPitch),
    );
    const maxDepthVisible = Math.min(
      tree.maxDepth,
      Math.floor((drawBottom - topPad) / rowPitch),
    );

    const fontSize = attrs.compactRows ? 10 : 11;
    const badgeFontSize = attrs.compactRows ? 8 : 9;
    const labelFont = `${fontSize}px Inter, Roboto, -apple-system, sans-serif`;
    const nestedLabelFont = `600 ${fontSize}px Inter, Roboto, -apple-system, sans-serif`;
    const badgeFont = `600 ${badgeFontSize}px Inter, Roboto, -apple-system, sans-serif`;
    ctx.font = labelFont;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    const screenBounds = this.getScreenBounds(width, ts);
    const ringPixelBounds =
      this.cachedRingPixelBounds ??
      new Map<string, {left: number; right: number}>();

    // 3. Draw visible rows across VirtualOverlayCanvas canvasRect (including overdraw)
    for (let depth = minDepthVisible; depth <= maxDepthVisible; depth++) {
      const rowNodes = this.nodesByDepth.get(depth);
      if (!rowNodes) continue;
      const y = topPad + depth * rowPitch;

      for (const n of rowNodes) {
        const nb = screenBounds.get(n.id);
        if (!nb) continue;
        const x0 = nb.drawLeft;
        const x1 = nb.drawRight;
        if (x1 < 0 || x0 > width) continue;

        const drawX = Math.max(-1, x0);
        const drawRight = Math.min(width + 1, x1);
        const rawW = x1 - x0;
        const drawW = drawRight - drawX;
        if (drawW <= 0) continue;

        const isSel = selectedNodeId === n.id;
        const isHover = this.hoverNode === n;
        const isSkipped =
          n.groupStatus === 'GROUP_STATUS_SKIPPED' ||
          n.groupStatus === 'GROUP_STATUS_CONDITIONALLY_SKIPPED' ||
          n.uiStatus === 'UI_NODE_STATUS_CACHED';
        const isAdded =
          n.groupStatus === 'GROUP_STATUS_ADDED' ||
          n.uiStatus === 'UI_NODE_STATUS_NEW_NODE';
        const isPaused = n.groupStatus === 'GROUP_STATUS_PAUSED';
        const isInval =
          n.groupStatus === 'GROUP_STATUS_INVALIDATED' ||
          n.uiStatus === 'UI_NODE_STATUS_INVALIDATED' ||
          n.isInvalidationRoot;

        let dimmed = false;
        if (qLower.length > 0) {
          const hay =
            `${n.label} ${n.sourceLocation ?? ''} ${n.nestedPass?.name ?? ''} ${n.nestedPass?.atraceName ?? ''}`.toLowerCase();
          if (!hay.includes(qLower)) dimmed = true;
        }
        let writeBoundaryHighlight = false;
        if (selectedWrite !== undefined) {
          if (n.isTerminationBoundary) {
            if (
              n.cachedRingGroupId !== undefined &&
              activeRingIds.has(n.cachedRingGroupId)
            ) {
              writeBoundaryHighlight = true;
            } else {
              dimmed = true;
            }
          } else if (n.nestedPass !== undefined) {
            let hasOwnedAncestor = false;
            let p = n.parent;
            while (p) {
              if (p.ownerWriteKeys.has(selectedWrite.writeKey)) {
                hasOwnedAncestor = true;
                break;
              }
              p = p.parent;
            }
            if (!hasOwnedAncestor) {
              dimmed = true;
            }
          } else if (!n.ownerWriteKeys.has(selectedWrite.writeKey)) {
            dimmed = true;
          }
        }

        let fill: CanvasPattern | string;
        let textColor = '#ffffff';
        let strokeColor: string | undefined;
        let strokeW = 1;
        let strokeDashed = false;

        if (n.nestedPass !== undefined) {
          const np = n.nestedPass;
          if (dimmed) {
            fill = '#eceff1';
            textColor = '#9aa0a6';
            strokeColor = '#b0bec5';
            strokeW = 1;
            strokeDashed = true;
          } else if (isRecomposePass(np.passKind)) {
            fill =
              (isHover
                ? this.hatchNestedRecomposeHover
                : this.hatchNestedRecompose) ??
              (isHover ? NESTED_RECOMPOSE_HOVER_FILL : NESTED_RECOMPOSE_FILL);
            textColor = '#4527a0';
            strokeColor = NESTED_RECOMPOSE_BORDER;
            strokeW = 1;
            strokeDashed = true;
          } else if (isApplyPass(np.passKind)) {
            fill =
              (isHover ? this.hatchNestedApplyHover : this.hatchNestedApply) ??
              (isHover ? NESTED_APPLY_HOVER_FILL : NESTED_APPLY_FILL);
            textColor = '#004d40';
            strokeColor = NESTED_APPLY_BORDER;
            strokeW = 1;
            strokeDashed = true;
          } else {
            fill =
              (isHover ? this.hatchNestedUiHover : this.hatchNestedUi) ??
              (isHover ? NESTED_UI_HOVER_FILL : NESTED_UI_FILL);
            textColor = '#1558d6';
            strokeColor = NESTED_UI_BORDER;
            strokeW = 1;
            strokeDashed = true;
          }
        } else if (writeBoundaryHighlight) {
          fill = this.hatchBoundary ?? '#ededed';
          textColor = '#5f6368';
          strokeColor = '#f9ab00';
          strokeW = 1.5;
        } else if (dimmed) {
          fill = isSkipped ? (this.hatchSkippedDim ?? '#ededed') : '#eceff1';
          textColor = '#9aa0a6';
        } else if (isSkipped) {
          fill = this.hatchSkipped ?? '#cfcfcf';
          textColor = '#3c4043';
        } else if (isAdded) {
          fill = '#23a13f';
          textColor = '#ffffff';
        } else if (isPaused) {
          fill = '#607d8b';
          textColor = '#ffffff';
        } else if (subview === 'apply_effects') {
          fill = applyOpColor(n.applyKind, n.isComposableFrame, isHover);
          textColor = '#ffffff';
        } else {
          const baseName = formatFlameBarLabel(n.label);
          const scheme = getColorForSlice(baseName, {
            stripTrailingDigits: true,
          });
          fill = isHover ? scheme.variant.cssString : scheme.base.cssString;
          textColor = (isHover ? scheme.textVariant : scheme.textBase)
            .cssString;
        }

        ctx.fillStyle =
          n.nestedPass !== undefined &&
          drawW < 4 &&
          !dimmed &&
          strokeColor !== undefined
            ? strokeColor
            : fill;
        ctx.fillRect(drawX, y, drawW, sliceHeight);

        if (isHover && !dimmed && n.nestedPass === undefined) {
          ctx.fillStyle = 'rgba(0, 0, 0, 0.08)';
          ctx.fillRect(drawX, y, drawW, sliceHeight);
        }

        // Crisp 1px inner right separator when slices touch horizontally
        if (drawW >= 4 && !strokeDashed) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
          ctx.fillRect(drawX + drawW - 1, y, 1, sliceHeight);
        }

        if (strokeColor !== undefined && drawW >= 4) {
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = strokeW;
          if (strokeDashed && typeof ctx.setLineDash === 'function') {
            ctx.setLineDash([4, 2]);
          }
          ctx.strokeRect(
            drawX + strokeW * 0.5,
            y + strokeW * 0.5,
            Math.max(1, drawW - strokeW),
            Math.max(1, sliceHeight - strokeW),
          );
          if (strokeDashed && typeof ctx.setLineDash === 'function') {
            ctx.setLineDash([]);
          }
        } else if (isInval && !dimmed && drawW >= 4) {
          ctx.strokeStyle = '#1a73e8';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(
            drawX + 0.75,
            y + 0.75,
            Math.max(1, drawW - 1.5),
            Math.max(1, sliceHeight - 1.5),
          );
        }

        if (isSel) {
          ctx.strokeStyle = '#1a73e8';
          ctx.lineWidth = 2;
          ctx.strokeRect(
            drawX + 1,
            y + 1,
            Math.max(1, drawW - 2),
            Math.max(1, sliceHeight - 2),
          );
          ctx.strokeStyle = '#202124';
          ctx.lineWidth = 1;
          ctx.strokeRect(drawX - 0.5, y - 0.5, drawW + 1, sliceHeight + 1);
        }

        // Label + right-aligned badge inside wide-enough slices
        if (drawW >= 18 && rawW >= 8) {
          let rightReserved = 4;
          const bText = badgeLabel(n.badge);
          if (
            bText !== undefined &&
            drawW >= 64 &&
            (n.cachedRingGroupId === undefined || !n.isComposableFrame)
          ) {
            ctx.font = badgeFont;
            const bMetrics = ctx.measureText(bText);
            const bPadX = 5;
            const bW = Math.ceil(bMetrics.width + bPadX * 2);
            const bH = attrs.compactRows ? 10 : 12;
            const bX = drawX + drawW - bW - 3;
            const bY = y + Math.floor((sliceHeight - bH) * 0.5);
            if (bX >= drawX + 24) {
              const bc = badgeColors(n.badge);
              ctx.fillStyle = bc.bg;
              ctx.beginPath();
              ctx.roundRect(bX, bY, bW, bH, bH / 2);
              ctx.fill();
              ctx.strokeStyle = bc.border;
              ctx.lineWidth = 1;
              ctx.stroke();
              ctx.fillStyle = bc.fg;
              ctx.fillText(bText, bX + bPadX, bY + bH / 2 + 0.5);
              rightReserved = bW + 8;
            }
            ctx.font = labelFont;
          }

          const availTextPx = drawW - 6 - rightReserved;
          if (availTextPx >= 10) {
            if (n.nestedPass !== undefined) {
              ctx.font = nestedLabelFont;
            }
            const baseName =
              n.nestedPass !== undefined
                ? `${n.label} ↗`
                : n.isComposableFrame
                  ? formatFlameBarLabel(n.label)
                  : subview === 'apply_effects'
                    ? formatApplyOpShortLabel(n.label)
                    : cleanUiSliceLabel(n.label);
            const durText =
              !dimmed && !isSkipped && n.adjustedDurNs > 0n
                ? ` (${formatNs(n.adjustedDurNs)})`
                : '';
            const fullCandidate = `${baseName}${durText}`;
            const fitted =
              fullCandidate.length * charWidth <= availTextPx
                ? fullCandidate
                : fitFlameLabel(baseName, availTextPx, charWidth);
            if (fitted.length > 0) {
              ctx.fillStyle = textColor;
              ctx.fillText(fitted, drawX + 4, y + sliceHeight / 2 + 0.5);
            }
            if (n.nestedPass !== undefined) {
              ctx.font = labelFont;
            }
          }
        }
      }
    }

    // 4. Unified amber cached rings around CACHED LayoutNodes + synthetic composable wrappers
    for (const ring of tree.cachedRings) {
      if (selectedWrite !== undefined && !activeRingIds.has(ring.id)) {
        continue;
      }
      const rb = ringPixelBounds.get(ring.id);
      const rx0 =
        rb?.left ??
        ts.hpTimeToPx(
          this.fullSpan.start.addNumber(
            ring.xStartNorm * this.fullSpan.duration,
          ),
        );
      const rx1 =
        rb?.right ??
        ts.hpTimeToPx(
          this.fullSpan.start.addNumber(
            (ring.xStartNorm + ring.xWidthNorm) * this.fullSpan.duration,
          ),
        );
      if (rx1 < 0 || rx0 > width) continue;
      const drawX = Math.max(0, rx0);
      const drawW = Math.max(2, Math.min(width, rx1) - drawX);
      const topY = topPad + ring.topDepth * rowPitch - 1;
      const height = Math.max(
        sliceHeight + 2,
        (ring.rowCount - 1) * rowPitch + sliceHeight + 2,
      );
      if (topY + height < drawTop || topY > drawBottom) {
        continue;
      }
      ctx.strokeStyle = '#f9ab00';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(
        drawX + 1,
        topY + 1,
        Math.max(1, drawW - 2),
        Math.max(1, height - 2),
        2,
      );
      ctx.stroke();
    }

    // 5. Clock span hover highlight band
    if (this.isClockStripVisible() && this.hoverClockHit !== undefined) {
      const span = this.hoverClockHit.span;
      const hx0 = ts.timeToPx(Time.fromRaw(span.startNs));
      const hx1 = ts.timeToPx(Time.fromRaw(span.endNs));
      if (hx1 >= 0 && hx0 <= width) {
        const left = Math.max(0, hx0);
        const right = Math.min(width, hx1);
        const bandW = right - left;
        const bandH = Math.max(0, drawBottom - drawTop);
        if (bandW < 2) {
          const lineX = Math.round(left) + 0.5;
          ctx.strokeStyle =
            span.state === 'Paused'
              ? 'rgba(217, 48, 37, 0.55)'
              : 'rgba(30, 142, 62, 0.45)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(lineX, drawTop);
          ctx.lineTo(lineX, drawBottom);
          ctx.stroke();
        } else {
          const snapLeft = Math.round(left) + 0.5;
          const snapRight = Math.round(right) + 0.5;
          ctx.fillStyle =
            span.state === 'Paused'
              ? 'rgba(217, 48, 37, 0.12)'
              : 'rgba(30, 142, 62, 0.10)';
          ctx.fillRect(left, drawTop, bandW, bandH);
          ctx.strokeStyle =
            span.state === 'Paused'
              ? 'rgba(217, 48, 37, 0.45)'
              : 'rgba(30, 142, 62, 0.35)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(snapLeft, drawTop);
          ctx.lineTo(snapLeft, drawBottom);
          ctx.moveTo(snapRight, drawTop);
          ctx.lineTo(snapRight, drawBottom);
          ctx.stroke();
        }
      }
    }

    // 6. Ruler brush highlight overlay across painted canvas height
    if (this.brushStartHp && this.brushEndHp) {
      const bx0 = ts.hpTimeToPx(this.brushStartHp);
      const bx1 = ts.hpTimeToPx(this.brushEndHp);
      const left = Math.min(bx0, bx1);
      const right = Math.max(bx0, bx1);
      ctx.fillStyle = 'rgba(26, 115, 232, 0.14)';
      ctx.fillRect(
        left,
        drawTop,
        Math.max(1, right - left),
        Math.max(0, drawBottom - drawTop),
      );
      ctx.strokeStyle = '#1a73e8';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(left + 0.5, drawTop);
      ctx.lineTo(left + 0.5, drawBottom);
      ctx.moveTo(right + 0.5, drawTop);
      ctx.lineTo(right + 0.5, drawBottom);
      ctx.stroke();
    }
  }

  private updateZones(): void {
    if (!this.zonedInteraction || !this.viewportEl) return;
    const width = this.scrollClientWidth();
    const headerOffset = this.headerOffsetPx();
    const height = Math.max(headerOffset + 20, this.viewportEl.clientHeight);
    const fullStart = this.fullStartTs;
    const fullEnd = this.fullEndTs;

    const panDrag: DragConfig = {
      cursorWhileDragging: 'grabbing',
      minDistance: 4,
      onDrag: (e: {deltaSinceLastEvent: {x: number}}) => {
        if (!this.dragDidMove) {
          this.cancelSmoothAnimation();
          this.dragDidMove = true;
          this.hoverClockHit = undefined;
          this.clockTooltip = undefined;
          this.hoverNode = undefined;
          this.tooltip = undefined;
          this.panDragScale = this.makeTimeScale(this.scrollClientWidth());
        }
        const ts =
          this.panDragScale ?? this.makeTimeScale(this.scrollClientWidth());
        const deltaTime = -ts.pxToDuration(e.deltaSinceLastEvent.x);
        this.visibleSpan = this.visibleSpan
          .translate(deltaTime)
          .fitWithin(fullStart, fullEnd);
        this.redrawAll();
      },
      onDragEnd: () => {
        this.panDragScale = undefined;
        if (this.dragDidMove) {
          this.dragDidMove = false;
          m.redraw();
        }
      },
    };

    const zones: Zone[] = [
      {
        id: 'ruler-brush',
        area: {x: 0, y: 0, width, height: RULER_HEIGHT_PX},
        cursor: 'col-resize',
        drag: {
          cursorWhileDragging: 'col-resize',
          minDistance: 4,
          onDrag: (e) => {
            const ts = this.makeTimeScale(this.scrollClientWidth());
            if (!this.brushStartHp) {
              this.cancelSmoothAnimation();
              this.brushStartHp = ts.pxToHpTime(e.dragStart.x);
            }
            this.brushEndHp = ts.pxToHpTime(e.dragCurrent.x);
            this.redrawAll();
          },
          onDragEnd: (e) => {
            const ts = this.makeTimeScale(this.scrollClientWidth());
            const bStart = this.brushStartHp ?? ts.pxToHpTime(e.dragStart.x);
            const bEnd = this.brushEndHp ?? ts.pxToHpTime(e.dragCurrent.x);
            const start = HighPrecisionTime.min(bStart, bEnd);
            const end = HighPrecisionTime.max(bStart, bEnd);
            const dur = end.sub(start).toNumber();
            if (dur >= 1) {
              this.setVisibleSpanImmediate(
                new HighPrecisionTimeSpan(start, dur),
              );
            }
            this.brushStartHp = undefined;
            this.brushEndHp = undefined;
            this.redrawAll();
            m.redraw();
          },
        },
        onClick: () => {
          this.viewportEl?.focus({preventScroll: true});
        },
      },
    ];

    if (this.isClockStripVisible()) {
      zones.push({
        id: 'clock-strip',
        area: {
          x: 0,
          y: RULER_HEIGHT_PX,
          width,
          height: CLOCK_STRIP_HEIGHT_PX,
        },
        cursor: this.hoverClockHit ? 'pointer' : 'grab',
        drag: panDrag,
        onClick: () => {
          this.viewportEl?.focus({preventScroll: true});
        },
      });
    }

    zones.push({
      id: 'flame-body',
      area: {
        x: 0,
        y: headerOffset,
        width,
        height: Math.max(1, height - headerOffset),
      },
      cursor: this.hoverNode ? 'pointer' : 'grab',
      drag: panDrag,
      onClick: (e) => {
        this.viewportEl?.focus({preventScroll: true});
        const hit = this.hitTestNode(e.position.x, e.position.y - headerOffset);
        if (hit && this.latestAttrs) {
          this.latestAttrs.onSelectNode(hit);
        }
      },
    });

    this.zonedInteraction.update(zones);
  }

  private syncZoneCursor(): void {
    this.updateZones();
  }

  private handleWheel(e: WheelEvent): void {
    const viewport = this.viewportEl;
    if (!viewport) return;

    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      const rect = viewport.getBoundingClientRect();
      const width = this.scrollClientWidth();
      const usableW = this.usableWidth(width);
      const localX = e.clientX - rect.left;
      const center = Math.max(0, Math.min(1, (localX - PAD_X_PX) / usableW));
      const deltaY = Math.sign(e.deltaY) * Math.log2(1 + Math.abs(e.deltaY));
      const zoomRatio = 1 - deltaY * WHEEL_ZOOM_SPEED;
      const next = this.visibleSpan
        .scale(zoomRatio, center, this.minZoomNs())
        .fitWithin(this.fullStartTs, this.fullEndTs);
      this.setVisibleSpanImmediate(next);
      m.redraw();
      return;
    }

    if (e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      const dPx =
        Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      const deltaTime = this.makeTimeScale(
        this.scrollClientWidth(),
      ).pxToDuration(dPx);
      const next = this.visibleSpan
        .translate(deltaTime)
        .fitWithin(this.fullStartTs, this.fullEndTs);
      this.setVisibleSpanImmediate(next);
      m.redraw();
      return;
    }

    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const deltaTime = this.makeTimeScale(
        this.scrollClientWidth(),
      ).pxToDuration(e.deltaX);
      const next = this.visibleSpan
        .translate(deltaTime)
        .fitWithin(this.fullStartTs, this.fullEndTs);
      this.setVisibleSpanImmediate(next);
      e.preventDefault();
      e.stopPropagation();
      m.redraw();
    }
    // Plain vertical wheel (deltaY without Ctrl/Meta/Shift) falls through to
    // VirtualOverlayCanvas native vertical scroll!
  }

  private startKeyboardLoop(): void {
    if (this.keyRafId !== undefined) return;
    this.lastKeyFrameMs = performance.now();
    const tick = (now: number) => {
      const dtMs = Math.max(1, Math.min(64, now - this.lastKeyFrameMs));
      this.lastKeyFrameMs = now;

      let panDir = 0;
      if (this.keysDown.has(KeyMapping.KEY_PAN_LEFT)) panDir -= 1;
      if (this.keysDown.has(KeyMapping.KEY_PAN_RIGHT)) panDir += 1;

      let zoomDir = 0;
      if (this.keysDown.has(KeyMapping.KEY_ZOOM_IN)) zoomDir += 1;
      if (this.keysDown.has(KeyMapping.KEY_ZOOM_OUT)) zoomDir -= 1;

      const accel = dtMs * ACCELERATION_PER_MS;
      if (panDir !== 0) {
        if (
          this.panVelocityPx === 0 ||
          Math.sign(this.panVelocityPx) !== panDir
        ) {
          this.panVelocityPx = panDir * INITIAL_PAN_STEP_PX;
        }
        this.panVelocityPx += panDir * KEYBOARD_PAN_PX_PER_FRAME * accel;
      } else {
        this.panVelocityPx *= 1 - SNAP_FACTOR;
        if (Math.abs(this.panVelocityPx) < 0.25) this.panVelocityPx = 0;
      }

      if (zoomDir !== 0) {
        if (
          this.zoomVelocity === 0 ||
          Math.sign(this.zoomVelocity) !== zoomDir
        ) {
          this.zoomVelocity = zoomDir * INITIAL_ZOOM_STEP;
        }
        this.zoomVelocity += zoomDir * ZOOM_RATIO_PER_FRAME * accel;
      } else {
        this.zoomVelocity *= 1 - SNAP_FACTOR;
        if (Math.abs(this.zoomVelocity) < 0.001) this.zoomVelocity = 0;
      }

      let updated = false;
      if (this.panVelocityPx !== 0) {
        const ts = this.makeTimeScale(this.scrollClientWidth());
        const dtNs = ts.pxToDuration((this.panVelocityPx * dtMs) / 16.667);
        this.visibleSpan = this.visibleSpan
          .translate(dtNs)
          .fitWithin(this.fullStartTs, this.fullEndTs);
        updated = true;
      }
      if (this.zoomVelocity !== 0) {
        const ratio = Math.max(0.5, 1 - (this.zoomVelocity * dtMs) / 16.667);
        let center = 0.5;
        if (this.hoverScrollX !== undefined) {
          const width = this.scrollClientWidth();
          center = Math.max(
            0,
            Math.min(
              1,
              (this.hoverScrollX - PAD_X_PX) / this.usableWidth(width),
            ),
          );
        }
        this.visibleSpan = this.visibleSpan
          .scale(ratio, center, this.minZoomNs())
          .fitWithin(this.fullStartTs, this.fullEndTs);
        updated = true;
      }

      if (updated) {
        this.hoverClockHit = undefined;
        this.clockTooltip = undefined;
        this.redrawAll();
      }

      if (
        this.keysDown.size > 0 ||
        this.panVelocityPx !== 0 ||
        this.zoomVelocity !== 0
      ) {
        this.keyRafId = requestAnimationFrame(tick);
      } else {
        this.keyRafId = undefined;
        m.redraw();
      }
    };
    this.keyRafId = requestAnimationFrame(tick);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const hovered = this.paneEl?.matches(':hover') ?? false;
    if (!this.isPointerInside && !this.hasFocusWithin && !hovered) return;
    if (e.target instanceof Element && elementIsEditable(e.target)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const code = e.code;
    if (
      code === KeyMapping.KEY_PAN_LEFT ||
      code === KeyMapping.KEY_PAN_RIGHT ||
      code === KeyMapping.KEY_ZOOM_IN ||
      code === KeyMapping.KEY_ZOOM_OUT
    ) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      this.cancelSmoothAnimation();
      if (!this.keysDown.has(code)) {
        this.keysDown.add(code);
        this.startKeyboardLoop();
      }
      return;
    }

    if (code === 'KeyF') {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      const attrs = this.latestAttrs;
      if (attrs?.selectedNodeId !== undefined) {
        const node = attrs.tree.nodeById.get(attrs.selectedNodeId);
        if (node) {
          this.focusNode(node, true);
          m.redraw();
        }
      }
      return;
    }

    if (code === 'Digit0' || code === 'Numpad0' || code === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      this.resetZoom(true);
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keysDown.delete(e.code);
  }

  private handleDoubleClick(e: MouseEvent): void {
    if (!this.viewportEl) return;
    const rect = this.viewportEl.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x > this.scrollClientWidth()) return;
    const headerOffset = this.headerOffsetPx();
    if (y < RULER_HEIGHT_PX) {
      this.resetZoom(true);
      return;
    }
    if (
      this.isClockStripVisible() &&
      y >= RULER_HEIGHT_PX &&
      y < headerOffset
    ) {
      const ts = this.makeTimeScale(this.scrollClientWidth());
      const clockHit = hitTestClockSpan(this.alignedClockSpans, ts, x);
      if (clockHit) {
        const span = clockHit.span;
        const targetDur = Math.max(Number(span.durNs) * 3, this.minZoomNs());
        const mid = new HighPrecisionTime(Time.fromRaw(span.startNs)).addNumber(
          Number(span.durNs) * 0.5,
        );
        this.animateToSpan(
          new HighPrecisionTimeSpan(mid.subNumber(targetDur * 0.5), targetDur),
        );
      } else {
        this.resetZoom(true);
      }
      m.redraw();
      return;
    }
    const hit = this.hitTestNode(x, y - headerOffset);
    if (hit) {
      if (hit.nestedPass !== undefined && this.latestAttrs?.onOpenNestedPass) {
        this.latestAttrs.onOpenNestedPass(hit.nestedPass);
        return;
      }
      this.latestAttrs?.onSelectNode(hit);
      this.focusNode(hit, true);
    } else {
      this.resetZoom(true);
    }
    m.redraw();
  }

  private handlePointerMove(e: MouseEvent): void {
    if (!this.viewportEl) return;
    if (this.dragDidMove) return;
    this.isPointerInside = true;
    const rect = this.viewportEl.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    this.hoverScrollX = x;

    const width = this.scrollClientWidth();
    const ts = this.makeTimeScale(width);
    const hp = ts.pxToHpTime(x);
    this.hoverRulerOffsetNs = hp.sub(this.fullSpan.start).toNumber();

    const headerOffset = this.headerOffsetPx();
    const showClock = this.isClockStripVisible();

    if (showClock && y >= RULER_HEIGHT_PX && y < headerOffset && x <= width) {
      const hadNode = this.hoverNode !== undefined;
      this.hoverNode = undefined;
      this.tooltip = undefined;
      const clockHit = hitTestClockSpan(this.alignedClockSpans, ts, x);
      const changed = hadNode || clockHit?.span !== this.hoverClockHit?.span;
      this.hoverClockHit = clockHit;
      this.clockTooltip = clockHit
        ? {hit: clockHit, clientX: e.clientX, clientY: e.clientY}
        : undefined;
      if (changed) {
        this.syncZoneCursor();
      }
      this.redrawAll();
      m.redraw();
    } else if (y >= headerOffset && x <= width) {
      const hadClock = this.hoverClockHit !== undefined;
      this.hoverClockHit = undefined;
      this.clockTooltip = undefined;
      const hit = this.hitTestNode(x, y - headerOffset);
      const changed = hadClock || hit !== this.hoverNode;
      this.hoverNode = hit;
      this.tooltip = hit
        ? {node: hit, clientX: e.clientX, clientY: e.clientY}
        : undefined;
      if (changed) {
        this.syncZoneCursor();
      }
      this.redrawAll();
      m.redraw();
    } else {
      const hadNode = this.hoverNode !== undefined;
      const hadClock = this.hoverClockHit !== undefined;
      this.hoverNode = undefined;
      this.tooltip = undefined;
      this.hoverClockHit = undefined;
      this.clockTooltip = undefined;
      if (hadNode || hadClock) this.syncZoneCursor();
      if (hadClock) {
        this.redrawAll();
      } else {
        this.drawRuler();
        this.drawClockStrip();
      }
      m.redraw();
    }
  }

  private attachPane(paneEl: HTMLElement): void {
    this.paneEl = paneEl;
    this.trash.use(
      bindEventListener(paneEl, 'pointerenter', () => {
        this.isPointerInside = true;
      }),
    );
    this.trash.use(
      bindEventListener(paneEl, 'pointerleave', () => {
        this.isPointerInside = false;
        this.hoverRulerOffsetNs = undefined;
        this.hoverScrollX = undefined;
        this.hoverNode = undefined;
        this.tooltip = undefined;
        this.hoverClockHit = undefined;
        this.clockTooltip = undefined;
        this.redrawAll();
        m.redraw();
      }),
    );
    this.trash.use(
      bindEventListener(paneEl, 'focusin', () => {
        this.hasFocusWithin = true;
      }),
    );
    this.trash.use(
      bindEventListener(paneEl, 'focusout', (e: FocusEvent) => {
        const next = e.relatedTarget;
        if (!(next instanceof Node) || !paneEl.contains(next)) {
          this.hasFocusWithin = false;
          this.keysDown.clear();
        }
      }),
    );
    this.trash.use(
      bindEventListener(
        window,
        'keydown',
        (e: KeyboardEvent) => this.handleKeyDown(e),
        {capture: true},
      ),
    );
    this.trash.use(
      bindEventListener(
        window,
        'keyup',
        (e: KeyboardEvent) => this.handleKeyUp(e),
        {capture: true},
      ),
    );
    this.trash.use(
      bindEventListener(window, 'blur', () => {
        this.keysDown.clear();
        this.isPointerInside = false;
        this.hasFocusWithin = false;
      }),
    );
    this.syncPaneDataset();
  }

  private attachViewport(viewportEl: HTMLElement): void {
    this.viewportEl = viewportEl;
    this.zonedInteraction = new ZonedInteractionHandler(viewportEl);
    this.trash.use(this.zonedInteraction);

    const ro = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          if (entry.target === viewportEl) {
            this.viewportWidth = entry.contentRect.width;
          }
          changed = true;
        }
      }
      if (changed) {
        this.updateZones();
        this.redrawAll();
      }
    });
    ro.observe(viewportEl);
    if (this.scrollEl) {
      ro.observe(this.scrollEl);
    }
    this.resizeObserver = ro;
    this.trash.defer(() => {
      ro.disconnect();
      this.resizeObserver = undefined;
    });

    this.trash.use(
      bindEventListener(viewportEl, 'pointerdown', () => {
        this.isPointerInside = true;
        viewportEl.focus({preventScroll: true});
      }),
    );
    this.trash.use(
      bindEventListener(
        viewportEl,
        'wheel',
        (e: WheelEvent) => this.handleWheel(e),
        {passive: false},
      ),
    );
    this.trash.use(
      bindEventListener(viewportEl, 'mousemove', (e: MouseEvent) =>
        this.handlePointerMove(e),
      ),
    );
    this.trash.use(
      bindEventListener(viewportEl, 'dblclick', (e: MouseEvent) =>
        this.handleDoubleClick(e),
      ),
    );

    if (viewportEl.clientWidth > 0) {
      this.viewportWidth = viewportEl.clientWidth;
    }
    this.updateZones();
    this.redrawAll();
  }

  onremove(): void {
    this.cancelAnimations();
    this.trash.dispose();
  }

  private renderLegend(
    passKind: ComposePassKind,
    subview: ProfilerSubview,
  ): m.Children {
    const nestedLegendItems: m.Children[] = [];
    if (this.hasNestedRecompose) {
      nestedLegendItems.push(
        m(
          'div',
          m('i', {
            style: {
              background: NESTED_RECOMPOSE_FILL,
              border: `1px dashed ${NESTED_RECOMPOSE_BORDER}`,
            },
          }),
          'Nested Recompose ↗',
        ),
      );
    }
    if (this.hasNestedApply) {
      nestedLegendItems.push(
        m(
          'div',
          m('i', {
            style: {
              background: NESTED_APPLY_FILL,
              border: `1px dashed ${NESTED_APPLY_BORDER}`,
            },
          }),
          'Nested Apply ↗',
        ),
      );
    }
    if (this.hasNestedUi) {
      nestedLegendItems.push(
        m(
          'div',
          m('i', {
            style: {
              background: NESTED_UI_FILL,
              border: `1px dashed ${NESTED_UI_BORDER}`,
            },
          }),
          'Nested UI pass ↗',
        ),
      );
    }

    const clockLegendItems: m.Children[] = this.isClockStripVisible()
      ? [
          m(
            'div',
            m('i', {style: {background: CLOCK_RUNNING_FILL}}),
            `Clock: Running (${formatNs(this.clockRunningTotalNs)})`,
          ),
          m(
            'div',
            m('i', {style: {background: CLOCK_PAUSED_FILL}}),
            `Clock: Paused (${formatNs(this.clockPausedTotalNs)})`,
          ),
        ]
      : [];

    if (subview === 'apply_effects') {
      return m(
        '.cp-legend',
        m(
          'div',
          m('i', {style: {background: '#4a7fb5'}}),
          'Declaring @Composable',
        ),
        m('div', m('i', {style: {background: '#2f7d4f'}}), 'Node op'),
        m('div', m('i', {style: {background: '#2c7a8c'}}), 'Slot / group op'),
        m('div', m('i', {style: {background: '#6e7b8b'}}), 'Cursor nav'),
        m('div', m('i', {style: {background: '#9c8221'}}), 'Remember / effect'),
        ...nestedLegendItems,
        ...clockLegendItems,
      );
    }

    if (subview === 'invalidating_writes') {
      return m(
        '.cp-legend',
        m(
          'div',
          m('i', {
            style: {
              background:
                'linear-gradient(90deg,#4a7fb5 0 33%,#3aa6a0 33% 66%,#d98b2b 66% 100%)',
            },
          }),
          'Recomposed because of the selected write',
        ),
        m(
          'div',
          m('i.cp-legend__inval', {style: {background: '#8aa9c9'}}),
          'Invalidation boundary (recompose scope root)',
        ),
        m(
          'div',
          m('i', {
            style: {
              background:
                'repeating-linear-gradient(45deg,#ededed 0 5px,#e3e3e3 5px 10px)',
              border: '2px solid #f9ab00',
            },
          }),
          'Skipped — region ends here',
        ),
        m(
          'div',
          m('i', {style: {background: '#eceff1'}}),
          'Recomposed because of another write',
        ),
        ...nestedLegendItems,
        ...clockLegendItems,
      );
    }

    if (subview === 'ui_requests') {
      const uiAction =
        passKind === 'COMPOSE_PASS_DRAW'
          ? 'Redrawn'
          : passKind === 'COMPOSE_PASS_LAYOUT' ||
              passKind === 'COMPOSE_PASS_LOOKAHEAD_LAYOUT'
            ? 'Relayout'
            : 'Remeasured';
      const reqLabel = uiSubtabLabels(passKind).requestsLabel.replace(/s$/, '');
      return m(
        '.cp-legend',
        m(
          'div',
          m('i', {
            style: {
              background:
                'linear-gradient(90deg,#4a7fb5 0 33%,#3aa6a0 33% 66%,#d98b2b 66% 100%)',
            },
          }),
          `${uiAction} because of the selected write`,
        ),
        m(
          'div',
          m('i.cp-legend__inval', {style: {background: '#8aa9c9'}}),
          `${reqLabel} (layout invalidation root)`,
        ),
        m(
          'div',
          m('i', {
            style: {
              background:
                'repeating-linear-gradient(45deg,#ededed 0 5px,#e3e3e3 5px 10px)',
              border: '2px solid #f9ab00',
            },
          }),
          'Cached — measurement reused',
        ),
        m(
          'div',
          m('i', {style: {background: '#eceff1'}}),
          `${uiAction} because of another write`,
        ),
        ...nestedLegendItems,
        ...clockLegendItems,
      );
    }

    if (isUiPass(passKind)) {
      return m(
        '.cp-legend',
        m(
          'div',
          m('i', {
            style: {
              background:
                'repeating-linear-gradient(45deg,#cfcfcf 0 5px,#b4b4b4 5px 10px)',
              border: '2px solid #f9ab00',
            },
          }),
          'Cached — reused',
        ),
        m('div', m('i', {style: {background: '#23a13f'}}), 'New node'),
        m(
          'div',
          m('i', {
            style: {
              background:
                'linear-gradient(90deg,#4a7fb5 0 33%,#3aa6a0 33% 66%,#d98b2b 66% 100%)',
            },
          }),
          'Executed node / modifier',
        ),
        m(
          'div',
          m('i.cp-legend__inval', {style: {background: '#8aa9c9'}}),
          'Invalidation root',
        ),
        ...nestedLegendItems,
        ...clockLegendItems,
      );
    }

    return m(
      '.cp-legend',
      m(
        'div',
        m('i', {
          style: {
            background:
              'repeating-linear-gradient(45deg,#cfcfcf 0 5px,#b4b4b4 5px 10px)',
          },
        }),
        'Skipped',
      ),
      m(
        'div',
        m('i', {style: {background: '#23a13f'}}),
        'Added this recomposition',
      ),
      m(
        'div',
        m('i', {
          style: {
            background:
              'linear-gradient(90deg,#4a7fb5 0 33%,#3aa6a0 33% 66%,#d98b2b 66% 100%)',
          },
        }),
        'Recomposed',
      ),
      m(
        'div',
        m('i.cp-legend__inval', {style: {background: '#8aa9c9'}}),
        'Invalidated (recomposition entered here)',
      ),
      ...nestedLegendItems,
      ...clockLegendItems,
    );
  }

  private renderClockTooltip(tip: ClockTooltipState): m.Children {
    const {span, bucket} = tip.hit;
    const relStart =
      span.startNs >= this.fullStartTs ? span.startNs - this.fullStartTs : 0n;
    const clippedNote =
      span.fullDurNs !== span.durNs
        ? ` (full span ${formatNs(span.fullDurNs)})`
        : '';
    const winW = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const winH = typeof window !== 'undefined' ? window.innerHeight : 800;
    const left = Math.max(8, Math.min(winW - 340, tip.clientX + 12));
    const top =
      tip.clientY < 120
        ? Math.max(8, Math.min(winH - 120, tip.clientY + 14))
        : Math.max(8, Math.min(winH - 120, tip.clientY - 64));
    return m(
      '.cp-tooltip',
      {
        style: {
          left: `${left}px`,
          top: `${top}px`,
        },
      },
      m('.cp-tooltip__title', `Compose:ProfilerClock · ${span.state}`),
      m(
        '.cp-tooltip__metrics',
        `dur: ${formatNs(span.durNs)}${clippedNote} · @ +${formatNs(relStart)}`,
      ),
      bucket !== undefined &&
        m(
          '.cp-tooltip__metrics',
          {style: {opacity: 0.85}},
          `${bucket.runningCount + bucket.pausedCount} spans at pixel · Running ${formatNs(bucket.runningDurNs)} (${bucket.runningCount}) · Paused ${formatNs(bucket.pausedDurNs)} (${bucket.pausedCount})`,
        ),
    );
  }

  private renderTooltip(
    tip: TooltipState,
    subtractOverhead: boolean,
  ): m.Children {
    const n = tip.node;
    const durStr =
      n.durNs === 0n && n.isSynthetic
        ? '0 ns (synthesized from SlotTree)'
        : formatNs(n.adjustedDurNs);
    const winW = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const winH = typeof window !== 'undefined' ? window.innerHeight : 800;
    const left = Math.max(8, Math.min(winW - 340, tip.clientX + 12));
    const top =
      tip.clientY < 120
        ? Math.max(8, Math.min(winH - 120, tip.clientY + 14))
        : Math.max(8, Math.min(winH - 120, tip.clientY - 64));

    if (n.nestedPass !== undefined) {
      const np = n.nestedPass;
      const npRawName = np.atraceName ?? np.name;
      const summaryParts: string[] = [];
      if (isRecomposePass(np.passKind)) {
        if ((np.addedCount ?? 0) > 0) {
          summaryParts.push(`${np.addedCount} added`);
        }
        if ((np.recomposedCount ?? 0) > 0) {
          summaryParts.push(`${np.recomposedCount} recomposed`);
        }
        if ((np.skippedCount ?? 0) > 0) {
          summaryParts.push(`${np.skippedCount} skipped`);
        }
      } else if (isApplyPass(np.passKind)) {
        if (np.applyOpsCount !== undefined) {
          summaryParts.push(`${np.applyOpsCount} ops`);
        }
      } else {
        if (
          np.executedNodeCount !== undefined ||
          np.cachedNodeCount !== undefined
        ) {
          summaryParts.push(
            `${np.executedNodeCount ?? 0} executed · ${np.cachedNodeCount ?? 0} cached`,
          );
        }
      }
      return m(
        '.cp-tooltip',
        {
          style: {
            left: `${left}px`,
            top: `${top}px`,
          },
        },
        m('.cp-tooltip__title', `Nested ${n.label} pass ↗`),
        npRawName.length > 0 &&
          npRawName !== n.label &&
          m('.cp-tooltip__sub', npRawName),
        m('.cp-tooltip__metrics', `dur: ${formatNs(n.adjustedDurNs)}`),
        n.pausedDurNs > 0n &&
          m(
            '.cp-tooltip__metrics',
            {style: {opacity: 0.78}},
            subtractOverhead
              ? `real: ${formatNs(n.realDurNs)} · paused: ${formatNs(n.pausedDurNs)}`
              : `active: ${formatNs(n.activeDurNs)} · paused: ${formatNs(n.pausedDurNs)}`,
          ),
        summaryParts.length > 0 &&
          m('.cp-tooltip__metrics', summaryParts.join(' · ')),
        m(
          '.cp-tooltip__sub',
          {style: {marginTop: '3px'}},
          'Click to inspect · Double-click to open pass',
        ),
      );
    }

    return m(
      '.cp-tooltip',
      {
        style: {
          left: `${left}px`,
          top: `${top}px`,
        },
      },
      m('.cp-tooltip__title', n.label),
      n.sourceLocation !== undefined &&
        n.sourceLocation.length > 0 &&
        m('.cp-tooltip__sub', n.sourceLocation),
      m(
        '.cp-tooltip__metrics',
        `dur: ${durStr} · self: ${formatNs(n.adjustedSelfDurNs)}`,
      ),
      n.pausedDurNs > 0n &&
        m(
          '.cp-tooltip__metrics',
          {style: {opacity: 0.78}},
          subtractOverhead
            ? `real: ${formatNs(n.realDurNs)} · paused: ${formatNs(n.pausedDurNs)}`
            : `active: ${formatNs(n.activeDurNs)} · paused: ${formatNs(n.pausedDurNs)}`,
        ),
      n.subtreeApplyDurNs > 0n &&
        m(
          '.cp-tooltip__metrics',
          `apply & effects: ${formatNs(n.subtreeApplyDurNs)} (self ${formatNs(n.selfApplyDurNs)})`,
        ),
    );
  }

  view({attrs}: m.Vnode<ComposeFlameChartAttrs>): m.Children {
    this.latestAttrs = attrs;
    if (this.lastTreeRef !== attrs.tree) {
      this.syncTree(attrs.tree);
    }
    this.syncClockSpans(attrs);
    if (
      attrs.focusRequestSeq !== undefined &&
      attrs.focusRequestSeq !== this.lastFocusRequestSeq
    ) {
      this.lastFocusRequestSeq = attrs.focusRequestSeq;
      const target =
        attrs.selectedNodeId !== undefined
          ? attrs.tree.nodeById.get(attrs.selectedNodeId)
          : undefined;
      if (target) {
        const mode = attrs.focusRequestMode ?? 'scroll';
        if (typeof requestAnimationFrame !== 'undefined') {
          requestAnimationFrame(() => {
            if (this.viewportEl) {
              this.bringNodeIntoView(target, mode);
            }
          });
        } else {
          this.bringNodeIntoView(target, mode);
        }
      }
    }

    const {
      tree,
      passKind,
      subview,
      subtractOverhead,
      selectedNodeId,
      searchQuery,
      onSearchChange,
    } = attrs;

    const {topPad, rowPitch, bottomPad} = this.rowGeometry();
    const virtualHeight = Math.max(
      160,
      topPad + (tree.maxDepth + 1) * rowPitch + bottomPad,
    );
    const selectedNode =
      selectedNodeId !== undefined
        ? tree.nodeById.get(selectedNodeId)
        : undefined;
    const isZoomed = this.isZoomed();
    const cursorReadout =
      this.hoverRulerOffsetNs !== undefined
        ? formatRelativeCursorTime(this.hoverRulerOffsetNs)
        : 'Ctrl+Scroll / W·S zoom · Drag / A·D pan · F focus · 0 reset';

    const showClockStrip = this.isClockStripVisible();

    return m(
      '.cp-flame-pane',
      {
        oncreate: (vnode: m.VnodeDOM) => {
          this.attachPane(toHTMLElement(vnode.dom));
        },
        onupdate: () => {
          this.syncPaneDataset();
        },
      },
      m(
        '.cp-flame-toolbar',
        m('input.cp-flame-search', {
          type: 'search',
          placeholder: 'Filter composable / node…',
          value: searchQuery,
          oninput: (e: InputEvent) => {
            onSearchChange((e.target as HTMLInputElement).value);
          },
        }),
        selectedNode !== undefined &&
          m(
            'button.cp-mini-btn',
            {
              title: 'Focus selected slice (F)',
              onclick: () => {
                this.focusNode(selectedNode, true);
                m.redraw();
              },
            },
            'Focus (F)',
          ),
        isZoomed &&
          m(
            'button.cp-mini-btn',
            {
              title: 'Reset horizontal zoom (0 / Esc)',
              onclick: () => this.resetZoom(true),
            },
            'Reset zoom',
          ),
        m('.cp-flame-hint', cursorReadout),
      ),
      m(
        '.cp-flame-viewport',
        {
          tabindex: 0,
          oncreate: (vnode: m.VnodeDOM) => {
            this.attachViewport(toHTMLElement(vnode.dom));
          },
          onupdate: () => {
            this.updateZones();
            this.drawRuler();
            this.drawClockStrip();
          },
        },
        m('canvas.cp-flame-ruler', {
          height: RULER_HEIGHT_PX,
          oncreate: (vnode: m.VnodeDOM) => {
            this.rulerCanvasEl = vnode.dom as HTMLCanvasElement;
            this.drawRuler();
          },
        }),
        showClockStrip &&
          m('canvas.cp-flame-clock', {
            height: CLOCK_STRIP_HEIGHT_PX,
            oncreate: (vnode: m.VnodeDOM) => {
              this.clockCanvasEl = vnode.dom as HTMLCanvasElement;
              this.drawClockStrip();
            },
            onremove: () => {
              this.clockCanvasEl = undefined;
            },
          }),
        m(
          VirtualOverlayCanvas,
          {
            className: 'cp-flame-canvas-wrap',
            overflowX: 'hidden',
            overflowY: 'auto',
            disableCanvasRedrawOnMithrilUpdates: false,
            onMount: (api) => {
              this.canvasApi = api;
              api.redrawCanvas();
            },
            onscroll: (e: MithrilEvent<Event>) => {
              if (!this.tooltip && !this.clockTooltip && !this.hoverClockHit) {
                e.redraw = false;
                return;
              }
              this.tooltip = undefined;
              this.hoverNode = undefined;
              this.hoverClockHit = undefined;
              this.clockTooltip = undefined;
            },
            onCanvasRedraw: (drawCtx) => {
              this.drawFlameCanvas(drawCtx);
            },
          },
          m('.cp-flame-virtual-spacer', {
            oncreate: (vnode: m.VnodeDOM) => {
              const contentEl = vnode.dom.parentElement;
              const scrollEl = contentEl?.parentElement;
              if (scrollEl) {
                this.scrollEl = toHTMLElement(scrollEl);
                this.resizeObserver?.observe(this.scrollEl);
                this.updateZones();
                this.redrawAll();
              }
            },
            style: {
              height: `${virtualHeight}px`,
            },
          }),
        ),
      ),
      this.renderLegend(passKind, subview),
      this.tooltip !== undefined &&
        this.renderTooltip(this.tooltip, subtractOverhead),
      this.clockTooltip !== undefined &&
        this.renderClockTooltip(this.clockTooltip),
    );
  }
}
