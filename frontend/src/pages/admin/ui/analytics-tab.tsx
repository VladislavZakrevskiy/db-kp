import { Analytics } from "./analytics";

export function AnalyticsTab({ revision }: { revision: number }) {
  return <Analytics revision={revision} />;
}
