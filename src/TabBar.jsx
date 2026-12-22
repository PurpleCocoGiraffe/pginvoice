import React, { useRef, useState, useEffect, useLayoutEffect } from "react";

/* The strip itself, with ONE underline that slides between tabs instead of the
   active tab switching its own border on -- same idea as the sidebar's pill
   (SidebarNav in Shell.jsx), horizontally. Measured off whichever child carries
   data-pg-active and moved by transform, so nothing re-layouts while it travels;
   `top` is measured too, so a strip that wraps onto two lines still underlines
   the right tab. The first measurement is applied without a transition, or the
   underline slides in from the left edge every time the strip mounts.
   Exported on its own because Performance Scorecard's tab strip is plain
   buttons (its two tabs don't map onto one panel each, so it can't use the
   tablist markup below) and should still animate.
   .pg-tabs--ink tells CSS the active tab's own static border is now redundant;
   a strip rendered without this component keeps that border and just doesn't
   animate. */
export function TabStrip({ active, className, children, ...rest }) {
  const ref = useRef(null);
  const [ink, setInk] = useState(null);
  const [settled, setSettled] = useState(false);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return undefined;
    const measure = () => {
      const el = root.querySelector('[data-pg-active="true"]');
      setInk((prev) => (el
        ? { left: el.offsetLeft, width: el.offsetWidth, top: el.offsetTop + el.offsetHeight - 2, visible: true }
        : (prev ? { ...prev, visible: false } : null)));
    };
    measure();
    // Tab labels can change width (a count appearing) and the strip can be
    // resized by a drawer opening; re-measure rather than strand the underline.
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (ro) ro.observe(root);
    return () => { if (ro) ro.disconnect(); };
  }, [active, children]);
  useEffect(() => {
    if (!ink || settled) return undefined;
    const id = window.requestAnimationFrame(() => setSettled(true));
    return () => window.cancelAnimationFrame(id);
  }, [ink, settled]);
  return (
    <div ref={ref} className={"pg-tabs pg-tabs--ink" + (className ? " " + className : "")} {...rest}>
      <span
        aria-hidden="true"
        className={"pg-tabs__ink" + (settled ? " pg-tabs__ink--settled" : "")}
        style={ink
          ? { transform: `translateX(${ink.left}px)`, width: ink.width, top: ink.top, opacity: ink.visible ? 1 : 0 }
          : { opacity: 0 }}
      />
      {children}
    </div>
  );
}

// Accessible tab strip: roving tabindex, Left/Right (and Home/End) move between tabs and
// select them. Each tab controls the panel rendered with tabPanelProps(idBase, key).
export function TabBar({ tabs, active, onChange, idBase, label }) {
  const refs = useRef({});
  const onKeyDown = (e) => {
    const i = tabs.findIndex((t) => t.key === active);
    let n = null;
    if (e.key === "ArrowRight") n = (i + 1) % tabs.length;
    else if (e.key === "ArrowLeft") n = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = tabs.length - 1;
    if (n == null) return;
    e.preventDefault();
    onChange(tabs[n].key);
    refs.current[tabs[n].key]?.focus();
  };
  return (
    <TabStrip active={active} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map((t) => {
        const selected = t.key === active;
        const Icon = t.icon;
        return (
          <button key={t.key} ref={(el) => { refs.current[t.key] = el; }} type="button" role="tab"
            id={`${idBase}-tab-${t.key}`} aria-selected={selected} aria-controls={`${idBase}-panel-${t.key}`} tabIndex={selected ? 0 : -1}
            data-pg-active={selected ? "true" : undefined}
            className={"pg-tab" + (selected ? " pg-tab--active" : "")} onClick={() => onChange(t.key)}>
            {Icon && <Icon size={13} aria-hidden="true" />} {t.label}
          </button>
        );
      })}
    </TabStrip>
  );
}
export const tabPanelProps = (idBase, key) => ({ role: "tabpanel", id: `${idBase}-panel-${key}`, "aria-labelledby": `${idBase}-tab-${key}`, tabIndex: 0 });
