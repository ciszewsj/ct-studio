type DownloadOverride = (name: string, bytes: Uint8Array | string, mime: string) => void;
type PickOverride = (opts: PickOptions) => Promise<File[]>;
let downloadOverride: DownloadOverride | null = null;
let pickOverride: PickOverride | null = null;

/** CT Studio desktop saves into folders of the computer instead of the browser's downloads. */
export function setFileOverrides(download: DownloadOverride | null, pick: PickOverride | null): void {
  downloadOverride = download;
  pickOverride = pick;
}

export function downloadBytes(name: string, bytes: Uint8Array | string, mime = 'application/octet-stream'): void {
  if (downloadOverride) return downloadOverride(name, bytes, mime);
  const blob = new Blob([typeof bytes === 'string' ? bytes : (bytes as Uint8Array<ArrayBuffer>)], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 1000);
}

/** Let the user pick file(s) with a hidden input. */
export interface PickOptions {
  accept?: string;
  multiple?: boolean;
  directory?: boolean;
  /** Dialog title (desktop file browser). */
  title?: string;
}

export function pickFiles(opts: PickOptions = {}): Promise<File[]> {
  if (pickOverride) return pickOverride(opts);
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (opts.accept) input.accept = opts.accept;
    input.multiple = opts.multiple ?? false;
    if (opts.directory) input.setAttribute('webkitdirectory', '');
    input.style.display = 'none';
    input.addEventListener('change', () => {
      resolve(Array.from(input.files ?? []));
      input.remove();
    });
    input.addEventListener('cancel', () => {
      resolve([]);
      input.remove();
    });
    document.body.appendChild(input);
    input.click();
  });
}

export function rgbaToObjectUrl(width: number, height: number, rgba: Uint8ClampedArray): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(URL.createObjectURL(b)) : reject(new Error('toBlob failed'))), 'image/png'));
}
