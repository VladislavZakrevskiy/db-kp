import { EncounterWork, useLiveList } from "../../../features";
import { api } from "../../../shared/api";
import { fmt } from "../../../shared/lib";
import { Btn, Notice, Pages, Panel, Table } from "../../../shared/ui";

export type EncounterProps = {
  doctor: string;
  name?: string;
  revision: number;
  onSaved: () => void;
  onOpenEncounter: (name: string) => void;
  onReferral: (name: string) => void;
  onPatient: (patient: string) => void;
};

export function EncounterPanel({
  doctor,
  name,
  revision,
  onSaved,
  onOpenEncounter,
  onReferral,
  onPatient,
}: EncounterProps) {
  const encounters = useLiveList({
    load: api.encounters,
    query: { doctor },
    revision,
  });

  return (
    <>
      <Panel title="Мои приёмы и переданная работа">
        <Notice error={encounters.error} />
        <Table
          cols={["Начат (МСК)", "Состояние", "Действие"]}
          rows={encounters.items.map((e) => [
            fmt(e.openedAt),
            e.closedAt ? "Закрыт" : "Открыт",
            <Btn
              ariaLabel={`Открыть приём, начатый ${fmt(e.openedAt)}`}
              onClick={() => {
                if (e.name) onOpenEncounter(e.name);
              }}
            >
              Открыть приём
            </Btn>,
          ])}
          loading={encounters.loading}
          error={encounters.error}
          empty="Приёмов нет"
          emptyAction={{ label: "Обновить рабочее место", onClick: encounters.reload }}
        />
        <Pages p={encounters} />
      </Panel>
      {name && (
        <EncounterWork
          key={name}
          name={name}
          doctor={doctor}
          revision={revision}
          onSaved={onSaved}
          onReferral={onReferral}
          onPatient={onPatient}
        />
      )}
    </>
  );
}
