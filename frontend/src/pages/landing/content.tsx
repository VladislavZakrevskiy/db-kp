import {
  Droplet,
  Ear,
  HeartPulse,
  Microscope,
  Molecule,
  Persons,
  Pill,
  Stethoscope,
} from "@gravity-ui/icons";

export function RhythmLine({ className = "" }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 520 24"
      role="presentation"
      aria-hidden="true"
      preserveAspectRatio="none"
    >
      <line
        x1="0"
        y1="12"
        x2="520"
        y2="12"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      {Array.from({ length: 13 }, (_, i) => (
        <line
          key={i}
          x1={i * 43.3}
          y1={i % 3 === 0 ? 4 : 8}
          x2={i * 43.3}
          y2={i % 3 === 0 ? 20 : 16}
          stroke="currentColor"
          strokeWidth="1.5"
        />
      ))}
    </svg>
  );
}

export const clinic = {
  name: "РИТМ",
  tagline: "Амбулаторная клиника · приём по записи",
  phone: "+7 800 000-00-00",
  tel: "tel:+78000000000",
  address: "ул. Примерная, 1",
  hours: "Пн–Вс, 08:00–20:00, МСК",
};

export const trust = [
  {
    index: "01",
    title: "Время закрепляется за вами",
    text: "Пока вы не отменили запись, этот интервал никто не займёт. Перенос освобождает прежнее время и занимает новое — два пациента на одно время не попадают.",
  },
  {
    index: "02",
    title: "Карту видят только те, кто вас ведёт",
    text: "Врач открывает историю в рамках вашего приёма или направления. Регистратор и администратор не читают медицинские тексты.",
  },
  {
    index: "03",
    title: "У изменений есть автор и время",
    text: "Запись, перенос и отмена сохраняются с тем, кто и когда их сделал. Спор «я не отменял» решается по факту, а не по памяти.",
  },
];

export const specialties = [
  {
    icon: <Stethoscope width={20} height={20} />,
    name: "Терапия",
    text: "Температура, кашель, слабость, справки и направления к узким специалистам.",
  },
  {
    icon: <HeartPulse width={20} height={20} />,
    name: "Кардиология",
    text: "Давление, перебои в работе сердца, одышка, боли в груди.",
  },
  {
    icon: <Molecule width={20} height={20} />,
    name: "Неврология",
    text: "Головная боль, головокружение, нарушение сна и памяти.",
  },
  {
    icon: <Droplet width={20} height={20} />,
    name: "Дерматология",
    text: "Сыпь, зуд, изменения кожи, волос и ногтей.",
  },
  {
    icon: <Ear width={20} height={20} />,
    name: "ЛОР",
    text: "Боль в горле, заложенный нос, боль в ухе, снижение слуха.",
  },
  {
    icon: <Microscope width={20} height={20} />,
    name: "Эндокринология",
    text: "Щитовидная железа, постоянная усталость, резкие изменения веса.",
  },
  {
    icon: <Persons width={20} height={20} />,
    name: "Гинекология",
    text: "Плановое наблюдение, дискомфорт, вопросы цикла.",
  },
  {
    icon: <Pill width={20} height={20} />,
    name: "Урология",
    text: "Боль при мочеиспускании, боли в пояснице, профилактический осмотр.",
  },
];
