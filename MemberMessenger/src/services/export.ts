import { compareIds } from '../core/export.ts';

const PAGE = 100;

export interface ExportPort<T> {
  fetchPage(after: string): Promise<T[]>;
}

export interface CollectResult<T> {
  messages: T[];
  outcome: 'complete' | 'cancelled' | 'timeout';
}

export async function collectMessages<T extends { id: string }>(o: {
  port: ExportPort<T>;
  from: string | null;
  to: string;
  isCancelled?: () => boolean;
  isTimedOut?: () => boolean;
  onProgress?: (count: number) => Promise<void>;
}): Promise<CollectResult<T>> {
  const messages: T[] = [];
  let after = o.from ? String(BigInt(o.from) - 1n) : '0';
  for (; ;) {
    if (o.isCancelled?.()) return { messages, outcome: 'cancelled' };
    if (o.isTimedOut?.()) return { messages, outcome: 'timeout' };
    const page = (await o.port.fetchPage(after)).sort((a, b) => compareIds(a.id, b.id));
    for (const m of page) {
      if (compareIds(m.id, o.to) > 0) return { messages, outcome: 'complete' };
      messages.push(m);
    }
    if (page.length < PAGE) return { messages, outcome: 'complete' };
    after = page.at(-1)!.id;
    await o.onProgress?.(messages.length);
  }
}
