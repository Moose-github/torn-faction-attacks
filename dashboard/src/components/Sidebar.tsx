import React from "react";
import { Coins, Ghost, CalendarClock, ChevronDown, ChevronRight, TrendingUp, Swords, Beaker, Award, Users, Menu, MessagesSquare, X } from "lucide-react";
import { WarSummary, WarType } from "../api";
import { useChainWatchLive } from "../hooks/ChainWatchLiveProvider";
import { EmptyState } from "./Common";
import { formatDate } from "../utils/format";
import { displayWarStatus } from "../utils/members";
import type { AppView } from "../routes";

type SidebarGroupId = "members" | "recordedWars" | "miscellaneous" | "admin";

export function Sidebar({
  warType,
  onWarTypeChange,
  view,
  onViewChange: openView,
  wars,
  selectedWarName,
  isLoadingWars,
  dashboardIcon,
  warRoomIcon,
  retaliationIcon,
  memberIcon,
  lifestyleIcon,
  miscIcon,
  tradeScoutIcon,
  arrestScoutIcon,
  bookStrategyIcon,
  warPayoutsIcon,
  stockMarketIcon,
  dataHealthIcon,
  adminIcon,
  isAdmin,
  onWarSelect: openWar,
  onRecordedWarsOpenChange,
}: {
  warType: WarType;
  onWarTypeChange: (value: WarType) => void;
  view: AppView;
  onViewChange: (view: AppView) => void;
  wars: WarSummary[];
  selectedWarName: string | null;
  isLoadingWars: boolean;
  dashboardIcon: React.ReactNode;
  warRoomIcon: React.ReactNode;
  retaliationIcon: React.ReactNode;
  memberIcon: React.ReactNode;
  lifestyleIcon: React.ReactNode;
  miscIcon: React.ReactNode;
  tradeScoutIcon: React.ReactNode;
  arrestScoutIcon: React.ReactNode;
  bookStrategyIcon: React.ReactNode;
  warPayoutsIcon: React.ReactNode;
  stockMarketIcon: React.ReactNode;
  dataHealthIcon: React.ReactNode;
  adminIcon: React.ReactNode;
  isAdmin: boolean;
  onWarSelect: (name: string) => void;
  onRecordedWarsOpenChange?: (open: boolean) => void;
}) {
  // Only narrow screens collapse the menu; the styles keep it open beside the page on wide ones.
  const [menuOpen, setMenuOpen] = React.useState(false);
  const { data: liveChain } = useChainWatchLive();
  const hasActiveChainWatch = liveChain?.demand.active ?? null;
  const chainWatchInMiscellaneous = hasActiveChainWatch === false;
  const [collapsedGroups, setCollapsedGroups] = React.useState<Record<SidebarGroupId, boolean>>({
    members: true,
    recordedWars: true,
    miscellaneous: true,
    admin: true,
  });
  const membersActive = view === "members" || view === "lifestyle";
  const recordedWarsActive = view === "war";
  const miscellaneousActive = view === "miscellaneous" || view === "recruitment" || view === "warResearchResults" || (view === "chainWatchSchedule" && chainWatchInMiscellaneous) || view === "tradeScout" || view === "arrestScout" || view === "halloweenProfit" || view === "potReturns" || view === "bookStrategy" || view === "statEnhancerRange" || view === "meritsSimulator" || view === "stockInvestments";
  const adminActive = view === "warPayouts" || view === "stockMarketStatus" || view === "factionArmory" || view === "discord" || view === "admin";
  const recordedWarsOpen = !(collapsedGroups.recordedWars ?? false);

  React.useEffect(() => {
    setCollapsedGroups((current) => {
      const next = { ...current };
      if (membersActive) next.members = false;
      if (recordedWarsActive) next.recordedWars = false;
      if (miscellaneousActive) next.miscellaneous = false;
      if (adminActive) next.admin = false;
      return next;
    });
  }, [adminActive, membersActive, miscellaneousActive, recordedWarsActive]);

  React.useEffect(() => {
    onRecordedWarsOpenChange?.(recordedWarsOpen);
  }, [onRecordedWarsOpenChange, recordedWarsOpen]);

  function onViewChange(nextView: AppView) {
    setMenuOpen(false);
    openView(nextView);
  }

  function onWarSelect(name: string) {
    setMenuOpen(false);
    openWar(name);
  }

  function toggleGroup(group: SidebarGroupId) {
    setCollapsedGroups((current) => ({
      ...current,
      [group]: !current[group],
    }));
  }

  return (
    <aside className={menuOpen ? "sidebar menu-open" : "sidebar"}>
      <button type="button" className="sidebar-link sidebar-menu-toggle" aria-expanded={menuOpen}
        onClick={() => setMenuOpen((current) => !current)}>
        {menuOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
        <span>{menuOpen ? "Close menu" : "Menu"}</span>
      </button>
      <section className="panel sidebar-panel sidebar-pages-panel">
        <SidebarLink
          active={view === "dashboard"}
          icon={dashboardIcon}
          label="Dashboard"
          onClick={() => onViewChange("dashboard")}
        />
        <SidebarLink
          active={view === "warRoom"}
          icon={warRoomIcon}
          label="War room"
          onClick={() => onViewChange("warRoom")}
        />
        <SidebarLink
          active={view === "retaliations"}
          icon={retaliationIcon}
          label="Retaliations"
          onClick={() => onViewChange("retaliations")}
        />
        {!chainWatchInMiscellaneous ? (
          <SidebarLink
            active={view === "chainWatchSchedule"}
            icon={<CalendarClock size={18} />}
            label="Chain watch sign-ups"
            onClick={() => onViewChange("chainWatchSchedule")}
          />
        ) : null}
        <SidebarLink
          active={view === "dataHealth"}
          icon={dataHealthIcon}
          label="Data health"
          onClick={() => onViewChange("dataHealth")}
        />
      </section>

      <SidebarGroup
        title="Members"
        active={membersActive}
        collapsed={collapsedGroups.members ?? false}
        onToggle={() => toggleGroup("members")}
      >
        <SidebarLink
          active={view === "members"}
          icon={memberIcon}
          label="Member performance"
          onClick={() => onViewChange("members")}
        />
        <SidebarLink
          active={view === "lifestyle"}
          icon={lifestyleIcon}
          label="Daily stats"
          onClick={() => onViewChange("lifestyle")}
        />
      </SidebarGroup>

      <section
        className={[
          "panel sidebar-panel sidebar-wars-panel",
          recordedWarsActive ? "active" : "",
          !recordedWarsOpen ? "collapsed" : "",
        ].filter(Boolean).join(" ")}
      >
        <SidebarGroupHeader
          title="Recorded wars"
          active={recordedWarsActive}
          collapsed={!recordedWarsOpen}
          onToggle={() => toggleGroup("recordedWars")}
        />
        {!recordedWarsOpen ? null : (
          <>
            <div className="sidebar-wars-controls">
              <WarTypeSelect value={warType} onChange={onWarTypeChange} />
              <span>{isLoadingWars ? "Loading" : `${wars.length}`}</span>
            </div>
            <WarNav
              view={view}
              wars={wars}
              selectedWarName={selectedWarName}
              onSelect={onWarSelect}
            />
          </>
        )}
      </section>

      <SidebarGroup
        title="Miscellaneous"
        active={miscellaneousActive}
        collapsed={collapsedGroups.miscellaneous ?? false}
        onToggle={() => toggleGroup("miscellaneous")}
      >
        <SidebarLink
          active={view === "miscellaneous"}
          icon={miscIcon}
          label="Miscellaneous"
          onClick={() => onViewChange("miscellaneous")}
        />
        <SidebarLink
          active={view === "warResearchResults"}
          icon={<Beaker size={18} />}
          label="War research results"
          onClick={() => onViewChange("warResearchResults")}
        />
        {chainWatchInMiscellaneous ? (
          <SidebarLink
            active={view === "chainWatchSchedule"}
            icon={<CalendarClock size={18} />}
            label="Chain watch sign-ups"
            onClick={() => onViewChange("chainWatchSchedule")}
          />
        ) : null}
        <SidebarLink active={view === "recruitment"} icon={<Users size={18} />} label="Recruitment" onClick={() => onViewChange("recruitment")} />
        <SidebarLink
          active={view === "tradeScout"}
          icon={tradeScoutIcon}
          label="Trade scout"
          onClick={() => onViewChange("tradeScout")}
        />
        <SidebarLink
          active={view === "arrestScout"}
          icon={arrestScoutIcon}
          label="Arrest scout"
          onClick={() => onViewChange("arrestScout")}
        />
        <SidebarLink
          active={view === "bookStrategy"}
          icon={bookStrategyIcon}
          label="Book Strategy"
          onClick={() => onViewChange("bookStrategy")}
        />
        <SidebarLink
          active={view === "halloweenProfit"}
          icon={<Ghost size={18} />}
          label="Halloween Profit"
          onClick={() => onViewChange("halloweenProfit")}
        />
        <SidebarLink
          active={view === "potReturns"}
          icon={<Coins size={18} />}
          label="Pot returns"
          onClick={() => onViewChange("potReturns")}
        />
        <SidebarLink
          active={view === "statEnhancerRange"}
          icon={<TrendingUp size={18} />}
          label="Stat Enhancer Range"
          onClick={() => onViewChange("statEnhancerRange")}
        />
        <SidebarLink
          active={view === "meritsSimulator"}
          icon={<Award size={18} />}
          label="Merits simulator"
          onClick={() => onViewChange("meritsSimulator")}
        />
        <SidebarLink
          active={view === "stockInvestments"}
          icon={stockMarketIcon}
          label="Stock ROI"
          onClick={() => onViewChange("stockInvestments")}
        />
      </SidebarGroup>

      {isAdmin ? (
        <SidebarGroup
          title="Admin"
          active={adminActive}
          collapsed={collapsedGroups.admin ?? false}
          onToggle={() => toggleGroup("admin")}
        >
          <SidebarLink
            active={view === "warPayouts"}
            icon={warPayoutsIcon}
            label="War payouts"
            onClick={() => onViewChange("warPayouts")}
          />
          <SidebarLink
            active={view === "stockMarketStatus"}
            icon={stockMarketIcon}
            label="Stock market"
            onClick={() => onViewChange("stockMarketStatus")}
          />
          <SidebarLink
            active={view === "factionArmory"}
            icon={<Swords size={18} />}
            label="Faction armory"
            onClick={() => onViewChange("factionArmory")}
          />
          <SidebarLink
            active={view === "discord"}
            icon={<MessagesSquare size={18} />}
            label="Discord"
            onClick={() => onViewChange("discord")}
          />
          <SidebarLink
            active={view === "admin"}
            icon={adminIcon}
            label="Admin controls"
            onClick={() => onViewChange("admin")}
          />
        </SidebarGroup>
      ) : null}
    </aside>
  );
}

function SidebarGroup({
  title,
  active,
  collapsed,
  onToggle,
  children,
}: {
  title: string;
  active: boolean;
  collapsed: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <section
      className={[
        "panel sidebar-panel sidebar-group",
        active ? "active" : "",
        collapsed ? "collapsed" : "",
      ].filter(Boolean).join(" ")}
    >
      <SidebarGroupHeader
        title={title}
        active={active}
        collapsed={collapsed}
        onToggle={onToggle}
      />
      {collapsed ? null : <div className="sidebar-group-links">{children}</div>}
    </section>
  );
}

function SidebarGroupHeader({
  title,
  active,
  collapsed,
  onToggle,
}: {
  title: string;
  active: boolean;
  collapsed: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="sidebar-group-header">
      <button
        type="button"
        className={active ? "sidebar-group-toggle active" : "sidebar-group-toggle"}
        aria-expanded={!collapsed}
        onClick={onToggle}
      >
        <span>{title}</span>
        {collapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
      </button>
    </div>
  );
}

function WarTypeSelect({
  value,
  onChange,
}: {
  value: WarType;
  onChange: (value: WarType) => void;
}) {
  return (
    <select
      className="war-type-select"
      value={value}
      aria-label="Filter recorded wars"
      onChange={(event) => onChange(event.target.value as WarType)}
    >
      <option value="all">All</option>
      <option value="real">Real</option>
      <option value="termed">Termed</option>
      <option value="event">Event</option>
    </select>
  );
}

function SidebarLink({
  active,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className={active ? "sidebar-link active" : "sidebar-link"} onClick={onClick}>
      {icon}
      <span>{label}</span>
    </button>
  );
}

function WarNav({
  view,
  wars,
  selectedWarName,
  onSelect,
}: {
  view: AppView;
  wars: WarSummary[];
  selectedWarName: string | null;
  onSelect: (name: string) => void;
}) {
  if (wars.length === 0) {
    return <EmptyState text="No wars recorded" />;
  }

  return (
    <nav className="war-nav">
      {wars.map((war) => (
        <WarNavButton
          key={war.id}
          war={war}
          selected={view === "war" && war.name === selectedWarName}
          onSelect={onSelect}
        />
      ))}
    </nav>
  );
}

function WarNavButton({
  war,
  selected,
  onSelect,
}: {
  war: WarSummary;
  selected: boolean;
  onSelect: (name: string) => void;
}) {
  return (
    <button
      type="button"
      className={selected ? "selected" : ""}
      onClick={() => onSelect(war.name)}
    >
      <span className="war-nav-main">
        <strong>{war.name}</strong>
        <small>
          {displayWarStatus(war)} - {formatDate(war.practical_start_time)} - {(war.war_type ?? "real").toUpperCase()}
        </small>
      </span>
    </button>
  );
}

