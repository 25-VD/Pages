// polyfills.mjs – adds browser features pdf.js 6 relies on but older Safari (iOS) lacks.
// Loaded before pdf.js in the page AND in the pdf.js worker (see pdf.worker.entry.mjs).

// `for await (const chunk of readableStream)` – used by getTextContent() and for decompression.
if (typeof ReadableStream !== "undefined" && !ReadableStream.prototype[Symbol.asyncIterator]) {
  const values = function ({ preventCancel = false } = {}) {
    const reader = this.getReader();
    return {
      async next() {
        const r = await reader.read();
        if (r.done) reader.releaseLock();
        return r;
      },
      async return(value) {
        if (!preventCancel) {
          const p = reader.cancel(value);
          reader.releaseLock();
          await p;
        } else {
          reader.releaseLock();
        }
        return { done: true, value };
      },
      [Symbol.asyncIterator]() { return this; },
    };
  };
  Object.defineProperty(ReadableStream.prototype, "values", { value: values, writable: true, configurable: true });
  Object.defineProperty(ReadableStream.prototype, Symbol.asyncIterator, { value: values, writable: true, configurable: true });
}

// Promise.withResolvers (Safari < 17.4)
if (typeof Promise.withResolvers !== "function") {
  Object.defineProperty(Promise, "withResolvers", {
    value() {
      let resolve, reject;
      const promise = new this((res, rej) => { resolve = res; reject = rej; });
      return { promise, resolve, reject };
    },
    writable: true, configurable: true,
  });
}
