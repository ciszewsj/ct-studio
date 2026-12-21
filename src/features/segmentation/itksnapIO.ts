import type { Segment } from '@/core/segmentation/model';
import { type ItkSnapLabel, isItkSnapLabelFile, labelsFromWorkspace, parseItkSnapLabels } from '@/core/segmentation/itksnap';
import { type SegmentTemplate, type TemplateSegment, validateTemplate } from '@/core/segmentation/templates';

export function segmentsToItkSnapLabels(segments: Pick<Segment, 'id' | 'name' | 'color' | 'opacity' | 'visible'>[]): ItkSnapLabel[] {
  return segments.map((s) => ({ id: s.id, name: s.name, color: s.color, opacity: s.opacity, visible: s.visible !== false, meshVisible: true }));
}

export function itkSnapLabelsToSegments(labels: ItkSnapLabel[]): TemplateSegment[] {
  return labels.map((l) => ({ id: l.id, name: l.name, color: l.color, opacity: l.opacity }));
}

/** Label names/colours from an ITK-SNAP label description (.txt) or workspace (.itksnap), or null. */
export function labelsFromItkSnapText(fileName: string, text: string): TemplateSegment[] | null {
  if (/\.itksnap$/i.test(fileName) || text.includes('<registry>')) {
    const l = labelsFromWorkspace(text);
    return l.length ? itkSnapLabelsToSegments(l) : null;
  }
  return isItkSnapLabelFile(text) ? itkSnapLabelsToSegments(parseItkSnapLabels(text)) : null;
}

/** A class template from a CT Studio JSON template, an ITK-SNAP label file or an ITK-SNAP workspace. */
export function templateFromFile(fileName: string, text: string): Omit<SegmentTemplate, 'id' | 'builtIn'> {
  const itk = labelsFromItkSnapText(fileName, text);
  if (itk) return { name: fileName.replace(/\.(txt|itksnap|label)$/i, ''), segments: itk };
  return validateTemplate(JSON.parse(text));
}
