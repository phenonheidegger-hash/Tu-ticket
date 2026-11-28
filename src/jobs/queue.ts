// Minimal job-queue port. The production adapter wraps pg-boss (added with the
// deployment task); tests pass a fake with the same send() shape.
export interface JobQueue {
  send(name: string, data: object, options?: { startAfter?: number; singletonKey?: string }): Promise<unknown>;
}

export const TIMEOUT_JOB = 'assignment-timeout';

// Enqueues a delayed job that will call handleTimeout when the window closes.
export async function scheduleTimeout(
  queue: JobQueue,
  ticketId: string,
  assignmentId: string,
  minutes: number,
): Promise<void> {
  await queue.send(TIMEOUT_JOB, { ticketId, assignmentId }, { startAfter: minutes * 60 });
}
