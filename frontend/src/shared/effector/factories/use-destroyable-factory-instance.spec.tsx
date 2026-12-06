/**
 * Источник: @tplatform/effector/src/factories/__specs__/use-destroyable-factory-instance.spec.tsx
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: destroy при размонтировании и смене фабрики закреплён тестом (FE-03).
 * cut: ничего.
 * changed: @rstest/core → vitest, rs.fn → vi.fn; путь спеки из __specs__ → ./.
 * sync: ручной diff с upstream; кейсы не сокращать.
 */
import {renderHook} from '@testing-library/react';
import {
    clearNode,
    createEffect,
    createEvent,
    createNode,
    createStore,
    createWatch,
    fork,
    sample,
    withRegion,
} from 'effector';
import {Provider} from 'effector-react';
import type {PropsWithChildren} from "react";
import {describe, expect, it, vi} from "vitest";

import {useDestroyableFactoryInstance} from './use-destroyable-factory-instance';

function createTestScope() {
    const scope = fork();

    function wrapper({children}: PropsWithChildren) {
        return <Provider value={scope}>{children}</Provider>;
    }

    return {scope, wrapper};
}

describe('useDestroyableFactoryInstance', () => {
    it('should call factory on mount', () => {
        const {wrapper} = createTestScope();
        const called = vi.fn();

        renderHook(() => useDestroyableFactoryInstance(() => (called(), {value: 1, destroy: vi.fn()})), {wrapper});

        expect(called).toHaveBeenCalledTimes(1);
    });

    it('should return the factory result without the destroy method', () => {
        const {wrapper} = createTestScope();
        const destroy = vi.fn();

        const {result} = renderHook(() => useDestroyableFactoryInstance(() => ({value: 42, name: 'test', destroy})), {
            wrapper,
        });

        expect(result.current.value).toBe(42);
        expect(result.current.name).toBe('test');
        expect(result.current).not.toHaveProperty('destroy');
    });

    it('should return empty object when factory only exposes destroy', () => {
        const {wrapper} = createTestScope();
        const destroy = vi.fn();

        const {result, unmount} = renderHook(() => useDestroyableFactoryInstance(() => ({destroy})), {wrapper});

        expect(result.current).toEqual({});
        unmount();
        expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('should return the same instance on re-render', () => {
        const {wrapper} = createTestScope();
        const called = vi.fn();
        // Стабильная ссылка на фабрику — иначе useMemo пересоздаст инстанс на каждый ре-рендер
        const factory = () => (called(), {id: Math.random(), destroy: vi.fn()});

        const {result, rerender} = renderHook(() => useDestroyableFactoryInstance(factory), {wrapper});

        const first = result.current;
        rerender();
        rerender();

        expect(called).toHaveBeenCalledTimes(1);
        expect(result.current).toBe(first);
    });

    it('should call destroy on unmount', () => {
        const {wrapper} = createTestScope();
        const destroy = vi.fn();

        const {unmount} = renderHook(() => useDestroyableFactoryInstance(() => ({value: 1, destroy})), {wrapper});

        expect(destroy).not.toHaveBeenCalled();

        unmount();

        expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('should call destroy of old instance when factory reference changes', () => {
        const {wrapper} = createTestScope();
        const destroy1 = vi.fn();
        const destroy2 = vi.fn();
        const factory1 = () => ({id: 1, destroy: destroy1});
        const factory2 = () => ({id: 2, destroy: destroy2});

        const {result, rerender} = renderHook(({factory}) => useDestroyableFactoryInstance(factory), {
            wrapper,
            initialProps: {factory: factory1},
        });

        expect(result.current.id).toBe(1);
        expect(destroy1).not.toHaveBeenCalled();

        rerender({factory: factory2});

        expect(destroy1).toHaveBeenCalledTimes(1);
        expect(result.current.id).toBe(2);
    });

    it('should not call destroy of new instance when factory changes', () => {
        const {wrapper} = createTestScope();
        const destroy1 = vi.fn();
        const destroy2 = vi.fn();
        const factory1 = () => ({destroy: destroy1});
        const factory2 = () => ({destroy: destroy2});

        const {rerender} = renderHook(({factory}) => useDestroyableFactoryInstance(factory), {
            wrapper,
            initialProps: {factory: factory1},
        });

        rerender({factory: factory2});

        expect(destroy2).not.toHaveBeenCalled();
    });

    it('should not call destroy twice on unmount after factory change', () => {
        const {wrapper} = createTestScope();
        const destroy1 = vi.fn();
        const destroy2 = vi.fn();
        const factory1 = () => ({destroy: destroy1});
        const factory2 = () => ({destroy: destroy2});

        const {rerender, unmount} = renderHook(({factory}) => useDestroyableFactoryInstance(factory), {
            wrapper,
            initialProps: {factory: factory1},
        });

        rerender({factory: factory2});

        // destroy1 called on factory change, destroy2 called on unmount
        expect(destroy1).toHaveBeenCalledTimes(1);

        unmount();

        expect(destroy1).toHaveBeenCalledTimes(1);
        expect(destroy2).toHaveBeenCalledTimes(1);
    });

    it('should stop subscriptions after unmount (clearNode called)', () => {
        const {wrapper} = createTestScope();
        const watcher = vi.fn();

        const {unmount, result} = renderHook(
            () =>
                useDestroyableFactoryInstance(() => {
                    const node = createNode();

                    const {event} = withRegion(node, () => {
                        const event = createEvent();
                        const $store = createStore(0);

                        sample({
                            clock: event,
                            source: $store,
                            fn: count => count + 1,
                            target: $store,
                        });

                        createWatch({
                            unit: $store,
                            fn: watcher,
                        });

                        return {event};
                    });

                    return {event, destroy: () => clearNode(node, {deep: true})};
                }),
            {wrapper}
        );

        result.current.event();

        expect(watcher).toHaveBeenCalledTimes(1);

        unmount();

        result.current.event();

        // После clearNode(node, {deep: true}) watch-подписки больше не вызываются
        expect(watcher).toHaveBeenCalledTimes(1);
    });

    it('should call destroy exactly once per factory instance across multiple changes', () => {
        // Проверяем: ни одного пропущенного destroy (утечка ресурсов),
        // ни одного двойного destroy (double-free).
        const {wrapper} = createTestScope();

        const destroy1 = vi.fn();
        const destroy2 = vi.fn();
        const destroy3 = vi.fn();
        const destroy4 = vi.fn();

        const factories = [
            () => ({id: 1, destroy: destroy1}),
            () => ({id: 2, destroy: destroy2}),
            () => ({id: 3, destroy: destroy3}),
            () => ({id: 4, destroy: destroy4}),
        ] as const;

        const {rerender, unmount} = renderHook(({factory}) => useDestroyableFactoryInstance(factory), {
            wrapper,
            initialProps: {factory: factories[0]},
        });

        rerender({factory: factories[1]});
        expect(destroy1).toHaveBeenCalledTimes(1); // очищен при смене
        expect(destroy2).not.toHaveBeenCalled();

        rerender({factory: factories[2]});
        expect(destroy2).toHaveBeenCalledTimes(1);
        expect(destroy3).not.toHaveBeenCalled();

        rerender({factory: factories[3]});
        expect(destroy3).toHaveBeenCalledTimes(1);
        expect(destroy4).not.toHaveBeenCalled();

        unmount();
        expect(destroy4).toHaveBeenCalledTimes(1); // очищен при unmount

        // Убеждаемся: нет ни одного двойного вызова
        expect(destroy1).toHaveBeenCalledTimes(1);
        expect(destroy2).toHaveBeenCalledTimes(1);
        expect(destroy3).toHaveBeenCalledTimes(1);
        expect(destroy4).toHaveBeenCalledTimes(1);
    });

    it('should not accumulate subscriptions when factory reference changes multiple times', () => {
        // Если старые экземпляры не уничтожаются, после N смен фабрики одно
        // срабатывание outerTrigger() вызовет N вотчеров вместо 1.
        const {wrapper} = createTestScope();
        const outerTrigger = createEvent();
        const invocations: number[] = [];

        const makeFactory = (id: number) => () => {
            const node = createNode();

            withRegion(node, () => {
                sample({
                    clock: outerTrigger,
                    target: createEffect(() => invocations.push(id)),
                });
            });

            return {id, destroy: () => clearNode(node, {deep: true})};
        };

        const factories = [makeFactory(1), makeFactory(2), makeFactory(3)] as const;

        const {rerender} = renderHook(({factory}) => useDestroyableFactoryInstance(factory), {
            wrapper,
            initialProps: {factory: factories[0]},
        });

        rerender({factory: factories[1]});
        rerender({factory: factories[2]});

        outerTrigger();

        // Только текущая фабрика (id=3) должна откликнуться — предыдущие destroyed
        expect(invocations).toEqual([3]);
    });

    it('should not accumulate resources across repeated mount/unmount cycles', () => {
        // Каждый mount создаёт 1 активный вотчер, каждый unmount его destroy-ит.
        // За N циклов outerTrigger() должен сработать ровно N раз (по 1 на цикл),
        // а не N*(N+1)/2 (что было бы при утечке).
        const CYCLES = 5;

        const {wrapper} = createTestScope();
        const outerTrigger = createEvent();

        const outerTriggerWatcher = vi.fn();
        const innerTriggerWatcher = vi.fn();

        createWatch({
            unit: outerTrigger,
            fn: outerTriggerWatcher,
        });

        const factory = () => {
            const node = createNode();

            withRegion(node, () => {
                const innerTrigger = createEvent();

                sample({
                    clock: outerTrigger,
                    target: innerTrigger,
                });

                createWatch({
                    unit: innerTrigger,
                    fn: innerTriggerWatcher,
                });

                return {};
            });

            return {destroy: () => clearNode(node, {deep: true})};
        };

        for (let i = 0; i < CYCLES; i++) {
            const {unmount} = renderHook(() => useDestroyableFactoryInstance(factory), {wrapper});

            outerTrigger(); // вотчер активен — 1 вызов
            unmount(); // destroy() очищает ноду
        }

        // Ровно CYCLES вызовов — по одному на цикл, без накопления
        expect(innerTriggerWatcher).toHaveBeenCalledTimes(CYCLES);
        expect(outerTriggerWatcher).toHaveBeenCalledTimes(CYCLES);

        // После всех unmount outerTrigger() больше не реагирует
        outerTrigger();
        expect(innerTriggerWatcher).toHaveBeenCalledTimes(CYCLES);
        expect(outerTriggerWatcher).toHaveBeenCalledTimes(CYCLES + 1);
    });
});
