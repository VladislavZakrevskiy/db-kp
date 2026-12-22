import { Button } from "@gravity-ui/uikit";
import { useState } from "react";

import { encounterCommands } from "../../../features";
import { useLiveList } from "../../../shared/lib/live";
import { api } from "../../../shared/api";
import { fmt, useAction } from "../../../shared/lib";
import { Confirm, Field, Form, Notice, Pages } from "../../../shared/ui";
import type { VisitDraft } from "./protocol";
import { ListSkeleton } from "./loading";

type OrdersProps = {
  name: string;
  tab: string;
  revision: number;
  editable: boolean;
  draft: VisitDraft;
  update: (values: Partial<VisitDraft>) => void;
  onReferral: (name: string) => void;
  onSaved: () => void;
};

export function Orders({
  name,
  tab,
  revision,
  editable,
  draft,
  update,
  onReferral,
  onSaved,
}: OrdersProps) {
  const rx = tab === "rx";
  const results = tab === "results";
  const prescriptions = useLiveList({
    load: api.prescriptions,
    query: rx ? { encounter: name } : null,
    revision,
  });
  const referrals = useLiveList({
    load: api.referrals,
    query: results || tab === "refs" ? { encounter: name } : null,
    revision,
  });
  const list = rx ? prescriptions : referrals;
  const action = useAction();
  const [cancel, setCancel] = useState<{ name: string; etag: string; label: string }>();
  const [reason, setReason] = useState("");
  const text = rx ? draft.prescription : draft.study;
  const cancelLabel = rx ? "Отменить назначение" : "Отменить направление";
  if (tab === "protocol" || tab === "courses") return null;

  return (
    <div role="tabpanel" aria-label={rx ? "Назначения" : results ? "Результаты" : "Направления"}>
      {editable && !results && (
        <Form
          onSubmit={() =>
            action.run(async () => {
              if (rx) {
                await encounterCommands.createPrescription({ resource: { encounter: name, text } });
                update({ prescription: "" });
              } else {
                const ref = await encounterCommands.createReferral({
                  resource: { encounter: name, study: text },
                });
                update({ study: "" });
                if (ref.name) onReferral(ref.name);
              }
              onSaved();
            })
          }
        >
          <Field
            label={rx ? "Препарат, дозировка, способ и длительность" : "Наименование исследования"}
            required
            area={rx}
            disabled={action.busy}
            value={text}
            onChange={(value) => update(rx ? { prescription: value } : { study: value })}
          />
          <Button
            type="submit"
            size="l"
            view="action"
            loading={action.busy}
            disabled={!text.trim()}
          >
            {rx ? "Оформить назначение" : "Оформить направление"}
          </Button>
        </Form>
      )}
      <Notice error={list.error || (!cancel ? action.error : undefined)} />
      {list.loading && <ListSkeleton rows={2} />}
      {!list.loading && !list.error && !list.items.length && (
        <p>{rx ? "Назначений нет" : "Направлений нет"}</p>
      )}
      <ul className="dr-list" hidden={list.loading}>
        {list.items.map((item) => {
          const label = ("study" in item ? item.study : "text" in item ? item.text : "") ?? "";
          return (
            <li key={item.name}>
              <strong>{label}</strong>
              <span>
                {item.cancelledAt
                  ? `Отменено ${fmt(item.cancelledAt)} · ${item.cancelReason}`
                  : "Действует"}
              </span>
              <div className="dr-actions">
                {!rx && (
                  <Button disabled={!item.name} onClick={() => item.name && onReferral(item.name)}>
                    {results ? "Открыть результаты" : "К результатам"}
                  </Button>
                )}
                {editable && !results && !item.cancelledAt && item.name && item.etag && (
                  <Button
                    view="flat-danger"
                    aria-label={`Выбрать для отмены ${rx ? "назначения" : "направления"}: ${label}`}
                    onClick={() => {
                      if (item.name && item.etag)
                        setCancel({ name: item.name, etag: item.etag, label });
                    }}
                  >
                    Выбрать для отмены
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <Pages p={list} />
      {cancel && (
        <Confirm
          open
          title={`${cancelLabel}?`}
          confirmLabel={cancelLabel}
          disabled={!reason.trim()}
          busy={action.busy}
          onClose={() => {
            setCancel(undefined);
            setReason("");
          }}
          onConfirm={() =>
            action.run(async () => {
              const command = rx
                ? encounterCommands.cancelPrescription
                : encounterCommands.cancelReferral;
              await command(cancel.name, { etag: cancel.etag, reason });
              setCancel(undefined);
              setReason("");
              onSaved();
            })
          }
        >
          <p>
            «{cancel.label}» перестанет действовать. Причина останется в истории приёма.
          </p>
          <Field label="Причина отмены" required value={reason} onChange={setReason} />
          <Notice error={action.error} />
        </Confirm>
      )}
    </div>
  );
}
