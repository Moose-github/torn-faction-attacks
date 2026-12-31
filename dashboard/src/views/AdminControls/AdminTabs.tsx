import React from "react";

type AdminTabsProps<Key extends string> = {
  idPrefix: string;
  label: string;
  tabs: ReadonlyArray<{ key: Key; label: string }>;
  active: Key;
  disabled: boolean;
  onChange: (key: Key) => void;
};

export function AdminTabs<Key extends string>({ idPrefix, label, tabs, active, disabled, onChange }: AdminTabsProps<Key>) {
  function handleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : -1;
    const next = tabs[(index + step + tabs.length) % tabs.length];
    onChange(next.key);
    document.getElementById(`${idPrefix}-tab-${next.key}`)?.focus();
  }

  return (
    <nav className="admin-tabs" role="tablist" aria-label={label}>
      {tabs.map((tab, index) => (
        <button
          key={tab.key}
          type="button"
          id={`${idPrefix}-tab-${tab.key}`}
          className="admin-tab-button"
          role="tab"
          disabled={disabled}
          aria-selected={active === tab.key}
          aria-controls={`${idPrefix}-panel-${tab.key}`}
          tabIndex={active === tab.key ? 0 : -1}
          onClick={() => onChange(tab.key)}
          onKeyDown={(event) => handleKeyDown(event, index)}
        >
          {tab.label}
        </button>
      ))}
    </nav>
  );
}
