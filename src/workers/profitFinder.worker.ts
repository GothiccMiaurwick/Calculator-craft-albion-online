import { calculateFinderRowValues, type FinderCalculationContext } from '../lib/profitFinderCalculation';
import type { AlbionItem } from '../lib/items';

type CandidateSeed = { item: AlbionItem; tier: number; enchant: number };
type WorkerRequest =
  | { type: 'calculate'; jobId: string; context: FinderCalculationContext; candidates: CandidateSeed[] }
  | { type: 'cancel'; jobId: string };
type WorkerResponse =
  | { type: 'rows'; jobId: string; rows: Array<{ itemId: string; values: ReturnType<typeof calculateFinderRowValues> }> }
  | { type: 'done'; jobId: string }
  | { type: 'error'; jobId: string; message: string };

const cancelledJobs = new Set<string>();
const WORKER_SLICE_MS = 20;

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (request.type === 'cancel') {
    cancelledJobs.add(request.jobId);
    return;
  }

  cancelledJobs.delete(request.jobId);
  let cursor = 0;
  const runSlice = () => {
    if (cancelledJobs.has(request.jobId)) {
      cancelledJobs.delete(request.jobId);
      return;
    }
    const start = performance.now();
    const rows: Array<{ itemId: string; values: ReturnType<typeof calculateFinderRowValues> }> = [];
    try {
      while (cursor < request.candidates.length && (cursor === 0 || performance.now() - start < WORKER_SLICE_MS)) {
        const candidate = request.candidates[cursor++];
        rows.push({ itemId: candidate.item.id, values: calculateFinderRowValues(candidate, request.context) });
      }
      if (rows.length) self.postMessage({ type: 'rows', jobId: request.jobId, rows } satisfies WorkerResponse);
      if (cursor < request.candidates.length) setTimeout(runSlice, 0);
      else self.postMessage({ type: 'done', jobId: request.jobId } satisfies WorkerResponse);
    } catch (error) {
      self.postMessage({
        type: 'error', jobId: request.jobId,
        message: error instanceof Error ? error.message : 'Calculation failed.',
      } satisfies WorkerResponse);
    }
  };
  setTimeout(runSlice, 0);
};
