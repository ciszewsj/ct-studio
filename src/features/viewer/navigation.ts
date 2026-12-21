import { toast } from 'sonner';
import { currentCaseSegmentation, focusCurrentMask, isCaseMode } from '@/features/cases/caseService';
import { useViewerStore } from '@/stores/viewer';
import { centerOnCrosshair, focusOnSection, goToSegmentation, segmentationToFocus } from './focus';

/** Centre and zoom on the mask: the case mask in case mode, else the active segmentation. */
export async function goToMask(label?: number): Promise<void> {
  if (isCaseMode()) {
    await focusCurrentMask(label);
    return;
  }
  const segId = segmentationToFocus();
  if (!segId) {
    toast.info('There is no segmentation to go to.');
    return;
  }
  const r = await goToSegmentation(segId, label);
  if (r && !r.found) toast.info(label ? 'This segment has no voxels.' : 'The segmentation is empty.');
}

/** Crosshair on the centre of one segment of a segmentation (a voxel of that segment) + zoom. */
export async function goToSegmentCentre(segId: string, label: number): Promise<void> {
  if (isCaseMode() && currentCaseSegmentation() === segId) {
    await focusCurrentMask(label);
    return;
  }
  const r = await goToSegmentation(segId, label);
  if (r && !r.found) toast.info('This segment has no voxels.');
}

/**
 * "Find centre" (G / the target button of a view): centre of the mask on the slice shown in that
 * view; the case mask in case mode, else the active segmentation.
 */
export function findSectionCentre(viewportId = useViewerStore.getState().activeViewportId): void {
  const segId = isCaseMode() ? currentCaseSegmentation() : segmentationToFocus();
  if (!segId) {
    toast.info('There is no mask / segmentation here.');
    return;
  }
  const r = focusOnSection(segId, viewportId);
  if (!r.found) toast.info('The mask is empty.');
  else if (r.movedTo !== null) toast.info(`No mask on this slice: moved to slice ${r.movedTo}, the nearest one with mask.`, { duration: 2500 });
}

/** Pan all views (zoom kept) so that the crosshair is in the middle. */
export function centerViews(viewportId?: string): void {
  centerOnCrosshair(undefined, viewportId);
}
