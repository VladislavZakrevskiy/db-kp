/**
 * Источник: @tplatform/effector/src/factories/create-destroyable-factory.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: фабрика без параметров с явным destroy для useDestroyableFactoryInstance (V-01, FE-03).
 * cut: README (JSDoc в коде сохранён).
 * changed: импорты объединены; withRegion(node) сохранён.
 * sync: ручной diff с upstream; deep-clearNode не менять.
 */
import {clearNode, createNode, withRegion} from 'effector';

/**
 * Собирает фабрику без параметров для {@link useDestroyableFactoryInstance}.
 * `factory` описывает модель (stores, events, связи); к возвращаемому объекту добавляется
 * `destroy` для освобождения ресурсов (хук вызывает его при размонтировании).
 *
 * @template T - тип объекта, который возвращает `factory`
 * @param factory - без аргументов; возвращает публичную часть модели
 * @returns фабрика без параметров: модель плюс `destroy`
 */
export function createDestroyableFactory<T>(factory: () => T): () => T & {destroy: VoidFunction} {
    return () => {
        const node = createNode();
        const model = withRegion(node, factory);

        return {
            ...model,
            destroy: () => clearNode(node, {deep: true}),
        };
    };
}
