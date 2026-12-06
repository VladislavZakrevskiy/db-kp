/**
 * Источник: @tplatform/effector/src/forms/core/lib/get-path-value.spec.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: базовая модель формы закреплена тестами (V-10, FE-04).
 * cut: ничего.
 * changed: @rstest/core → vitest; rs → vi; ~/forms/__mocks__ → относительный путь.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {describe, expect, it} from "vitest";

import {getPathValue} from './get-path-value';

describe('getPathValue', () => {
    it('should return value by nested path', () => {
        expect(getPathValue({user: {name: 'Alice'}}, 'user.name')).toBe('Alice');
    });

    it('should return undefined for an absent path by default', () => {
        expect(getPathValue({user: {}}, 'user.name')).toBe(undefined);
    });

    it('should return custom missing value for an absent path', () => {
        const missingValue = Symbol('missing-value');

        expect(getPathValue({user: {}}, 'user.name', missingValue)).toBe(missingValue);
    });

    it('should preserve an existing undefined value', () => {
        const missingValue = Symbol('missing-value');

        expect(getPathValue({user: {name: undefined}}, 'user.name', missingValue)).toBe(undefined);
    });
});
