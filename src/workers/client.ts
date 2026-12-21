import type { WorkerRequest, WorkerResponse } from './protocol';

export interface TaskOptions {
  onProgress?: (done: number, total: number, message?: string) => void;
  signal?: AbortSignal;
  transfer?: Transferable[];
}

/**
 * Run one request in a dedicated module worker. The worker is terminated when the task
 * finishes or is aborted (immediate cancellation, memory released).
 */
export function runWorkerTask<T>(req: WorkerRequest, opts: TaskOptions = {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new DOMException('Cancelled', 'AbortError'));
      return;
    }
    const worker = new Worker(new URL('./imaging.worker.ts', import.meta.url), { type: 'module', name: `ct-studio-${req.type}` });
    const finish = () => {
      worker.terminate();
      opts.signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      finish();
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    opts.signal?.addEventListener('abort', onAbort);
    worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      if (msg.type === 'progress') opts.onProgress?.(msg.done, msg.total, msg.message);
      else if (msg.type === 'result') {
        finish();
        resolve(msg.result as T);
      } else {
        finish();
        const err = new Error(msg.message);
        if (msg.name) err.name = msg.name;
        reject(err);
      }
    };
    worker.onerror = (ev) => {
      finish();
      reject(new Error(ev.message || 'Worker failed (out of memory?)'));
    };
    worker.onmessageerror = () => {
      finish();
      reject(new Error('Worker message could not be deserialised'));
    };
    worker.postMessage(req, opts.transfer ?? []);
  });
}

export function isAbortError(e: unknown): boolean {
  return e instanceof DOMException && e.name === 'AbortError';
}
