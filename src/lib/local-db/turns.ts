let tail: Promise<unknown> = Promise.resolve();

export function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const turn = tail.then(() => task());
  tail = turn.catch(() => undefined);
  return turn;
}
