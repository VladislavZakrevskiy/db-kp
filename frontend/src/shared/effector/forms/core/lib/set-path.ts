/**
 * Источник: @tplatform/effector/src/forms/core/create-form.ts (вызов setProperty)
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: `createForm` строит новое состояние по пути поля без мутации (V-10, FE-04).
 * cut: npm-зависимость object-path-immutable@4.1.2 и её остальные методы (del/insert/push).
 * changed: локальная реализация `set`: копия контейнеров по пути, создание отсутствующих узлов.
 * sync: поведение проверяется create-form.spec (change/patch/вложенные и массивные пути).
 */
type Container = Record<string, unknown> | unknown[];

const INDEX_PATTERN = /^\d+$/;

function isContainer(value: unknown): value is Container {
  return typeof value === "object" && value !== null;
}

function cloneContainer(value: unknown, segment: string): Container {
  if (Array.isArray(value)) {
    return [...value];
  }

  if (isContainer(value)) {
    return {...value};
  }

  return INDEX_PATTERN.test(segment) ? [] : {};
}

function readChild(container: Container, segment: string): unknown {
  return Array.isArray(container)
    ? container[Number(segment)]
    : (container as Record<string, unknown>)[segment];
}

function writeChild(container: Container, segment: string, value: unknown): void {
  if (Array.isArray(container)) {
    container[Number(segment)] = value;

    return;
  }

  (container as Record<string, unknown>)[segment] = value;
}

function setAt(current: unknown, segments: string[], value: unknown): unknown {
  const [segment, ...rest] = segments;

  if (segment === undefined) {
    return value;
  }

  const copy = cloneContainer(current, segment);

  if (rest.length === 0) {
    writeChild(copy, segment, value);

    return copy;
  }

  const child = readChild(cloneContainer(current, segment), segment);
  writeChild(copy, segment, setAt(child, rest, value));

  return copy;
}

/**
 * Возвращает новое значение с установленным по точечному пути полем.
 *
 * @param source Исходное значение (не мутируется).
 * @param path Путь вида `nested.foo` или `array.0.bar`.
 * @param value Новое значение поля.
 * @returns Копия с изменённым полем.
 */
export function setPath<T>(source: T, path: string, value: unknown): T {
  const segments = path.split(".");
  const [segment, ...rest] = segments;

  if (!segment) {
    return value as T;
  }

  const copy = cloneContainer(source, segment);

  if (rest.length === 0) {
    writeChild(copy, segment, value);

    return copy as T;
  }

  writeChild(copy, segment, setAt(readChild(copy, segment), rest, value));

  return copy as T;
}
