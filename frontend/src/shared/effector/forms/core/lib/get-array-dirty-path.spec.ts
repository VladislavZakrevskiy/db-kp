/**
 * Источник: @tplatform/effector/src/forms/core/lib/get-array-dirty-path.spec.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: базовая модель формы закреплена тестами (V-10, FE-04).
 * cut: ничего.
 * changed: @rstest/core → vitest; rs → vi; ~/forms/__mocks__ → относительный путь.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {describe, expect, it} from "vitest";

import {getArrayDirtyPath} from './get-array-dirty-path';

describe('getArrayDirtyPath', () => {
    it('should return path when it points to an array', () => {
        expect(getArrayDirtyPath('items', {items: []}, {items: []})).toBe('items');
    });

    it('should return closest containing array path for a nested field', () => {
        const values = {matrix: [['top-left', 'changed']]};
        const initialValues = {matrix: [['top-left', 'top-right']]};

        expect(getArrayDirtyPath('matrix.0.1', values, initialValues)).toBe('matrix.0');
    });

    it('should return undefined when path is not contained in an array', () => {
        expect(getArrayDirtyPath('nested.value', {nested: {value: 'changed'}}, {nested: {value: 'initial'}})).toBe(
            undefined
        );
    });

    it('should not treat numeric object key as array index', () => {
        const values = {steps: {'0': {name: 'changed'}}};
        const initialValues = {steps: {'0': {name: 'initial'}}};

        expect(getArrayDirtyPath('steps.0.name', values, initialValues)).toBe(undefined);
    });
});
