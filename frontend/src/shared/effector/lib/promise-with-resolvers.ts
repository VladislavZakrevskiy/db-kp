/**
 * Источник: @tplatform/common/src/create-promise-with-resolvers/create-promise-with-resolvers.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-common @ 2026-12-11
 * reason: управляемые промисы в тестах отмены и пагинации (V-08, FE-03); Node 20 без ES2024.
 * cut: README и спека upstream.
 * changed: feature-detect вынесен в named const; тип PromiseWithResolvers локальный.
 * sync: ручной diff с upstream; контракт {promise, resolve, reject} не меняется.
 */
export type PromiseWithResolvers<T = unknown> = {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
};

// Node 20 не содержит Promise.withResolvers (ES2024), lib tsconfig — ES2022.
const nativeWithResolvers = (
  Promise as unknown as {
    withResolvers?: <T>() => PromiseWithResolvers<T>;
  }
).withResolvers;

function createPromiseWithResolversPolyfill<T>(): PromiseWithResolvers<T> {
  const result: PromiseWithResolvers<T> = {
    promise: new Promise<T>(() => {}),
    resolve: () => {},
    reject: () => {},
  };

  result.promise = new Promise<T>((resolve, reject) => {
    result.resolve = resolve;
    result.reject = reject;
  });

  return result;
}

export function createPromiseWithResolvers<T = unknown>(): PromiseWithResolvers<T> {
  return nativeWithResolvers
    ? nativeWithResolvers<T>()
    : createPromiseWithResolversPolyfill<T>();
}
