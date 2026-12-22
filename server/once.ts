/**
 * Makes a value the first time it is asked for and keeps it for the life of the
 * process. Next.js can load a module more than once, for the start-up code and
 * again for pages, so a module-level variable wouldn't be shared.
 */
export function once<T>(name: string, make: () => T): T {
  const store = globalThis as unknown as Record<symbol, { value: T }>;
  return (store[Symbol.for(`resume-analyzer.${name}`)] ??= { value: make() })
    .value;
}
