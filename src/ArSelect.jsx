import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { useDismissable } from "./useDismissable.js";

/* The Ad Reporting pickers: a pill trigger and a panel of options, in the
   module's own design language rather than the browser's native <select>,
   which can't be styled past its border and drops a system menu in the middle
   of a page that otherwise looks nothing like the system.

   Deliberately NOT SearchBox.jsx. That one is a free-text filter with a list
   of suggestions under it -- no selected state, no keyboard navigation, capped
   at eight matches -- and it is wired into Performance Scorecard and Timesheet
   Summary. Giving it a listbox, a checked option and arrow keys would change
   how those two behave for a styling job in a third module.

   `searchable` adds a filter box inside the panel, for the client picker where
   the list is long enough to type at. The month list is short, so it has none.

   Keyboard, because a native select has it and losing it would be a step back:
   Enter / Space / Down opens, Up and Down move the active option, Enter picks
   it, Escape closes and returns focus to the trigger, Home and End jump. The
   panel is a listbox and the active option is pointed at with
   aria-activedescendant, so a screen reader follows the arrow keys. */
export default function ArSelect({
  id, label, heading, icon: Icon, value, options, onChange,
  searchable = false, placeholder = "Search…", emptyLabel = "Nothing to pick yet",
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const triggerRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const wrapRef = useDismissable(() => setOpen(false));

  const items = useMemo(
    () => (options || []).map((o) => (typeof o === "string" ? { value: o, label: o } : o)),
    [options],
  );
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? items.filter((o) => o.label.toLowerCase().includes(q)) : items;
  }, [items, query]);
  const current = items.find((o) => o.value === value);

  // Opening starts on the current option, not at the top, so Enter-Enter is a
  // no-op rather than a silent change to whatever happens to be first.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    const i = shown.findIndex((o) => o.value === value);
    setActive(i >= 0 ? i : 0);
    if (searchable) window.requestAnimationFrame(() => inputRef.current?.focus());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Keep the active option in view when the arrows walk past the panel's edge.
  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector('[data-active="true"]');
    if (el) el.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const close = (focusTrigger = true) => {
    setOpen(false);
    if (focusTrigger) triggerRef.current?.focus();
  };
  const pick = (opt) => {
    if (opt) onChange(opt.value);
    close();
  };

  const onKeyDown = (e) => {
    if (!open) {
      if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    if (e.key === "Tab") { setOpen(false); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(i + 1, shown.length - 1)); return; }
    if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); return; }
    if (e.key === "Home") { e.preventDefault(); setActive(0); return; }
    if (e.key === "End") { e.preventDefault(); setActive(shown.length - 1); return; }
    if (e.key === "Enter") { e.preventDefault(); pick(shown[active]); }
  };

  const listId = `${id}-list`;
  const activeId = shown[active] ? `${id}-opt-${active}` : undefined;

  return (
    <div className="ar-pick" ref={wrapRef}>
      <span className="ar-pick__label" id={`${id}-label`}>{label}</span>
      <button
        type="button" ref={triggerRef} id={id} className={"ar-pick__trigger" + (open ? " is-open" : "")}
        onClick={() => setOpen((o) => !o)} onKeyDown={onKeyDown}
        role="combobox" aria-expanded={open} aria-haspopup="listbox"
        aria-controls={open ? listId : undefined} aria-labelledby={`${id}-label ${id}`}
        aria-activedescendant={open && !searchable ? activeId : undefined}
      >
        {Icon && <Icon size={16} aria-hidden="true" />}
        <span className="ar-pick__value">{current ? current.label : emptyLabel}</span>
        <ChevronDown size={16} aria-hidden="true" className="ar-pick__chev" />
      </button>

      {open && (
        <div className="ar-pick__panel">
          {heading && <span className="ar-pick__heading">{heading}</span>}
          {searchable && (
            <div className="ar-pick__search">
              <Search size={14} aria-hidden="true" />
              <input
                ref={inputRef} className="ar-pick__input" value={query} placeholder={placeholder}
                onChange={(e) => { setQuery(e.target.value); setActive(0); }}
                onKeyDown={onKeyDown} autoComplete="off" aria-controls={listId}
                aria-activedescendant={activeId} aria-label={placeholder}
              />
            </div>
          )}
          <div className="ar-pick__list" id={listId} role="listbox" ref={listRef} aria-labelledby={`${id}-label`}>
            {shown.length === 0 && <span className="ar-pick__none">No match</span>}
            {shown.map((o, i) => (
              <button
                key={o.value} type="button" id={`${id}-opt-${i}`} role="option"
                aria-selected={o.value === value} data-active={i === active}
                className={"ar-pick__opt" + (o.value === value ? " is-on" : "")}
                onMouseEnter={() => setActive(i)} onClick={() => pick(o)}
              >
                <span>{o.label}</span>
                {o.value === value && <Check size={16} aria-hidden="true" />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
