// Источник: @tplatform/effector/src/factories/use-destroyable-factory-instance.ts
import {useEffect, useMemo} from 'react';

/**
 * React-хук для создания экземпляра модели с явным методом `destroy`.
 *
 * Вызывает фабрику и возвращает созданный экземпляр. При размонтировании компонента
 * вызывает `destroy` у текущего экземпляра. Если ссылка на функцию-фабрику меняется,
 * создаётся новый экземпляр, а у предыдущего вызывается `destroy`.
 *
 * Подходит, когда модель сама управляет ресурсами и предоставляет `destroy` для их освобождения.
 *
 * @template T - тип экземпляра модели; должен содержать метод `destroy`
 * @param factory - функция без аргументов, создающая экземпляр модели
 * @returns экземпляр модели, созданный фабрикой
 *
 * @example
 * ```tsx
 * const createCounter = createDestroyableFactory(() => {
 *   const $count = createStore(0);
 *   const increment = createEvent();
 *
 *   sample({
 *     clock: increment,
 *     source: $count,
 *     fn: count => count + 1,
 *     target: $count,
 *   });
 *
 *   return {$count, increment};
 * });
 *
 * function Counter() {
 *   const {$count, increment} = useDestroyableFactoryInstance(createCounter);
 *   const [count, handleIncrement] = useUnit([$count, increment]);
 *   return <button onClick={handleIncrement}>{count}</button>;
 * }
 * ```
 */
export function useDestroyableFactoryInstance<T extends {destroy: VoidFunction}>(factory: () => T) {
    const {factoryResult, destroy} = useMemo(() => {
        const result = factory();
        const {destroy, ...rest} = result;
        return {factoryResult: rest, destroy};
    }, [factory]);

    useEffect(() => {
        return () => {
            destroy();
        };
    }, [destroy]);

    return factoryResult;
}
