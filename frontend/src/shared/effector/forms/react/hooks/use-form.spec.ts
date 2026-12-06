/**
 * Источник: @tplatform/effector/src/forms/react/hooks/use-form.spec.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: React-хуки форм закреплены тестами (V-10, FE-04).
 * cut: ничего.
 * changed: @rstest/core → vitest; rs → vi; expect-type → expectTypeOf из vitest.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {act, renderHook} from '@testing-library/react';
import {allSettled, createWatch} from 'effector';
import {describe, expect, it, vi} from "vitest";

import {createTestForm} from '../../__mocks__/create-test-form.mock';
import {createTestScope} from '../../__mocks__/create-test-scope.mock';
import {useForm} from './use-form';

describe('useForm', () => {
    it('should return form fields, isSubmitted and onSubmit', () => {
        const {wrapper} = createTestScope();
        const form = createTestForm();

        const {result} = renderHook(() => useForm(form), {wrapper});

        expect(result.current.onSubmit).toBeInstanceOf(Function);
        expect(result.current.isSubmitted).toBe(false);
    });

    it('should call form.submit when onSubmit is triggered', async () => {
        const {wrapper, applyChanges} = createTestScope();
        const form = createTestForm();

        const submitWatcher = vi.fn();
        createWatch({unit: form.submit, fn: submitWatcher});

        const {result} = renderHook(() => useForm(form), {wrapper});

        await act(async () => {
            result.current.onSubmit();
            await applyChanges();
        });

        expect(submitWatcher).toHaveBeenCalled();

        expect(result.current.isSubmitted).toBe(true);
    });

    it('should reflect the form isSubmitted state', async () => {
        const {scope, wrapper} = createTestScope();
        const form = createTestForm();

        const {result, rerender} = renderHook(() => useForm(form), {wrapper});

        expect(result.current.isSubmitted).toBe(false);

        await allSettled(form.submit, {scope});
        rerender();

        expect(result.current.isSubmitted).toBe(true);
    });

    it('should reflect the form isDirty state', async () => {
        const {scope, wrapper} = createTestScope();
        const form = createTestForm();

        const {result, rerender} = renderHook(() => useForm(form), {wrapper});

        expect(result.current.isDirty).toBe(false);

        await allSettled(form.change, {scope, params: {path: 'name', value: 'Foo'}});
        rerender();

        expect(result.current.isDirty).toBe(true);

        await allSettled(form.reset, {scope});
        rerender();

        expect(result.current.isDirty).toBe(false);
    });
});
