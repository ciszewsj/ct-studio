/**
 * Review state of a case dataset, stored next to the data as JSON (authoritative) and CSV (for
 * spreadsheets / pandas). Comma-separated, dot decimals, UTF-8 with BOM.
 */

export type CaseStatus = 'todo' | 'ok' | 'corrected' | 'issue';

export const STATUS_LABEL: Record<CaseStatus, string> = {
  todo: 'To review',
  ok: 'Mask OK',
  corrected: 'Corrected',
  issue: 'Problem',
};

export interface CaseReview {
  case: string;
  status: CaseStatus;
  comment: string;
  /** File the edited mask was saved to (relative path), if any. */
  savedFile?: string;
  /** Volume in cm³ per label value, measured when the case was last opened or saved. */
  volumesCm3?: Record<string, number>;
  updatedAt?: string;
}

export interface ReviewFile {
  format: 'ct-studio-review';
  version: 1;
  dataset: string;
  labelNames: Record<string, string>;
  cases: CaseReview[];
}

const STATUSES = new Set<CaseStatus>(['todo', 'ok', 'corrected', 'issue']);

export function emptyReview(caseId: string): CaseReview {
  return { case: caseId, status: 'todo', comment: '' };
}

export function parseReviewFile(text: string): Map<string, CaseReview> {
  const raw = JSON.parse(text) as Partial<ReviewFile>;
  if (raw.format !== 'ct-studio-review' || !Array.isArray(raw.cases)) throw new Error('Not a CT Studio review file.');
  const out = new Map<string, CaseReview>();
  for (const c of raw.cases) {
    if (!c || typeof c.case !== 'string') continue;
    out.set(c.case, {
      case: c.case,
      status: STATUSES.has(c.status) ? c.status : 'todo',
      comment: typeof c.comment === 'string' ? c.comment : '',
      savedFile: typeof c.savedFile === 'string' ? c.savedFile : undefined,
      volumesCm3: c.volumesCm3 && typeof c.volumesCm3 === 'object' ? c.volumesCm3 : undefined,
      updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : undefined,
    });
  }
  return out;
}

export function serializeReviewFile(dataset: string, labelNames: Record<string, string>, reviews: CaseReview[]): string {
  const file: ReviewFile = { format: 'ct-studio-review', version: 1, dataset, labelNames, cases: reviews };
  return JSON.stringify(file, null, 2);
}

function csvField(v: string): string {
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** CSV with one volume column per label value, named after the label (e.g. `vol_cm3_1_right_adrenal_gland`). */
export function reviewsToCsv(reviews: CaseReview[], labelNames: Record<string, string>): string {
  const labels = [...new Set([...Object.keys(labelNames), ...reviews.flatMap((r) => Object.keys(r.volumesCm3 ?? {}))])].sort((a, b) => Number(a) - Number(b));
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const head = ['case', 'status', 'comment', 'saved_file', ...labels.map((l) => `vol_cm3_${l}${labelNames[l] ? `_${slug(labelNames[l])}` : ''}`), 'updated_at'];
  const lines = [head.join(',')];
  for (const r of reviews) {
    lines.push(
      [r.case, r.status, r.comment, r.savedFile ?? '', ...labels.map((l) => (r.volumesCm3?.[l] !== undefined ? r.volumesCm3[l].toFixed(3) : '')), r.updatedAt ?? '']
        .map((v) => csvField(String(v)))
        .join(','),
    );
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
