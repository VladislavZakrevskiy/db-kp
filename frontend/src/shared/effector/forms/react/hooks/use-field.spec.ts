/**
 * Источник: @tplatform/effector/src/forms/react/hooks/use-field.spec.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: React-хуки форм закреплены тестами (V-10, FE-04).
 * cut: ничего.
 * changed: @rstest/core → vitest; rs → vi; expect-type → expectTypeOf из vitest.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {renderHook} from '@testing-library/react';
import {allSettled} from 'effector';
import {describe, expect, expectTypeOf, it} from "vitest";

import {createTestForm} from '../../__mocks__/create-test-form.mock';
import {createTestScope} from '../../__mocks__/create-test-scope.mock';
import {createForm} from '../../core';
import {useField} from './use-field';

describe('useField', () => {
    it('should return strongly typed field', () => {
        const {wrapper} = createTestScope();
        const form = createTestForm();

        const {result: t1} = renderHook(() => useField(form, 'name'), {wrapper});
        expectTypeOf(t1.current.value).toEqualTypeOf<string>();
        expectTypeOf(t1.current.onChange).parameter(0).toEqualTypeOf<string>();

        const {result: t2} = renderHook(() => useField(form, 'nested.foo'), {wrapper});
        expectTypeOf(t2.current.value).toEqualTypeOf<string>();
        expectTypeOf(t2.current.onChange).parameter(0).toEqualTypeOf<string>();

        const {result: t3} = renderHook(() => useField(form, 'nested.bar'), {wrapper});
        expectTypeOf(t3.current.value).toEqualTypeOf<string | undefined>();
        expectTypeOf(t3.current.onChange).parameter(0).toEqualTypeOf<string | undefined>();

        const {result: t4} = renderHook(() => useField(form, 'nested.baz'), {wrapper});
        expectTypeOf(t4.current.value).toEqualTypeOf<number | null>();
        expectTypeOf(t4.current.onChange).parameter(0).toEqualTypeOf<number | null>();

        const {result: t5} = renderHook(() => useField(form, 'optionalNested.bar'), {wrapper});
        expectTypeOf(t5.current.value).toEqualTypeOf<string | undefined>();
        expectTypeOf(t5.current.onChange).parameter(0).toEqualTypeOf<string>();

        const {result: t6} = renderHook(() => useField(form, 'nullableNested.baz'), {wrapper});
        expectTypeOf(t6.current.value).toEqualTypeOf<string | undefined>();
        expectTypeOf(t6.current.onChange).parameter(0).toEqualTypeOf<string>();

        const {result: t7} = renderHook(() => useField(form, 'array.9.foo'), {wrapper});
        expectTypeOf(t7.current.value).toEqualTypeOf<string | undefined>();
        expectTypeOf(t7.current.onChange).parameter(0).toEqualTypeOf<string>();

        const {result: t8} = renderHook(() => useField(form, 'array.9.bar'), {wrapper});
        expectTypeOf(t8.current.value).toEqualTypeOf<number | undefined>();
        expectTypeOf(t8.current.onChange).parameter(0).toEqualTypeOf<number>();
    });

    it('should return field from model', () => {
        const {wrapper} = createTestScope();
        const form = createTestForm();

        const {result} = renderHook(() => useField(form, 'name'), {wrapper});

        expect(result.current.value).toBe('');
        expect(result.current.dirty).toBe(false);
        expect(result.current.errors).toBe(null);
        expect(result.current.touched).toBe(false);
        expect(result.current.focused).toBe(false);
        expect(result.current.isValid).toBe(true);
        expect(result.current.errorMessage).toBe(undefined);
        expect(result.current.validationState).toBe(undefined);
        expect(result.current.onChange).toBeInstanceOf(Function);
        expect(result.current.onBlur).toBeInstanceOf(Function);
        expect(result.current.onFocus).toBeInstanceOf(Function);
    });

    it('should return field from array model', () => {
        const {wrapper} = createTestScope();
        const form = createTestForm();

        const {result} = renderHook(() => useField(form, 'array'), {wrapper});

        expect(result.current.value).toStrictEqual([]);
    });

    it('should return field from nested array model', () => {
        const {wrapper} = createTestScope();
        const form = createTestForm();

        const t1 = renderHook(() => useField(form, 'array.0.foo'), {wrapper});
        const t2 = renderHook(() => useField(form, 'array.0'), {wrapper});

        expect(t1.result.current.value).toBe(undefined);
        expect(t2.result.current.value).toBe(undefined);
    });

    it('should return field from object model', () => {
        const {wrapper} = createTestScope();
        const form = createTestForm();

        const {result} = renderHook(() => useField(form, 'nested'), {wrapper});

        expect(result.current.value).toStrictEqual({foo: '', baz: null});
    });

    it('should return field from nested object model', () => {
        const {wrapper} = createTestScope();
        const form = createTestForm();

        const {result} = renderHook(() => useField(form, 'nested.foo'), {wrapper});

        expect(result.current.value).toBe('');
    });

    it('should return field from nested optional object model', () => {
        const {wrapper} = createTestScope();
        const form = createTestForm();

        const {result} = renderHook(() => useField(form, 'optionalNested.bar'), {wrapper});

        expect(result.current.value).toBe(undefined);
    });

    it('should return field from nested nullable object model', () => {
        const {wrapper} = createTestScope();
        const form = createTestForm();

        const {result} = renderHook(() => useField(form, 'nullableNested.baz'), {wrapper});

        expect(result.current.value).toBe(undefined);
    });

    it('should return undefined for incorrect fields', () => {
        const form = createTestForm();

        // @ts-expect-error Type does not satisfy the constraint
        const r1 = renderHook(() => useField(form, 'unknown'));
        expect(r1.result.current.value).toBe(undefined);

        // @ts-expect-error Type does not satisfy the constraint
        const r2 = renderHook(() => useField(form, 'array.from'));
        expect(r2.result.current.value).toBe(undefined);
    });

    it('should change field value when onChange is called', async () => {
        const {wrapper, applyChanges} = createTestScope();
        const form = createTestForm();

        const {result, rerender} = renderHook(() => useField(form, 'name'), {wrapper});

        result.current.onChange('some name');

        await applyChanges();
        rerender();

        expect(result.current.value).toBe('some name');
        expect(result.current.dirty).toBe(true);
    });

    it('should mark field as touched when onBlur is called', async () => {
        const {wrapper, applyChanges} = createTestScope();
        const form = createTestForm();

        const {result, rerender} = renderHook(() => useField(form, 'name'), {wrapper});

        result.current.onBlur();

        await applyChanges();
        rerender();

        expect(result.current.touched).toBe(true);
    });

    it('should mark field as focused when onFocus is called', async () => {
        const {wrapper, applyChanges} = createTestScope();
        const form = createTestForm();

        const {result, rerender} = renderHook(() => useField(form, 'name'), {wrapper});

        result.current.onFocus();

        await applyChanges();
        rerender();

        expect(result.current.focused).toBe(true);
    });

    it('should return nested fields', async () => {
        const {wrapper, applyChanges} = createTestScope();
        const form = createTestForm();

        const {result, rerender} = renderHook(() => useField(form, 'nested.foo'), {wrapper});

        result.current.onChange('nested field value');

        await applyChanges();
        rerender();

        expect(result.current.value).toBe('nested field value');
    });

    it('should return fields in arrays', async () => {
        const {scope, wrapper, applyChanges} = createTestScope();
        const form = createTestForm();

        await allSettled(form.patch, {
            scope,
            params: {
                array: [{foo: 'initial value'}],
            },
        });

        const {result, rerender} = renderHook(() => useField(form, 'array.0.foo'), {wrapper});

        expect(result.current.value).toBe('initial value');

        result.current.onChange('new value');

        await applyChanges();
        rerender();

        expect(result.current.value).toBe('new value');
    });

    it('should return dirty state for a field inside a dirty array', async () => {
        const form = createForm<{items: {name: string}[]}>({
            initialValues: {items: [{name: 'initial'}]},
        });
        const {scope, wrapper} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'items.0.name', value: 'changed'}});

        const {result} = renderHook(() => useField(form, 'items.0.name'), {wrapper});

        expect(result.current.dirty).toBe(true);
    });

    it('should return field isValid when errors are set', () => {
        const form = createTestForm();
        const {wrapper} = createTestScope([
            [form.$errors, {email: [{name: 'error', type: 'email', message: 'email must be a valid email'}]}],
            [form.$submitCount, 1],
        ]);
        const {result} = renderHook(() => useField(form, 'email'), {wrapper});

        expect(result.current.isValid).toBe(false);
    });

    it('should return field validationState when errors are set', () => {
        const form = createTestForm();
        const {wrapper} = createTestScope([
            [form.$errors, {email: [{name: 'error', type: 'email', message: 'email must be a valid email'}]}],
            [form.$submitCount, 1],
        ]);
        const {result} = renderHook(() => useField(form, 'email'), {wrapper});

        expect(result.current.validationState).toBe('invalid');
    });

    it('should return field errors when errors are set', () => {
        const fieldError = {name: 'error', type: 'email', message: 'email must be a valid email'};
        const form = createTestForm();
        const {wrapper} = createTestScope([
            [form.$errors, {email: [fieldError]}],
            [form.$submitCount, 1],
        ]);
        const {result} = renderHook(() => useField(form, 'email'), {wrapper});

        expect(result.current.errors?.[0]).toEqual(fieldError);
    });

    it('should return errorMessage when errors are set', () => {
        const form = createTestForm();
        const {wrapper} = createTestScope([
            [form.$errors, {email: [{name: 'error', type: 'email', message: 'email must be a valid email'}]}],
            [form.$submitCount, 1],
        ]);
        const {result} = renderHook(() => useField(form, 'email'), {wrapper});

        expect(result.current.errorMessage).toBe('email must be a valid email');
    });
});
