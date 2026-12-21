import { useEffect } from 'react';
import type { Vec3 } from '@/core/geometry/mat';
import { computeViewAxes } from '@/core/geometry/view';
import { volumeRegistry } from '@/core/imaging/registry';
import { isCaseMode, markOkAndNext, nextCase } from '@/features/cases/caseService';
import { centerViews, findSectionCentre, goToMask } from '@/features/viewer/navigation';
import { redo, toggleAllSegmentationsVisible, undo } from '@/features/segmentation/service';
import { isStroking } from '@/features/viewer/tools/brushTool';
import { usePresetStore } from '@/stores/presets';
import { useSegStore } from '@/stores/segmentation';
import { useSettingsStore } from '@/stores/settings';
import { useStudyStore } from '@/stores/studies';
import { useToolStore } from '@/stores/tools';
import { type ToolId, useViewerStore } from '@/stores/viewer';
import { comboFromEvent, effectiveBindings } from './keys';

export interface ShortcutHandlers {
  openFiles: () => void;
  save: () => void;
  exportDialog: () => void;
}

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (t as HTMLInputElement).type;
    return !['checkbox', 'radio', 'range', 'button', 'color'].includes(type);
  }
  return false;
}

function stepSlice(delta: number) {
  const vid = useStudyStore.getState().activeVolumeId;
  const vol = volumeRegistry.get(vid);
  const vs = useViewerStore.getState();
  if (!vid || !vol) return;
  const vp = vs.viewports.find((v) => v.id === vs.activeViewportId)!;
  const axes = computeViewAxes(vol.geometry, vp.view);
  const cur = vs.cursors[vid];
  if (!cur) return;
  const next = [...cur] as Vec3;
  next[axes.normalAxis] = Math.max(0, Math.min(axes.sliceCount - 1, cur[axes.normalAxis] + delta));
  vs.setCursor(vid, next);
}

function activeSeg() {
  const vid = useStudyStore.getState().activeVolumeId;
  const st = useSegStore.getState();
  const id = vid ? st.activeByVolume[vid] : null;
  return id ? st.segmentations[id] : undefined;
}

export function runAction(id: string, h: ShortcutHandlers): boolean {
  const vs = useViewerStore.getState();
  if (id.startsWith('tool.')) {
    vs.setTool(id.slice(5) as ToolId);
    return true;
  }
  if (id.startsWith('segment.select.')) {
    const m = activeSeg();
    const idx = Number(id.slice('segment.select.'.length)) - 1;
    const seg = m?.segments[idx];
    if (m && seg) useSegStore.getState().setActiveSegment(m.id, seg.id);
    return true;
  }
  switch (id) {
    case 'brush.smaller':
      useToolStore.getState().stepBrushSize(-1);
      return true;
    case 'brush.larger':
      useToolStore.getState().stepBrushSize(1);
      return true;
    case 'brush.toggleShape': {
      const b = useToolStore.getState().brush;
      useToolStore.getState().setBrush({ shape: b.shape === '2d' ? '3d' : '2d' });
      return true;
    }
    case 'view.reset':
      vs.resetView(vs.activeViewportId);
      return true;
    case 'view.resetAll':
      vs.resetView();
      return true;
    case 'view.maximize':
      vs.toggleMaximize();
      return true;
    case 'view.toggleCrosshair':
      vs.toggleCrosshair();
      return true;
    case 'view.invert': {
      const vp = vs.viewports.find((v) => v.id === vs.activeViewportId)!;
      vs.setInverted(vp.id, !vp.inverted);
      return true;
    }
    case 'view.nextSlice':
      stepSlice(1);
      return true;
    case 'view.prevSlice':
      stepSlice(-1);
      return true;
    case 'view.layout1':
      vs.setLayout('single');
      return true;
    case 'view.layout2':
      vs.setLayout('two');
      return true;
    case 'view.layout3':
      vs.setLayout('three');
      return true;
    case 'seg.toggleVisibility':
      toggleAllSegmentationsVisible(useStudyStore.getState().activeVolumeId);
      return true;
    case 'seg.toggleOutline': {
      const m = activeSeg();
      if (m) useSegStore.getState().update(m.id, { outline: !m.outline });
      return true;
    }
    case 'edit.undo':
      undo();
      return true;
    case 'edit.redo':
      redo();
      return true;
    case 'file.open':
      h.openFiles();
      return true;
    case 'file.save':
      h.save();
      return true;
    case 'view.center':
      centerViews();
      return true;
    case 'view.gotoMask':
      findSectionCentre();
      return true;
    case 'view.gotoMaskAll':
      void goToMask();
      return true;
    case 'file.export':
      h.exportDialog();
      return true;
    case 'case.next':
      if (!isCaseMode()) return false;
      void nextCase(1);
      return true;
    case 'case.prev':
      if (!isCaseMode()) return false;
      void nextCase(-1);
      return true;
    case 'case.okNext':
      if (!isCaseMode()) return false;
      void markOkAndNext();
      return true;
  }
  return false;
}

/** Global keyboard shortcuts (configurable actions + window preset shortcuts). */
export function useShortcuts(h: ShortcutHandlers) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat && !['ArrowUp', 'ArrowDown', 'BracketLeft', 'BracketRight'].includes(e.code)) return;
      if (isTypingTarget(e.target)) return;
      if (document.querySelector('[role="dialog"]')) return; // dialogs own the keyboard
      const combo = comboFromEvent(e);
      if (!combo) return;
      const bindings = effectiveBindings(useSettingsStore.getState().shortcuts);
      // also accept Ctrl+Shift+Z for redo
      const extra: Record<string, string> = { 'Ctrl+Shift+Z': 'edit.redo' };
      let action: string | undefined;
      for (const [id, c] of bindings) if (c === combo) {
        action = id;
        break;
      }
      action ??= extra[combo];
      if (action) {
        if (isStroking() && (action === 'edit.undo' || action === 'edit.redo')) return;
        if (runAction(action, h)) e.preventDefault();
        return;
      }
      const preset = usePresetStore.getState().presets.find((p) => p.shortcut === combo);
      if (preset) {
        const vol = volumeRegistry.get(useStudyStore.getState().activeVolumeId);
        if (vol) useViewerStore.getState().applyPreset(preset, vol.range);
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [h]);
}
