/**
 * Источник: @tplatform/effector/src/forms/__mocks__/create-test-form.mock.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: общие тестовые scope/форма для спеков (V-10, FE-04).
 * cut: ничего.
 * changed: удалён неиспользуемый импорт React (react-jsx).
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {createForm} from '../core';

export type TestForm = {
    name: string;
    email: string;
    nested: {
        foo: string;
        bar?: string;
        baz: number | null;
    };
    optionalNested?: {
        bar: string;
    };
    nullableNested: {
        baz: string;
    } | null;
    array: {
        foo: string;
        bar: number;
    }[];
};

export function createTestForm() {
    return createForm<TestForm>({
        initialValues: {
            name: '',
            email: '',
            nested: {
                foo: '',
                baz: null,
            },
            nullableNested: null,
            array: [],
        },
    });
}
