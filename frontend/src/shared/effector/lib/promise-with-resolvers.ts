// Источник: @tplatform/common/src/create-promise-with-resolvers/create-promise-with-resolvers.ts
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
