/** Repeats the check until it returns something other than `null`. */
export async function waitFor<T>(
  check: () => Promise<T | null>,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await check();
    if (result !== null) return result;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Condition not met in ${timeoutMs} ms`);
}
