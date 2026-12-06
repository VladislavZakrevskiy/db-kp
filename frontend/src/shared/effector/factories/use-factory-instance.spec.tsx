/**
 * Источник: @tplatform/effector/src/factories/__specs__/use-factory-instance.spec.tsx
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: изоляция и teardown модели через Domain закреплены тестом (FE-03).
 * cut: ничего.
 * changed: @rstest/core → vitest, rs.fn → vi.fn; путь спеки из __specs__ → ./.
 * sync: ручной diff с upstream; кейсы не сокращать.
 */
import {renderHook} from '@testing-library/react';
import {allSettled, createEffect, createEvent, createStore, createWatch, type Domain,fork, is, sample, withRegion} from "effector";
import {Provider} from 'effector-react';
import {type PropsWithChildren,StrictMode} from "react";
import {describe, expect, it, vi} from "vitest";

import {useFactoryInstance} from './use-factory-instance';

function createTestScope() {
    const scope = fork();

    function wrapper({children}: PropsWithChildren) {
        return <Provider value={scope}>{children}</Provider>;
    }

    return {scope, wrapper};
}

describe('useFactoryInstance', () => {
    it('should call factory with a Domain on mount', () => {
        const {wrapper} = createTestScope();
        const called = vi.fn();

        renderHook(() => useFactoryInstance(() => (called(), {value: 1})), {wrapper});

        expect(called).toHaveBeenCalledTimes(1);
    });

    it('should pass a valid Domain to factory', () => {
        const {wrapper} = createTestScope();
        let receivedDomain: Domain | null = null;

        renderHook(
            () =>
                useFactoryInstance((domain: Domain) => {
                    receivedDomain = domain;
                    return {};
                }),
            {wrapper}
        );

        expect(is.domain(receivedDomain)).toBe(true);
    });

    it('should return the value produced by the factory', () => {
        const {wrapper} = createTestScope();
        const expected = {counter: 42};

        const {result} = renderHook(() => useFactoryInstance(() => expected), {wrapper});

        expect(result.current).toStrictEqual(expected);
    });

    it('should return the same instance on re-render', () => {
        const {wrapper} = createTestScope();
        const called = vi.fn();
        // Стабильная ссылка на фабрику — иначе useMemo пересоздаст инстанс на каждый ре-рендер
        const factory = () => (called(), {id: Math.random()});

        const {result, rerender} = renderHook(() => useFactoryInstance(factory), {wrapper});

        const first = result.current;
        rerender();
        rerender();

        expect(called).toHaveBeenCalledTimes(1);
        expect(result.current).toBe(first);
    });

    it('should create a new instance when factory reference changes', () => {
        const {wrapper} = createTestScope();
        const factory1 = () => ({id: 1});
        const factory2 = () => ({id: 2});

        const {result, rerender} = renderHook(({factory}) => useFactoryInstance(factory), {
            wrapper,
            initialProps: {factory: factory1},
        });

        expect(result.current.id).toBe(1);

        rerender({factory: factory2});

        expect(result.current.id).toBe(2);
    });

    it('should stop domain subscriptions after unmount (clearNode called)', () => {
        const {wrapper} = createTestScope();
        const watcher = vi.fn();

        const {unmount, result} = renderHook(
            () =>
                useFactoryInstance((domain: Domain) => {
                    const event = createEvent({domain});
                    const $store = createStore(0, {domain});

                    withRegion(domain, () => {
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
                    });

                    return {event};
                }),
            {wrapper}
        );

        result.current.event();

        expect(watcher).toHaveBeenCalledTimes(1);

        unmount();

        result.current.event();

        // После clearNode(domain) watch-подписки больше не вызываются
        expect(watcher).toHaveBeenCalledTimes(1);
    });

    it('should destroy derived stores on unmount', async () => {
        const {scope, wrapper} = createTestScope();
        const valueChanged = createEvent<number>();
        const $value = createStore(0);
        const deriveValue = vi.fn((value: number) => value + 1);

        sample({clock: valueChanged, target: $value});

        const {unmount} = renderHook(
            () =>
                useFactoryInstance((domain: Domain) => {
                    withRegion(domain, () => {
                        $value.map(deriveValue);
                    });

                    return {};
                }),
            {wrapper}
        );

        deriveValue.mockClear();

        await allSettled(valueChanged, {scope, params: 1});

        expect(deriveValue).toHaveBeenCalledExactlyOnceWith(1);

        unmount();
        deriveValue.mockClear();

        await allSettled(valueChanged, {scope, params: 2});

        expect(scope.getState($value)).toBe(2);
        expect(deriveValue).not.toHaveBeenCalled();
    });

    it('should not accumulate watchers when factory reference changes multiple times', () => {
        // Если старые домены не очищаются, после N смен фабрики одно срабатывание
        // outerTrigger() вызовет N вотчеров вместо 1.
        const {wrapper} = createTestScope();
        const outerTrigger = createEvent();
        const invocations: number[] = [];

        const makeFactory = (id: number) => (domain: Domain) => {
            withRegion(domain, () => {
                sample({
                    clock: outerTrigger,
                    target: createEffect(() => invocations.push(id)),
                });
            });
        };

        const factories = [makeFactory(1), makeFactory(2), makeFactory(3)] as const;

        const {rerender} = renderHook(({factory}) => useFactoryInstance(factory), {
            wrapper,
            initialProps: {factory: factories[0]},
        });

        rerender({factory: factories[1]});
        rerender({factory: factories[2]});

        outerTrigger();

        // Только текущая фабрика (id=3) должна откликнуться — старые домены очищены
        expect(invocations).toEqual([3]);
    });

    it('should remove external subscriptions on unmount', () => {
        // После unmount clearNode(domain) должен снять все подписки,
        // созданные внутри domain-региона.
        const {wrapper} = createTestScope();
        const outerTrigger = createEvent();
        const watcher = vi.fn();

        const {unmount} = renderHook(
            () =>
                useFactoryInstance((domain: Domain) => {
                    withRegion(domain, () => {
                        sample({
                            clock: outerTrigger,
                            target: createEffect(() => watcher()),
                        });
                    });
                }),
            {wrapper}
        );

        unmount();

        outerTrigger();

        expect(watcher).not.toHaveBeenCalled();
    });

    it('should preserve a shared target when one factory instance unmounts', async () => {
        const {scope, wrapper} = createTestScope();
        const $sharedValues = createStore<string[]>([]);

        const factory = (domain: Domain) => {
            const valueReceived = createEvent<string>({domain});

            withRegion(domain, () => {
                sample({
                    clock: valueReceived,
                    source: $sharedValues,
                    fn: (values, value) => [...values, value],
                    target: $sharedValues,
                });
            });

            return {valueReceived};
        };

        const firstInstance = renderHook(() => useFactoryInstance(factory), {wrapper});
        const secondInstance = renderHook(() => useFactoryInstance(factory), {wrapper});

        await allSettled(firstInstance.result.current.valueReceived, {scope, params: 'first'});

        firstInstance.unmount();

        expect(scope.getState($sharedValues)).toEqual(['first']);

        await allSettled(secondInstance.result.current.valueReceived, {scope, params: 'second'});

        expect(scope.getState($sharedValues)).toEqual(['first', 'second']);
    });

    it('should not accumulate nodes across repeated mount/unmount cycles', () => {
        // Каждый mount создаёт 1 активный вотчер, каждый unmount его удаляет.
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

        const factory = (domain: Domain) => {
            const innerTrigger = createEvent();

            withRegion(domain, () => {
                sample({
                    clock: outerTrigger,
                    target: innerTrigger,
                });

                createWatch({
                    unit: innerTrigger,
                    fn: innerTriggerWatcher,
                });
            });

            return {};
        };

        for (let i = 0; i < CYCLES; i++) {
            const {unmount} = renderHook(() => useFactoryInstance(factory), {wrapper});
            outerTrigger(); // вотчер активен, вызывается 1 раз
            unmount(); // clearNode очищает домен
        }

        // Ровно CYCLES вызовов — по одному на цикл, без накопления
        expect(innerTriggerWatcher).toHaveBeenCalledTimes(CYCLES);
        expect(outerTriggerWatcher).toHaveBeenCalledTimes(CYCLES);

        // После всех unmount outerTrigger() больше не реагирует
        outerTrigger();
        expect(innerTriggerWatcher).toHaveBeenCalledTimes(CYCLES);
        expect(outerTriggerWatcher).toHaveBeenCalledTimes(CYCLES + 1);
    });

    it('should not throw when domainRef is already null during cleanup (StrictMode)', () => {
        // В React StrictMode эффект запускается дважды: mount → cleanup → mount.
        // После первого cleanup domainRef.current = null, useMemo не перезапускается.
        // При реальном unmount cleanup видит null и должен досрочно выйти.
        const {wrapper: ScopeWrapper} = createTestScope();

        function StrictWrapper({children}: PropsWithChildren) {
            return (
                <StrictMode>
                    <ScopeWrapper>{children}</ScopeWrapper>
                </StrictMode>
            );
        }

        const {unmount} = renderHook(() => useFactoryInstance(() => ({})), {
            wrapper: StrictWrapper,
        });

        expect(() => unmount()).not.toThrow();
    });
});
