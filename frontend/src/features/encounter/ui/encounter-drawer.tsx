import { useState, type ReactNode } from "react";
import { Tab, TabList, TabProvider } from "@gravity-ui/uikit";

import { Drawer } from "../../../shared/ui";

function Tabs({
  value,
  onUpdate,
  items,
}: {
  value: string;
  onUpdate: (value: string) => void;
  items: EncounterTab[];
}) {
  return (
    <TabProvider value={value} onUpdate={onUpdate}>
      <TabList size="m">
        {items.map((item) => (
          <Tab key={item.value} value={item.value}>
            {item.label}
          </Tab>
        ))}
      </TabList>
    </TabProvider>
  );
}

export type EncounterTab = {
  value: string;
  label: string;
  content: ReactNode;
};

export function EncounterDrawer({
  open,
  onClose,
  title,
  summary,
  children,
  tabs,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  summary: ReactNode;
  children?: ReactNode;
  tabs: EncounterTab[];
  footer: ReactNode;
}) {
  const [tab, setTab] = useState(tabs[0]?.value ?? "protocol");

  return (
    <Drawer open={open} onClose={onClose} title={title} footer={footer}>
      <p className="drawer-summary">{summary}</p>
      {children}
      <Tabs value={tab} onUpdate={setTab} items={tabs} />
      {tabs.map((item) => (
        <section
          key={item.value}
          role="tabpanel"
          aria-label={item.label}
          hidden={item.value !== tab}
        >
          {item.content}
        </section>
      ))}
    </Drawer>
  );
}
