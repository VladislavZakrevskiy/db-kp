/**
 * Источник: @tplatform/effector/src/factories/use-factory-instance.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: изоляция модели экрана через Domain и clearNode при размонтировании (V-01, FE-03).
 * cut: README (JSDoc в коде сохранён).
 * changed: type и value импорты из effector объединены в один (no-duplicate-imports).
 * sync: ручной diff с upstream; стабильность ссылки на фабрику не менять.
 */
import {clearNode, createDomain, type Domain} from "effector";
import {useMemo} from 'react';

import {useDestroyableFactoryInstance} from './use-destroyable-factory-instance';

/**
 * React-хук для создания изолированного экземпляра effector-модели внутри компонента.
 *
 * Для каждого вызова хука создаётся свой {@link Domain}; фабрика получает его и
 * собирает модель. Домен освобождается при размонтировании компонента. Если ссылка
 * на функцию-фабрику меняется, предыдущий домен уничтожается и строится новый экземпляр.
 *
 * @template T - тип возвращаемого фабрикой экземпляра модели
 * @param factory - функция-фабрика, принимающая `Domain` и возвращающая экземпляр модели
 * @returns экземпляр модели, созданный фабрикой
 *
 * @example
 * ```tsx
 * function createCounter(domain: Domain) {
 *   const $count = domain.createStore(0);
 *   const increment = domain.createEvent();
 *
 *   withRegion(domain, () => {
 *     sample({
 *       clock: increment,
 *       source: $count,
 *       fn: count => count + 1,
 *       target: $count,
 *     });
 *   });
 *
 *   return {
 *     $count,
 *     increment,
 *   };
 * }
 *
 * function Counter() {
 *   const {$count, increment} = useFactoryInstance(createCounter);
 *   const [count, handleIncrement] = useUnit([$count, increment]);
 *
 *   return <button onClick={handleIncrement}>{count}</button>;
 * }
 * ```
 */
export function useFactoryInstance<T>(factory: (domain: Domain) => T) {
    const factoryBuilder = useMemo(() => createFactoryBuilder(factory), [factory]);

    return useDestroyableFactoryInstance(factoryBuilder);
}

function createFactoryBuilder<T>(factory: (domain: Domain) => T) {
    return () => {
        const domain = createDomain();
        const result = factory(domain);

        return {
            ...result,
            destroy: (): void => {
                clearNode(domain);
            },
        };
    };
}
