import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  notFound,
  redirect,
  type RouterHistory,
  Outlet,
} from "@tanstack/react-router";

import { requireAccess } from "./auth";
import { Guarded } from "./guarded";
import { LandingPage, LoginPage, CabinetPage, AboutPage } from "./lazy-pages";
import {
  doctorSearch,
  ForbiddenPage,
  loginSearch,
  NotFoundPage,
  openDoctorEntity,
  registrarSearch,
  RoutePending,
} from "./routes";
import { SessionAlert } from "./session-alert";
import { FatalError, Page } from "./ui";
import { Workplace } from "./workplace";
import { LandingPending } from "../pages/landing/Catalog";

const ROUTE_STATE = {
  pendingComponent: RoutePending,
  errorComponent: FatalError,
};

const ADMIN_SECTIONS = [
  "staff",
  "transfers",
  "audit",
  "snapshots",
  "analytics",
] as const;

export function createAppRouter(history?: RouterHistory) {
  const root = createRootRoute({
    component: () => (
      <>
        <SessionAlert />
        <Outlet />
      </>
    ),
    errorComponent: FatalError,
    notFoundComponent: NotFoundPage,
  });

  const indexRoute = createRoute({
    getParentRoute: () => root,
    path: "/",
    ...ROUTE_STATE,
    component: () => (
      <Page fallback={<LandingPending />}>
        <LandingPage />
      </Page>
    ),
  });

  const loginRoute = createRoute({
    getParentRoute: () => root,
    path: "/login",
    validateSearch: loginSearch,
    ...ROUTE_STATE,
    component: () => (
      <Page>
        <LoginPage />
      </Page>
    ),
  });

  const patientRoute = createRoute({
    getParentRoute: () => root,
    path: "/patient",
    ...ROUTE_STATE,
    component: lazyRouteComponent(() => import("../pages/patient/Patient"), "Patient"),
  });

  function patientPath<const Path extends string>(path: Path) {
    return createRoute({ getParentRoute: () => patientRoute, path });
  }

  const forbiddenRoute = createRoute({
    getParentRoute: () => root,
    path: "/forbidden",
    ...ROUTE_STATE,
    component: () => (
      <Page>
        <ForbiddenPage />
      </Page>
    ),
  });

  const aboutRoute = createRoute({
    getParentRoute: () => root,
    path: "/about",
    ...ROUTE_STATE,
    component: () => (
      <Page>
        <AboutPage />
      </Page>
    ),
  });

  const cabinetRoute = createRoute({
    getParentRoute: () => root,
    path: "/cabinet",
    beforeLoad: requireAccess(),
    ...ROUTE_STATE,
    component: () => (
      <Guarded>
        <Page>
          <CabinetPage />
        </Page>
      </Guarded>
    ),
  });

  const registrarRoute = createRoute({
    getParentRoute: () => root,
    path: "/registrar",
    validateSearch: registrarSearch,
    beforeLoad: requireAccess("registrar"),
    ...ROUTE_STATE,
    component: () => <Workplace role="registrar" />,
  });

  const doctorRoute = createRoute({
    getParentRoute: () => root,
    path: "/doctor",
    validateSearch: doctorSearch,
    beforeLoad: requireAccess("doctor"),
    ...ROUTE_STATE,
    component: () => <Workplace role="doctor" />,
  });

  const doctorEncounterRoute = createRoute({
    getParentRoute: () => root,
    path: "/doctor/encounters/$id",
    validateSearch: doctorSearch,
    beforeLoad: openDoctorEntity("encounter"),
    ...ROUTE_STATE,
  });

  const doctorPatientRoute = createRoute({
    getParentRoute: () => root,
    path: "/doctor/patients/$id",
    validateSearch: doctorSearch,
    beforeLoad: openDoctorEntity("patient"),
    ...ROUTE_STATE,
  });

  const doctorReferralRoute = createRoute({
    getParentRoute: () => root,
    path: "/doctor/referrals/$id",
    validateSearch: doctorSearch,
    beforeLoad: openDoctorEntity("referral"),
    ...ROUTE_STATE,
  });

  const adminRoute = createRoute({
    getParentRoute: () => root,
    path: "/admin",
    beforeLoad: (ctx) => {
      requireAccess("admin")(ctx);

      if (!new URLSearchParams(ctx.location.searchStr).has("tab")) {
        throw redirect({
          to: "/admin/$section",
          params: { section: "staff" },
          replace: true,
        });
      }
    },
    ...ROUTE_STATE,
    component: () => <Workplace role="admin" />,
  });

  const adminSectionRoute = createRoute({
    getParentRoute: () => root,
    path: "/admin/$section",
    beforeLoad: (ctx) => {
      if (!(ADMIN_SECTIONS as readonly string[]).includes(ctx.params.section)) {
        throw notFound();
      }

      requireAccess("admin")(ctx);
    },
    ...ROUTE_STATE,
    component: () => <Workplace role="admin" />,
  });

  return createRouter({
    history,
    defaultPreload: "intent",
    routeTree: root.addChildren([
      indexRoute,
      loginRoute,
      patientRoute.addChildren([
        patientPath("/"),
        patientPath("login"),
        patientPath("register"),
        patientPath("recover"),
        patientPath("profile"),
        patientPath("health"),
        patientPath("book"),
        patientPath("appointments"),
        patientPath("appointments/$id"),
      ]),
      aboutRoute,
      forbiddenRoute,
      cabinetRoute,
      registrarRoute,
      doctorRoute,
      doctorEncounterRoute,
      doctorPatientRoute,
      doctorReferralRoute,
      adminRoute,
      adminSectionRoute,
    ]),
  });
}

export const router = createAppRouter();

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
