import { isHexColor } from './model';

export interface TemplateSegment {
  id: number;
  name: string;
  color: string;
  opacity: number;
}

export interface SegmentTemplate {
  id: string;
  name: string;
  segments: TemplateSegment[];
  builtIn?: boolean;
}

export const BUILTIN_TEMPLATES: SegmentTemplate[] = [
  {
    id: 'builtin-adrenal',
    name: 'Adrenal: 1 = left, 2 = right (+ lesions, kidneys)',
    builtIn: true,
    segments: [
      { id: 1, name: 'Left adrenal gland', color: '#22c55e', opacity: 0.5 },
      { id: 2, name: 'Right adrenal gland', color: '#3b82f6', opacity: 0.5 },
      { id: 3, name: 'Left adrenal lesion', color: '#ef4444', opacity: 0.5 },
      { id: 4, name: 'Right adrenal lesion', color: '#f97316', opacity: 0.5 },
      { id: 5, name: 'Left kidney', color: '#a855f7', opacity: 0.4 },
      { id: 6, name: 'Right kidney', color: '#14b8a6', opacity: 0.4 },
    ],
  },
  {
    // same numbering and colours as 'builtin-adrenal', glands only (default names for case masks)
    id: 'builtin-adrenal-glands',
    name: 'Adrenal glands: 1 = left, 2 = right',
    builtIn: true,
    segments: [
      { id: 1, name: 'Left adrenal gland', color: '#22c55e', opacity: 0.5 },
      { id: 2, name: 'Right adrenal gland', color: '#3b82f6', opacity: 0.5 },
    ],
  },
  {
    id: 'builtin-single',
    name: 'Single structure',
    builtIn: true,
    segments: [{ id: 1, name: 'Structure', color: '#22c55e', opacity: 0.5 }],
  },
];

/** Validate a template loaded from JSON. Throws with a readable message. */
export function validateTemplate(raw: unknown): Omit<SegmentTemplate, 'id' | 'builtIn'> {
  if (!raw || typeof raw !== 'object') throw new Error('Template must be a JSON object.');
  const o = raw as Record<string, unknown>;
  if (typeof o.name !== 'string' || !o.name.trim()) throw new Error('Template needs a "name".');
  if (!Array.isArray(o.segments)) throw new Error('Template needs a "segments" array.');
  const seen = new Set<number>();
  const segments = o.segments.map((s, i) => {
    const x = s as Record<string, unknown>;
    const id = Number(x.id);
    if (!Number.isInteger(id) || id < 1 || id > 255) throw new Error(`Segment ${i + 1}: "id" must be an integer 1–255.`);
    if (seen.has(id)) throw new Error(`Duplicate segment id ${id}.`);
    seen.add(id);
    const color = String(x.color ?? '');
    if (!isHexColor(color)) throw new Error(`Segment ${id}: "color" must be #rrggbb.`);
    const opacity = x.opacity === undefined ? 0.5 : Number(x.opacity);
    if (!(opacity >= 0 && opacity <= 1)) throw new Error(`Segment ${id}: "opacity" must be 0–1.`);
    return { id, name: String(x.name ?? `Segment ${id}`), color, opacity };
  });
  return { name: o.name.trim(), segments };
}
