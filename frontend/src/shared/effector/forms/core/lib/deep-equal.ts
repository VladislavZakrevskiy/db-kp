/**
 * Источник: @tplatform/common/src/deep-equal (re-export fast-equals)
 * upstream: arcadia/taxi/frontend/packages/tplatform-common @ 2026-12-11
 * reason: dirty-карта сравнивает current/initial значения; fast-equals не подключаем (V-10, FE-04).
 * cut: strictDeepEqual и опции fast-equals.
 * changed: локальная реализация для plain-объектов, массивов, Date и примитивов.
 * sync: ручной diff с fast-equals по нужным формам значений; расширять только при новых типах полей.
 */
export function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }

  if (left instanceof Date && right instanceof Date) {
    return left.getTime() === right.getTime();
  }

  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) {
    return false;
  }

  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }

    return left.every((item, index) => deepEqual(item, right[index]));
  }

  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);

  if (leftKeys.length !== rightKeys.length) {
    return false;
  }

  return leftKeys.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(right, key) &&
      deepEqual(
        (left as Record<string, unknown>)[key],
        (right as Record<string, unknown>)[key],
      ),
  );
}
