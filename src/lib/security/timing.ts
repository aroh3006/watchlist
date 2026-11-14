/** Waits until at least floorMs have passed since startedAt, so fast and slow paths take about the same time. */
export async function padTo(startedAt: number, floorMs: number): Promise<void> {
  const remaining = floorMs - (Date.now() - startedAt);
  if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
}
