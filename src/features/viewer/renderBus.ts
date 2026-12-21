import type { Box3 } from '@/core/segmentation/brush';

type LabelListener = (segmentationId: string, box: Box3 | null) => void;
const labelListeners = new Set<LabelListener>();

/**
 * Label voxels changed outside React (brush strokes, undo). Viewports re-upload only the label
 * slices whose plane intersects `box` (null = everything).
 */
export function notifyLabelsChanged(segmentationId: string, box: Box3 | null): void {
  for (const l of labelListeners) l(segmentationId, box);
}

export function onLabelsChanged(l: LabelListener): () => void {
  labelListeners.add(l);
  return () => labelListeners.delete(l);
}
