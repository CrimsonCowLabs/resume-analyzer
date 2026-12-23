// PDF.js treats a failure to get memory like any other error in a page: it
// leaves out the text it couldn't unpack and carries on. The Analysis would then
// report problems the Resume doesn't have. So the process stops at the first
// such failure instead. Import this before PDF.js.
for (const name of [
  "ArrayBuffer",
  "Uint8Array",
  "Uint8ClampedArray",
  "Uint16Array",
  "Uint32Array",
  "Int32Array",
  "Float32Array",
  "Float64Array",
] as const) {
  const original: new (...args: never[]) => object = globalThis[name];
  const checked: typeof original = new Proxy(original, {
    construct(target, args, newTarget) {
      try {
        return Reflect.construct(
          target,
          args,
          newTarget === checked ? target : newTarget,
        );
      } catch (error) {
        // A hostile PDF can also ask for an impossible size, which is harmless.
        if (String(error).includes("allocation failed")) process.exit(1);
        throw error;
      }
    },
  });
  Object.assign(globalThis, { [name]: checked });
}
