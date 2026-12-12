import { Button, Select, Skeleton } from "@gravity-ui/uikit";
import { fmt } from "../../../shared/lib";
import { InlineError } from "../../../shared/ui";
import type { ServiceState } from "../model/use-service";
import { describeTerms } from "../model/service-slots";
import "./service-picker.css";

export function ServicePicker({
  state,
  locked,
  resetTime,
  reload,
}: {
  state: ServiceState;
  locked: boolean;
  resetTime: () => void;
  reload: () => void;
}) {
  const { catalog, courses, code, stepName, select, previous, terms, snapshot } = state;
  const items = catalog.data?.items ?? [];
  const steps = (courses.data?.items ?? []).flatMap((course) =>
    course.status !== "ACTIVE"
      ? []
      : (course.steps ?? []).flatMap((step) =>
          step.status === "AVAILABLE" && !step.appointment && step.etag && step.name && course.code
            ? [
                {
                  value: step.name,
                  code: course.code,
                  content: `${course.displayName} · шаг ${step.ordinal} из ${course.steps?.length} · ${fmt(step.window?.startsAt)} — ${fmt(step.window?.endsAt)}`,
                },
              ]
            : [],
        ),
  );
  const selected = steps.find((s) => s.value === stepName);
  const error = state.error || catalog.error || courses.error;
  return (
    <div className="reg-interval reg-service">
      {!snapshot && (
        <>
          Услуга или шаг курса (необязательно)
          {catalog.loading && !code ? (
            <Skeleton size="l" width="100%" />
          ) : (
            <Select
              width="max"
              size="l"
              filterable
              aria-label="Услуга или шаг курса"
              disabled={locked}
              value={[stepName || (code ? `service:${code}` : "ordinary")]}
              options={[
                { value: "ordinary", content: "Обычный приём без услуги" },
                ...steps,
                ...items.map(({ service, price }) => ({
                  value: `service:${service?.code}`,
                  content: `${service?.displayName}${service?.requiresReferral ? " · нужен шаг курса" : !price ? " · нет цены" : ""}`,
                  disabled: !price || service?.requiresReferral || service?.active === false,
                })),
              ]}
              onUpdate={([value]) => {
                const step = steps.find((s) => s.value === value);
                const next = step?.code ?? (value?.startsWith("service:") ? value.slice(8) : "");
                select({
                  code: next,
                  step: step?.value,
                  accepted: items.find((t) => t.service?.code === next),
                });
                resetTime();
              }}
            />
          )}
          {courses.loading && <Skeleton variant="text" width="80%" />}
          {courses.data && !steps.length && <span>Нет доступных шагов курса.</span>}
          {catalog.data && !items.length && <span>На эту дату нет услуг.</span>}
          {selected && <strong>{selected.content} · МСК</strong>}
          {code && !state.loading && !state.error && (
            <span>На доске — только врачи с допуском и свободным временем для услуги.</span>
          )}
        </>
      )}
      {state.loading && <Skeleton size="l" width="100%" />}
      {previous && terms && (
        <div role="alert">
          Условия изменились. Было: {describeTerms(previous.price, previous.version)}. Стало:{" "}
          {describeTerms(terms.price, terms.version)}.
          <Button
            disabled={locked}
            onClick={() => select({ code, step: stepName, accepted: terms })}
          >
            Подтвердить новые условия
          </Button>
        </div>
      )}
      {error && (
        <>
          <InlineError>{error}</InlineError>
          <Button disabled={locked} onClick={reload}>
            Обновить данные
          </Button>
        </>
      )}
    </div>
  );
}

export function ServiceSummary({ state }: { state: ServiceState }) {
  const { snapshot, terms } = state;
  const service = snapshot ?? terms?.service;
  if (!service) return null;
  return (
    <div className="reg-source">
      <strong>
        {service.displayName}
        {snapshot?.ordinal ? ` · шаг ${snapshot.ordinal}` : ""}
      </strong>
      <p>{describeTerms(snapshot ?? terms?.price, snapshot?.version ?? terms?.version)}</p>
      <p>ул. Примерная, 1 · МСК</p>
      {snapshot ? (
        <p>При переносе условия сохраняются.</p>
      ) : (
        terms?.service?.preparation && <p>Подготовка: {terms.service.preparation}</p>
      )}
      {snapshot?.needsAttention && (
        <InlineError>Проверьте допуск врача перед переносом.</InlineError>
      )}
    </div>
  );
}
