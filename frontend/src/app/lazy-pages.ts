import { lazy } from "react";

export const LandingPage = lazy(() =>
  import("../pages/LandingPage").then((m) => ({ default: m.LandingPage })),
);
export const AboutPage = lazy(() =>
  import("../pages/AboutPage").then((m) => ({ default: m.AboutPage })),
);
export const LoginPage = lazy(() =>
  import("../pages/login").then((m) => ({ default: m.LoginPage })),
);
export const CabinetPage = lazy(() =>
  import("../pages/cabinet").then((m) => ({ default: m.CabinetPage })),
);
export const Registrar = lazy(() =>
  import("../pages/registrar").then((m) => ({ default: m.Registrar })),
);
export const Doctor = lazy(() =>
  import("../pages/doctor").then((m) => ({ default: m.Doctor })),
);
export const AdminPage = lazy(() =>
  import("../pages/admin").then((m) => ({ default: m.AdminPage })),
);
