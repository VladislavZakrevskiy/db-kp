/**
 * Источник: @tplatform/effector/src/forms/__mocks__/create-test-scope.mock.tsx
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: общие тестовые scope/форма для спеков (V-10, FE-04).
 * cut: ничего.
 * changed: удалён неиспользуемый импорт React (react-jsx).
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {allSettled, createEvent, fork, type StoreWritable} from "effector";
import {Provider} from 'effector-react';
import type {ReactNode} from 'react';

type CreateTestScopeValues<T extends unknown[]> = {
    [K in keyof T]: [StoreWritable<T[K]>, T[K]];
};

/**
 * Создаёт изолированный scope для тестов.
 *
 * @param values Начальные значения сторов для `fork({ values })`.
 * @returns `scope`, `wrapper` для `renderHook` и `applyChanges` для ожидания эффектов.
 */
export function createTestScope<T extends unknown[]>(values?: CreateTestScopeValues<T>) {
    const scope = fork({values});
    const externalEvent = createEvent();

    function wrapper({children}: {children: ReactNode}) {
        return <Provider value={scope}>{children}</Provider>;
    }

    async function applyChanges() {
        await allSettled(externalEvent, {scope});
    }

    return {scope, wrapper, applyChanges};
}
