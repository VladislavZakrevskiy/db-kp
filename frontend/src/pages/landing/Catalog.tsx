import "@fontsource/literata/500.css";
import { Skeleton } from "@gravity-ui/uikit";
import type { ReactNode } from "react";

import { clinic } from "./content";
import "./directory.css";
import "./landing.css";

export function Phone() {
  return (
    <div className="landing-phone">
      Запись только по телефону
      <a className="landing-tel" href={clinic.tel}>{clinic.phone}</a>
    </div>
  );
}

function DirectorySkeleton() {
  return (
    <div className="landing-directory" role="status" aria-label="Загружаем расписание">
      <div className="landing-doctors" aria-hidden="true">
        {[70, 54, 80, 66, 74, 58].map((width) => (
          <div className="landing-doctor-placeholder" key={width}>
            <Skeleton width="34%" height={13} />
            <Skeleton width={`${width}%`} height={21} />
          </div>
        ))}
      </div>
      <div className="landing-profile">
        <div className="landing-line"><Skeleton variant="text" width="30%" /></div>
        <div className="landing-name landing-line">
          <Skeleton variant="text" width="76%" />
        </div>
        <Phone />
        <div className="landing-date landing-line">
          <Skeleton variant="text" width="56%" />
        </div>
        <div className="landing-shifts">
          <Skeleton variant="text" width="38%" />
        </div>
        <div className="landing-times-title">Свободное время</div>
        <div className="landing-times" aria-hidden="true">
          {Array.from({ length: 30 }, (_, index) => (
            <Skeleton key={index} variant="text" width={48} />
          ))}
        </div>
      </div>
    </div>
  );
}

export function Catalog({ filters, children }: { filters?: ReactNode; children?: ReactNode }) {
  return (
    <section className="landing-catalog" id="doctors" aria-labelledby="directory-title">
      <div className="landing-heading">
        <h1 id="directory-title">Наши врачи</h1>
        <div className="landing-filters">
          {filters ?? <><Skeleton size="xl" /><Skeleton size="xl" /></>}
        </div>
      </div>
      {children ?? <DirectorySkeleton />}
    </section>
  );
}

export function LandingPending() {
  return (
    <div className="landing">
      <div className="landing-head" aria-hidden="true">
        <Skeleton width={112} height={30} />
        <div className="landing-actions"><Skeleton width={128} height={18} /></div>
      </div>
      <Catalog />
    </div>
  );
}
