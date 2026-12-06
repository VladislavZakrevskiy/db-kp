/**
 * Источник: @tplatform/effector/src/forms/core/lib/error-path.spec.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: базовая модель формы закреплена тестами (V-10, FE-04).
 * cut: ничего.
 * changed: @rstest/core → vitest; rs → vi; ~/forms/__mocks__ → относительный путь.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {describe, expect, it} from "vitest";

import {normalizeErrorPath} from './error-path';

describe('normalizeErrorPath', () => {
    it('should return empty string for empty path', () => {
        expect(normalizeErrorPath()).toBe('');
        expect(normalizeErrorPath('')).toBe('');
        expect(normalizeErrorPath(null)).toBe('');
        expect(normalizeErrorPath(undefined)).toBe('');
    });

    it('should return dot path as is', () => {
        expect(normalizeErrorPath('foo.bar')).toBe('foo.bar');
        expect(normalizeErrorPath('items.0.name')).toBe('items.0.name');
    });

    it('should convert bracket notation to dot path', () => {
        expect(normalizeErrorPath('foo[0].bar')).toBe('foo.0.bar');
        expect(normalizeErrorPath('nested[1][2].value')).toBe('nested.1.2.value');
    });
});
