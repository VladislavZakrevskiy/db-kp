/**
 * Источник: @tplatform/effector/src/forms/react/lib/get.spec.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: React-хуки форм закреплены тестами (V-10, FE-04).
 * cut: ничего.
 * changed: @rstest/core → vitest; rs → vi; expect-type → expectTypeOf из vitest.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {describe, expect, it} from "vitest";

import {get} from './get';

describe('get', () => {
    it('should return value of nested object', () => {
        const obj = {
            a: {
                b: {
                    c: 1,
                },
            },
        };

        const result = get(obj, 'a.b.c');
        expect(result).toBe(1);
    });

    it('should return value of nested array', () => {
        const obj = {
            a: {
                b: [1, 2, {foo: 3}],
            },
        };

        expect(get(obj, 'a.b.0')).toBe(1);
        expect(get(obj, 'a.b.2.foo')).toBe(3);

        // @ts-expect-error Type does not satisfy the constraint
        expect(get(obj, 'a.b.1.bar')).toBe(undefined);
    });

    it('should return default value for empty field', () => {
        type Obj = {
            a: number;
            b?: string;
        };

        const obj: Obj = {
            a: 1,
        };

        expect(get(obj, 'b', 'foo')).toBe('foo');
    });

    it('should return undefined for unknown key', () => {
        const obj = {
            a: 1,
        };

        // @ts-expect-error Type does not satisfy the constraint
        expect(get(obj, 'b')).toBe(undefined);
    });

    it('should correctly get value from nullable fields', () => {
        const obj = {
            b: null,
        };

        // @ts-expect-error Type does not satisfy the constraint
        expect(get(obj, 'b.c')).toBe(undefined);
    });

    it('should correctly get value from nullable object', () => {
        const obj = null;

        // @ts-expect-error Type does not satisfy the constraint
        expect(get(obj, 'b.c')).toBe(undefined);
    });

    it('should return undefined for invalid array index', () => {
        const obj = [1];

        // @ts-expect-error Type does not satisfy the constraint
        expect(get(obj, 'length')).toBe(undefined);
    });
});
