import { useSiteRole } from "@/lib/siteRole";
import { useEffect, useRef, useState } from "react";
import {
  Bot,
  Gem,
  TrendingUp,
  Activity,
  Database,
  Radar,
  ChartNoAxesCombined,
  Download,
  FileText,
  ArrowUp,
  ArrowDown,
  Settings2,
  X,
  type LucideIcon,
} from "lucide-react";
import Logo from "@/components/brand/Logo";

import { cn } from "@/lib/cn";

export type Section =
  | "market"
  | "metals"
  | "sources"
  | "ai"
  | "analytics"
  | "news"
  | "monitor"
  | "alfa-index"
  | "reports"
  | "tenders"
  | "smm";

const NAV_ITEMS: {
  id: Section;
  label: string;
  icon: LucideIcon;
  subtitle?: string;
}[] = [
  { id: "market", label: "Главная", icon: TrendingUp },
  { id: "metals", label: "Металлы", icon: Gem },
  {
    id: "alfa-index",
    label: "ALFA INDEX",
    subtitle: "Собственные рыночные оценки",
    icon: ChartNoAxesCombined,
  },
  { id: "analytics", label: "Аналитика", icon: TrendingUp },
  { id: "news", label: "Новости", icon: Activity },
  { id: "monitor", label: "Монитор рынка", icon: Radar },
  { id: "tenders", label: "Тендеры", icon: FileText },
  { id: "sources", label: "Источники", icon: Database },
  { id: "ai", label: "ИИ-аналитик", icon: Bot },
  { id: "smm", label: "SMM · личный кабинет", icon: Database },
  { id: "reports", label: "Скачать отчёты", icon: Download },
];
const ORDER_KEY = "alfa-navigation-order-v1";
const DEFAULT_ORDER = NAV_ITEMS.map((item) => item.id);
function readOrder(): Section[] {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(ORDER_KEY) ?? "null",
    );
    if (!Array.isArray(saved)) return DEFAULT_ORDER;
    const valid = saved.filter((id): id is Section =>
      DEFAULT_ORDER.includes(id),
    );
    return [...new Set([...valid, ...DEFAULT_ORDER])];
  } catch {
    return DEFAULT_ORDER;
  }
}

function OrderDialog({
  items,
  move,
  reset,
  close,
}: {
  items: typeof NAV_ITEMS;
  move: (id: Section, direction: -1 | 1) => void;
  reset: () => void;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    dialog.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.body.style.overflow = overflow;
      opener?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="navigation-order-title"
      onCancel={close}
      className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-xl border border-ink-700 bg-ink-900 p-4 text-ink-100 shadow-2xl backdrop:bg-black/70"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="navigation-order-title" className="font-semibold">
          Порядок вкладок
        </h2>
        <button
          type="button"
          aria-label="Закрыть настройку вкладок"
          onClick={close}
          className="rounded p-3 hover:bg-ink-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <p className="mb-3 text-xs text-ink-400">
        Поднимайте и опускайте вкладки стрелками. Порядок сохраняется в этом
        браузере.
      </p>
      <ol className="divide-y divide-ink-800">
        {items.map((item, index) => (
          <li
            key={item.id}
            className="flex min-h-12 items-center justify-between gap-2 py-1"
          >
            <span className="min-w-0 text-sm">{item.label}</span>
            <div className="flex shrink-0 gap-1">
              <button
                type="button"
                aria-label={`Поднять: ${item.label}`}
                disabled={index === 0}
                onClick={() => move(item.id, -1)}
                className="rounded p-3 text-brand-400 hover:bg-ink-800 disabled:opacity-20"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label={`Опустить: ${item.label}`}
                disabled={index === items.length - 1}
                onClick={() => move(item.id, 1)}
                className="rounded p-3 text-brand-400 hover:bg-ink-800 disabled:opacity-20"
              >
                <ArrowDown className="h-4 w-4" />
              </button>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-4 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={reset}
          className="text-xs text-ink-400 hover:text-ink-100"
        >
          Вернуть исходный порядок
        </button>
        <button
          type="button"
          onClick={close}
          className="rounded-lg bg-brand-500/15 px-5 py-2 text-sm text-brand-400"
        >
          Готово
        </button>
      </div>
    </dialog>
  );
}

interface SidebarProps {
  active: Section;
  onChange: (section: Section) => void;
}

export default function Sidebar({ active, onChange }: SidebarProps) {
  const role = useSiteRole();
  const [order, setOrder] = useState(readOrder);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    try {
      localStorage.setItem(ORDER_KEY, JSON.stringify(order));
    } catch {
      /* Reordering still works when browser storage is unavailable. */
    }
  }, [order]);
  const items = order
    .map((id) => NAV_ITEMS.find((item) => item.id === id)!)
    .filter(
      (item) => role === "owner" || !["smm", "reports"].includes(item.id),
    );
  const move = (id: Section, direction: -1 | 1) => {
    const neighbor =
      items[items.findIndex((item) => item.id === id) + direction];
    if (!neighbor) return;
    setOrder((previous) => {
      const next = [...previous],
        a = next.indexOf(id),
        b = next.indexOf(neighbor.id);
      [next[a], next[b]] = [next[b], next[a]];
      return next;
    });
  };
  return (
    <aside className="border-b border-ink-800 bg-ink-900/80 backdrop-blur md:sticky md:top-0 md:flex md:h-screen md:w-64 md:shrink-0 md:flex-col md:self-start md:border-b-0 md:border-r">
      <div className="px-5 pb-4 pt-5 md:px-6 md:pb-6 md:pt-7">
        <Logo />
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="mt-3 flex items-center gap-2 text-xs text-ink-400 hover:text-brand-400"
        >
          <Settings2 className="h-3.5 w-3.5" />
          Порядок вкладок
        </button>
      </div>

      <nav
        aria-label="Основная навигация"
        className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-1 md:flex-col md:overflow-visible md:px-4 md:pb-0"
      >
        {items.map(({ id, label, icon: Icon, subtitle }, index) => {
          const isActive = active === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onChange(id)}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "group relative flex shrink-0 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors duration-200 md:w-full",
                id === "reports" &&
                  index === items.length - 1 &&
                  "md:mt-auto md:mb-4",
                isActive
                  ? "bg-brand-500/10 text-brand-400 ring-1 ring-inset ring-brand-500/20"
                  : "text-ink-300 hover:bg-ink-800 hover:text-ink-100",
              )}
            >
              {isActive && (
                <span className="absolute inset-y-2 left-0 hidden w-0.5 rounded-full bg-brand-500 md:block" />
              )}
              <Icon className="h-[18px] w-[18px] shrink-0" />
              <span className="text-left">
                {label}
                {subtitle && (
                  <span className="mt-0.5 block text-[10px] font-normal text-ink-400">
                    {subtitle}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </nav>

      <div className="hidden border-t border-ink-800 p-5 md:block">
        <p className="mt-3 text-xs leading-relaxed text-ink-400">
          Только подтверждённые котировки. Расчётные оценки не гарантируют цену
          сделки.
        </p>
      </div>
      {editing && (
        <OrderDialog
          items={items}
          move={move}
          reset={() => setOrder(DEFAULT_ORDER)}
          close={() => setEditing(false)}
        />
      )}
    </aside>
  );
}
