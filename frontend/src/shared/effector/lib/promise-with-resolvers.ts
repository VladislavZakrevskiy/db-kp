/**
 * Источник: @tplatform/common/src/create-promise-with-resolvers/create-promise-with-resolvers.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-common @ 2026-12-11
 * reason: управляемые промисы в тестах отмены и пагинации (V-08, FE-03); Node 20 без ES2024.
 * cut: README и спека upstream.
 * changed: нативный метод вызывается на Promise; локальный тип для lib ES2022.
 * sync: ручной diff с upstream; контракт {promise, resolve, reject} не меняется.
 */
export type PromiseWithResolvers<T = unknown> = {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
};

const PromiseCtor = Promise as PromiseConstructor & {
  withResolvers?: <T>() => PromiseWithResolvers<T>;
};

export function createPromiseWithResolvers<T = unknown>(): PromiseWithResolvers<T> {
  if (PromiseCtor.withResolvers) {
    return PromiseCtor.withResolvers<T>();
  }

  let resolve!: PromiseWithResolvers<T>["resolve"];
  let reject!: PromiseWithResolvers<T>["reject"];
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {promise, resolve, reject};
}
