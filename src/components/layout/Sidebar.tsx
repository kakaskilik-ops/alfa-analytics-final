import { useSiteRole } from "@/lib/siteRole";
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

interface SidebarProps {
  active: Section;
  onChange: (section: Section) => void;
}

export default function Sidebar({ active, onChange }: SidebarProps) {
  const role = useSiteRole();
  return (
    <aside className="border-b border-ink-800 bg-ink-900/80 backdrop-blur md:sticky md:top-0 md:flex md:h-screen md:w-64 md:shrink-0 md:flex-col md:self-start md:border-b-0 md:border-r">
      <div className="px-5 pb-4 pt-5 md:px-6 md:pb-6 md:pt-7">
        <Logo />
      </div>

      <nav
        aria-label="Основная навигация"
        className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-1 md:flex-col md:overflow-visible md:px-4 md:pb-0"
      >
        {NAV_ITEMS.filter(
          (v) => role === "owner" || !["smm", "reports"].includes(v.id),
        ).map(({ id, label, icon: Icon, subtitle }) => {
          const isActive = active === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onChange(id)}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "group relative flex shrink-0 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors duration-200 md:w-full",
                id === "reports" && "md:mt-auto md:mb-4",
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
    </aside>
  );
}
