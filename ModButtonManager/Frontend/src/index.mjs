import { DockController, nearest, parseMap } from "./dock.mjs";
console.log("[ModButtonManager] UI build: independent-docks-1");

// CS2's UI loader only requests the matching .css file for modules with this
// named export (the same contract used by CSSPresencePlugin in the other mods).
export const hasCSS = true;

const React = window.React;
const { createElement: h, useEffect, useLayoutEffect, useRef, useState } = React;
const { bindValue, useValue, trigger } = window["cs2/api"];
const { useLocalization } = window["cs2/l10n"];
const { Panel, Tooltip, Scrollable } = window["cs2/ui"];
const group = "modButtonManager";
const bindings = {
    enabled: bindValue(group, "enabled", false),
    grouping: bindValue(group, "grouping", 0),
    direction: bindValue(group, "direction", 0),
    leftDirection: bindValue(group, "leftDirection", 1),
    rightDirection: bindValue(group, "rightDirection", 2),
    locked: bindValue(group, "locked", false),
    editVisibility: bindValue(group, "editVisibility", false),
    showButtonCount: bindValue(group, "showButtonCount", true),
    rows: bindValue(group, "rows", 1),
    x: bindValue(group, "x", 840),
    y: bindValue(group, "y", 85),
    leftX: bindValue(group, "leftX", 10),
    leftY: bindValue(group, "leftY", 85),
    rightX: bindValue(group, "rightX", 960),
    rightY: bindValue(group, "rightY", 85),
    open: bindValue(group, "open", false),
    leftOpen: bindValue(group, "leftOpen", false),
    rightOpen: bindValue(group, "rightOpen", false),
    order: bindValue(group, "order", ""),
    leftOrder: bindValue(group, "leftOrder", ""),
    rightOrder: bindValue(group, "rightOrder", ""),
    excluded: bindValue(group, "excluded", ""),
    listView: bindValue(group, "listView", false),
    showActive: bindValue(group, "showActive", true),
    groupNames: bindValue(group, "groupNames", ""),
    groupAssignments: bindValue(group, "groupAssignments", ""),
    buttonNames: bindValue(group, "buttonNames", ""),
    groupLabelLengths: bindValue(group, "groupLabelLengths", ""),
    anchor: bindValue(group, "anchor", ""),
    leftAnchor: bindValue(group, "leftAnchor", ""),
    rightAnchor: bindValue(group, "rightAnchor", "")
};
const MAX_GROUPS = 8;
const LAUNCHER_SIZE = 40;
// Must match the pinned footer in dock.css (rem).
const FOOTER_SPACE = 38;
const HEADER_HEIGHT = 34;
const HEADER_SHIFT_KEY = "ModButtonManager.headerShift";
// Measured once and stored, so title and close button do not jump on later opens.
const headerShift = (() => { try { return JSON.parse(localStorage.getItem(HEADER_SHIFT_KEY)) || {}; } catch { return {}; } })();
// Settings windows moved by the player keep their place until the game is closed.
const movedEditors = {};

export function parseGroups(value) {
    return (value || "").split("|").filter(Boolean);
}

// "corner,x,y": rem from the nearest screen corner (bit 1 = right, bit 2 = bottom).
export function parseAnchor(value) {
    const parts = (value || "").split(",").map(Number);
    if (parts.length !== 3 || parts.some(part => !Number.isInteger(part)) || parts[0] < 0 || parts[0] > 3) return null;
    return { corner: parts[0], x: parts[1], y: parts[2] };
}

export function anchorFor(left, top, viewport, scale) {
    const size = LAUNCHER_SIZE * scale;
    const right = viewport.width - left - size;
    const bottom = viewport.height - top - size;
    const corner = (right < left ? 1 : 0) | (bottom < top ? 2 : 0);
    return { corner,
        x: Math.max(0, Math.round((corner & 1 ? right : left) / scale)),
        y: Math.max(0, Math.round((corner & 2 ? bottom : top) / scale)) };
}

export function resolvePosition(spec, legacy, viewport, scale) {
    const size = LAUNCHER_SIZE * scale;
    let left, top;
    if (spec && spec.left !== undefined) ({ left, top } = spec);
    else if (spec && spec.corner !== undefined) {
        left = spec.corner & 1 ? viewport.width - size - spec.x * scale : spec.x * scale;
        top = spec.corner & 2 ? viewport.height - size - spec.y * scale : spec.y * scale;
    } else {
        // Positions saved before 1.1 are per mille of the screen.
        left = legacy.x / 1000 * viewport.width;
        top = legacy.y / 1000 * viewport.height;
    }
    return { left: Math.max(0, Math.min(viewport.width - size, left)),
        top: Math.max(0, Math.min(viewport.height - size, top)) };
}

function remScale(element) {
    const width = element?.getBoundingClientRect().width;
    if (width > 0) return width / LAUNCHER_SIZE;
    const root = parseFloat(getComputedStyle(document.documentElement)?.fontSize);
    return root > 0 ? root : 1;
}
let hookAvailable = false;

function useText() {
    const { translate } = useLocalization();
    return key => translate(`ModButtonManager.UI.${key}`) || key;
}

// Cohtml does not render native HTML checkbox inputs like a desktop browser.
// Use a semantic button and an explicit SVG checkmark, as a game UI control.
function Checkbox({ label, checked, disabled = false, onChange, className = "", ...events }) {
    return h("button", { ...events, type: "button", role: "checkbox", className: `mbm-check ${className}`,
        "aria-label": label, "aria-checked": checked, disabled,
        onClick: event => { event.stopPropagation(); if (!disabled) onChange(!checked); } },
        h("span", { className: "mbm-check-box", "aria-hidden": true }, checked &&
            h("svg", { viewBox: "0 0 20 20", width: 16, height: 16 },
                h("path", { d: "M4 10l4 4 8-10", fill: "none", stroke: "currentColor", strokeWidth: 2 }))),
        h("span", { className: "mbm-check-text" }, label));
}

function Manager() {
    const grouping = useValue(bindings.grouping);
    const [editor, setEditor] = useState(null);
    const selecting = useValue(bindings.editVisibility);
    const setSelection = value => trigger(group, "setOption", "editVisibility", String(!!value));
    useEffect(() => { setEditor(null); }, [grouping]);
    return h(React.Fragment, null, ...(grouping === 1 ? ["left", "right"] : ["all"]).map(side =>
        h(Dock, { key: side, side, grouping, editing: editor === side, selecting,
            setEditor, setSelection })));
}

function Dock({ side, grouping, editing, selecting, setEditor, setSelection }) {
    const t = useText();
    const enabled = useValue(bindings.enabled);
    const directionKey = side === "all" ? "direction" : `${side}Direction`;
    const direction = useValue(bindings[directionKey]);
    const locked = useValue(bindings.locked);
    const showButtonCount = useValue(bindings.showButtonCount);
    const rows = Math.max(1, Math.min(10, useValue(bindings.rows)));
    const x = useValue(bindings[side === "all" ? "x" : `${side}X`]);
    const y = useValue(bindings[side === "all" ? "y" : `${side}Y`]);
    const anchorValue = useValue(bindings[side === "all" ? "anchor" : `${side}Anchor`]) || "";
    const listView = useValue(bindings.listView);
    const showActive = useValue(bindings.showActive);
    const groupNames = parseGroups(useValue(bindings.groupNames));
    const groupAssignments = useValue(bindings.groupAssignments) || "";
    const buttonNames = useValue(bindings.buttonNames) || "";
    const letterParts = (useValue(bindings.groupLabelLengths) || "").split("|");
    const folderLetters = index => {
        const value = Number(letterParts[index]);
        return letterParts[index] !== undefined && letterParts[index] !== "" && Number.isInteger(value)
            ? Math.max(0, Math.min(7, value)) : 5;
    };
    const openKey = side === "all" ? "open" : `${side}Open`;
    const savedOpen = useValue(bindings[openKey]);
    const order = useValue(bindings[side === "all" ? "order" : `${side}Order`]) || "";
    const excluded = useValue(bindings.excluded) || "";
    const anchor = useRef(null);
    const controller = useRef(null);
    const drag = useRef(null);
    const suppressClick = useRef(false);
    const lastRightDown = useRef(0);
    const bar = useRef(null);
    const [open, setOpen] = useState(savedOpen);
    const [localPosition, setLocalPosition] = useState(null);
    const [viewport, setViewport] = useState({ width: window.innerWidth, height: window.innerHeight });
    const [view, setView] = useState({ items: [], count: 0, active: 0, page: 0, pages: 1 });
    const [scale, setScale] = useState(1);
    const [barWidth, setBarWidth] = useState(100);
    const [folder, setFolder] = useState(-1);
    const [renaming, setRenaming] = useState(null);
    const [picking, setPicking] = useState(null);
    const groupBox = useRef(null);
    const listBox = useRef(null);
    const footer = useRef(null);
    const [listHeights, setListHeights] = useState({ groups: 0, buttons: 0 });
    // Coherent lays out the panel after the first frame, so measure again.
    const [, setMeasureTick] = useState(0);
    useEffect(() => {
        if (!editing) return undefined;
        const bump = () => setMeasureTick(tick => tick + 1);
        const frame = requestAnimationFrame(bump);
        const timers = [60, 200, 500].map(delay => setTimeout(bump, delay));
        return () => { cancelAnimationFrame(frame); timers.forEach(clearTimeout); };
    }, [editing]);
    const generic = t("Generic");
    const savedAnchor = parseAnchor(anchorValue);
    const { left, top } = resolvePosition(localPosition ?? savedAnchor, { x, y }, viewport, scale);
    const currentPosition = useRef({ left, top });
    currentPosition.current = { left, top };
    const excludedIds = new Set((view.excluded ?? excluded).split("|"));
    const assignments = parseMap(groupAssignments);
    const customNames = parseMap(buttonNames);
    const config = { enabled, direction, rows, topLeft: true, source: side, order, excluded, selecting,
        listView, showActive, groups: groupAssignments, names: buttonNames, groupCount: groupNames.length, folder };
    const currentConfig = useRef(config);
    currentConfig.current = config;

    useEffect(() => setLocalPosition(null), [x, y, anchorValue]);
    useLayoutEffect(() => {
        const measured = remScale(anchor.current);
        if (Math.abs(measured - scale) > 0.001) setScale(measured);
        const width = bar.current?.getBoundingClientRect().width;
        if (width > 0 && Math.abs(width - barWidth) > 1) setBarWidth(width);
    });
    useEffect(() => setOpen(savedOpen), [savedOpen]);
    useLayoutEffect(() => {
        const instance = new DockController(anchor.current, currentConfig.current, setView, generic,
            (id, include) => trigger(group, "include", id, include),
            value => trigger(group, "saveOrder", side, value));
        controller.current = instance;
        return () => { instance.stop(); controller.current = null; };
    }, [generic, side]);
    useLayoutEffect(() => {
        controller.current?.update(config, open || editing || selecting);
    }, [enabled, direction, rows, order, excluded, selecting, open, editing, left, top, viewport, generic, side,
        listView, showActive, groupAssignments, buttonNames, groupNames.length, folder]);
    useEffect(() => { if (!open && !editing) setFolder(-1); }, [open, editing]);

    useEffect(() => {
        const move = event => {
            if (!drag.current || locked) return;
            const deltaX = event.clientX - drag.current.clientX;
            const deltaY = event.clientY - drag.current.clientY;
            if (Math.abs(deltaX) + Math.abs(deltaY) > 5) drag.current.moved = true;
            if (!drag.current.moved) return;
            suppressClick.current = true;
            const bounds = anchor.current.getBoundingClientRect();
            const left = Math.max(0, Math.min(window.innerWidth - bounds.width, drag.current.left + deltaX));
            const top = Math.max(0, Math.min(window.innerHeight - bounds.height, drag.current.top + deltaY));
            setLocalPosition({ left, top });
        };
        const stop = () => {
            if (!drag.current || locked) return;
            if (drag.current.moved) {
                const { left, top } = currentPosition.current;
                const screen = { width: window.innerWidth, height: window.innerHeight };
                const saved = anchorFor(left, top, screen, remScale(anchor.current));
                setLocalPosition(saved);
                trigger(group, "anchorPosition", side, [saved.corner, saved.x, saved.y,
                    Math.round(left / screen.width * 1000), Math.round(top / screen.height * 1000)].join(","));
            }
            drag.current = null;
        };
        const resize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
        const key = event => {
            if (event.key === "Escape" && (editing || selecting)) {
                setEditor(null);
            }
        };
        const outside = event => {
            if (event.button !== 0 || nearest(event.target, "[data-mbm-ui], [data-mbm-managed], .mbm-editor")) return;
            if (editing) setEditor(null);
        };
        window.addEventListener("mousemove", move);
        window.addEventListener("mouseup", stop);
        window.addEventListener("blur", stop);
        window.addEventListener("resize", resize);
        window.addEventListener("keydown", key);
        document.addEventListener("mousedown", outside, true);
        return () => {
            window.removeEventListener("mousemove", move);
            window.removeEventListener("mouseup", stop);
            window.removeEventListener("blur", stop);
            window.removeEventListener("resize", resize);
            window.removeEventListener("keydown", key);
            document.removeEventListener("mousedown", outside, true);
        };
    }, [editing, selecting, side, locked]);
    useEffect(() => { if (locked) { drag.current = null; setLocalPosition(null); } }, [locked, x, y, anchorValue]);

    const setOption = (name, value) => trigger(group, "setOption", name, String(value));
    const changeOpen = value => { setOpen(value); setOption(openKey, value); };
    const check = (key, checked, change) => h(Checkbox, { label: t(key), checked, onChange: change });
    const editorWidth = Math.min(860 * scale, viewport.width - 16 * scale);
    const headerHeight = HEADER_HEIGHT * scale;
    const wantedHeight = 470 * scale + headerHeight;
    const below = top + (LAUNCHER_SIZE + 8) * scale;
    const roomBelow = viewport.height - below - 8 * scale;
    const roomAbove = top - 16 * scale;
    const placeBelow = roomBelow >= Math.min(wantedHeight, 320 * scale) || roomBelow >= roomAbove;
    const editorHeight = Math.max(220 * scale, Math.min(wantedHeight, placeBelow ? roomBelow : roomAbove));
    const moved = movedEditors[side];
    const editorLeft = moved ? Math.max(0, Math.min(moved.left, viewport.width - editorWidth))
        : Math.max(8 * scale, Math.min(left, viewport.width - editorWidth - 8 * scale));
    const editorTop = moved ? Math.max(0, Math.min(moved.top, viewport.height - editorHeight))
        : placeBelow ? below : Math.max(8 * scale, top - 8 * scale - editorHeight);
    useEffect(() => {
        if (!editing) return undefined;
        const remember = () => {
            const rect = document.querySelector(".mbm-editor")?.getBoundingClientRect();
            if (rect && rect.width > 0 && (Math.abs(rect.left - editorLeft) > 4 || Math.abs(rect.top - editorTop) > 4))
                movedEditors[side] = { left: rect.left, top: rect.top };
        };
        const release = () => { remember(); setTimeout(remember, 0); };
        document.addEventListener("mouseup", release, true);
        return () => document.removeEventListener("mouseup", release, true);
    }, [editing, editorLeft, editorTop, side]);
    // Panel applies initialPosition like background-position (fraction of the free space).
    const fraction = (value, free) => free > 0 ? Math.max(0, Math.min(1, value / free)) : 0;
    const showPages = (open || editing || selecting) && view.pages > 1;
    const columnHeight = Math.max(120 * scale, editorHeight - headerHeight - 22 * scale);
    useLayoutEffect(() => {
        if (!editing) return;
        // The slim header keeps the game's layout; title and close button get a remembered vertical shift.
        const header = document.querySelector(".mbm-editor")?.firstElementChild;
        const headerRect = header?.getBoundingClientRect();
        if (headerRect && Math.abs(headerRect.height - HEADER_HEIGHT * scale) <= 2) {
            const middle = rect => rect.top + rect.height / 2;
            let changed = false;
            for (const [key, element] of [["title", header.querySelector(".mbm-editor-title")], ["close", header.querySelector("button")]]) {
                if (!element) continue;
                const shift = () => headerShift[key] ? `translateY(${headerShift[key] * scale}px)` : "";
                if (element.style.transform !== shift()) element.style.transform = shift();
                const delta = (middle(headerRect) - middle(element.getBoundingClientRect())) / scale;
                if (Math.abs(delta) >= 1) {
                    headerShift[key] = Math.round((headerShift[key] || 0) + delta);
                    element.style.transform = shift();
                    changed = true;
                }
            }
            if (changed) try { localStorage.setItem(HEADER_SHIFT_KEY, JSON.stringify(headerShift)); } catch { }
        }
        if (!groupBox.current || !listBox.current) return;
        const column = groupBox.current.parentElement.getBoundingClientRect();
        const bottom = column.top + columnHeight;
        const groups = Math.max(30 * scale, Math.floor(bottom - FOOTER_SPACE * scale - groupBox.current.getBoundingClientRect().top));
        const buttons = Math.max(60 * scale, Math.floor(bottom - listBox.current.getBoundingClientRect().top));
        if (Math.abs(groups - listHeights.groups) > 1 || Math.abs(buttons - listHeights.buttons) > 1)
            setListHeights({ groups, buttons });
    });
    const assignGroup = (id, index) => { setPicking(null); trigger(group, "assignGroup", id, index); };
    const memberCount = index => view.items.filter(item => assignments.get(item.id) === String(index)).length;
    const icon = (d, size = 14) => h("svg", { viewBox: "0 0 16 16", width: size, height: size,
        style: { width: `${size}rem`, height: `${size}rem` } },
        h("path", { d, fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" }));
    const info = key => h(Tooltip, { tooltip: t(key) }, h("span", { className: "mbm-info", "aria-label": t(key) }, "i"));
    const small = (label, selected, onClick, extra = {}) => h("button", { type: "button", className: selected ? "mbm-selected" : "",
        "aria-pressed": selected, onClick, ...extra }, label);
    const commitName = (id, value) => { setRenaming(null); trigger(group, "renameButton", id, value.trim()); };
    const textInput = (value, label, commit, cancel) => h("input", { type: "text", className: "mbm-input",
        defaultValue: value, maxLength: 40, "aria-label": label, autoFocus: !!cancel,
        onMouseDown: event => event.stopPropagation(),
        onKeyDown: event => {
            event.stopPropagation();
            if (event.key === "Enter") event.currentTarget.blur();
            else if (event.key === "Escape" && cancel) cancel();
        },
        onKeyUp: event => event.stopPropagation(),
        onBlur: event => commit(event.currentTarget.value) });

    return h("div", { "data-mbm-ui": "true", className: "mbm-ui" },
        h(Tooltip, { tooltip: selecting ? t("SelectHint") : t("Toggle") }, h("button", {
            ref: anchor, type: "button", className: `mbm-launcher ${open || editing ? "mbm-selected" : ""} ${selecting ? "mbm-selecting" : ""}`,
            style: { left, top, position: "fixed", width: "40rem", height: "40rem" },
            "data-mbm-side": side,
            "aria-label": t(side === "all" ? "Title" : side === "left" ? "LeftLauncher" : "RightLauncher"), "aria-expanded": open || editing || selecting,
            onMouseDown: event => {
                event.stopPropagation();
                if (event.button === 2 || event.which === 3) {
                    event.preventDefault();
                    lastRightDown.current = Date.now();
                    setEditor(editing ? null : side);
                    return;
                }
                if (event.button !== 0 || locked) return;
                suppressClick.current = false;
                const rect = event.currentTarget.getBoundingClientRect();
                drag.current = { clientX: event.clientX, clientY: event.clientY, left: rect.left, top: rect.top, moved: false };
            },
            onClick: event => {
                event.stopPropagation();
                if (suppressClick.current) { suppressClick.current = false; return; }
                setEditor(null);
                changeOpen(!open);
            },
            onContextMenu: event => {
                event.preventDefault(); event.stopPropagation();
                if (Date.now() - lastRightDown.current > 1000) setEditor(editing ? null : side);
            }
        }, h("svg", { viewBox: "0 0 32 32", width: 28, height: 28,
            style: { width: "28rem", height: "28rem" }, "aria-hidden": true },
            [4, 13, 22].flatMap(x => [4, 13, 22].map(y => h("rect", { key: `${x}-${y}`, x, y, width: 6, height: 6, rx: 1, fill: "currentColor" })))),
            showButtonCount && h("span", { className: "mbm-badge" }, view.count),
            showActive && !open && !editing && !selecting && view.active > 0 &&
                h("span", { className: "mbm-active-badge", "aria-label": t("ActiveCount") }, view.active))),
        (view.folders || []).map(entry => {
            const name = groupNames[entry.index] || "";
            const letters = Array.from(name.trim()).slice(0, folderLetters(entry.index)).join("");
            return h(Tooltip, { key: `folder-${entry.index}`, tooltip: `${name} (${entry.count})` }, h("button", {
                type: "button", className: `mbm-folder ${entry.open ? "mbm-selected" : ""} ${letters ? "" : "mbm-folder-plain"}`,
                style: { left: entry.left, top: entry.top, width: entry.size, height: entry.size },
                "aria-label": name, "aria-expanded": entry.open,
                onMouseDown: event => event.stopPropagation(),
                onClick: event => { event.stopPropagation(); setFolder(entry.open ? -1 : entry.index); } },
                h("svg", { viewBox: "0 0 24 24", className: "mbm-folder-icon", "aria-hidden": true },
                    h("path", { d: "M2.5 5.5h7l2 2h10v12h-19z", fill: "currentColor" })),
                letters && h("span", { className: `mbm-folder-text mbm-folder-text-${Math.max(5, Array.from(letters).length)}` }, letters),
                showButtonCount && h("span", { className: "mbm-badge" }, entry.count),
                showActive && entry.active && h("span", { className: "mbm-active-dot mbm-visible" }),
                view.listView && h("span", { className: "mbm-label" }, name)));
        }),
        showPages && h("div", { ref: bar, className: "mbm-controls",
            style: { left: direction === 3 ? Math.max(0, left + 48 * scale + barWidth <= viewport.width ? left + 48 * scale : left - barWidth - 8 * scale) : Math.max(0, Math.min(left, viewport.width - barWidth)),
                top: direction === 3 ? Math.min(viewport.height - 25 * scale, top) : Math.max(0, top - 30 * scale) } },
                h("button", { type: "button", disabled: view.page === 0, "aria-label": t("Previous"),
                    onClick: () => controller.current?.changePage(-1) },
                    h("svg", { viewBox: "0 0 16 16", width: 16, height: 16 }, h("path", { d: "M10 3L5 8l5 5", fill: "none", stroke: "currentColor", strokeWidth: 2 }))),
                h("span", null, `${view.page + 1}/${view.pages}`),
                h("button", { type: "button", disabled: view.page + 1 >= view.pages, "aria-label": t("Next"),
                    onClick: () => controller.current?.changePage(1) },
                    h("svg", { viewBox: "0 0 16 16", width: 16, height: 16 }, h("path", { d: "M6 3l5 5-5 5", fill: "none", stroke: "currentColor", strokeWidth: 2 })))),
        editing && h(Panel, { className: "mbm-editor", header: h("div", { className: "mbm-editor-title" }, t("Settings")), draggable: true,
            initialPosition: { x: fraction(editorLeft, viewport.width - editorWidth), y: fraction(editorTop, viewport.height - editorHeight) },
            onClose: () => setEditor(null) },
            h("div", { className: "mbm-editor-body", style: { height: `${editorHeight - headerHeight}px` },
                onMouseDown: event => event.stopPropagation(), onClick: event => event.stopPropagation(),
                onWheel: event => event.stopPropagation() },
                h("div", { className: "mbm-column mbm-settings", style: { height: `${columnHeight}px` } },
                    check("Enabled", enabled, value => setOption("enabled", value)),
                    check("Locked", locked, value => setOption("locked", value)),
                    check("ShowButtonCount", showButtonCount, value => setOption("showButtonCount", value)),
                    check("EditVisibility", selecting, value => setSelection(value)),
                    check("ListView", listView, value => setOption("listView", value)),
                    check("ShowActive", showActive, value => setOption("showActive", value)),
                    h("div", { className: "mbm-option" }, h("span", null, t("Grouping")),
                        h("div", { className: "mbm-choices" },
                            small(t("Combined"), grouping === 0, () => setOption("grouping", 0)),
                            small(t("Separate"), grouping === 1, () => setOption("grouping", 1)))),
                    h("div", { className: "mbm-option" }, h("span", null, t("Direction")),
                        h("div", { className: "mbm-choices" }, [0, 1, 2, 3].map(value => {
                            const label = t(["Below", "Right", "Left", "Above"][value]);
                            return h(Tooltip, { key: value, tooltip: label }, small(
                                icon(["M8 3v10M4 9l4 4 4-4", "M3 8h10M9 4l4 4-4 4", "M13 8H3M7 4L3 8l4 4", "M8 13V3M4 7l4-4 4 4"][value]),
                                direction === value, () => setOption(directionKey, value), { "aria-label": label, className: `mbm-arrow ${direction === value ? "mbm-selected" : ""}` }));
                        }))),
                    h("div", { className: "mbm-option" }, h("span", null, t("Rows")),
                        h("div", { className: "mbm-choices mbm-stepper" },
                            small("−", false, () => setOption("rows", rows - 1), { disabled: rows <= 1, "aria-label": `${t("Rows")} −` }),
                            h("span", { className: "mbm-stepper-value" }, rows),
                            small("+", false, () => setOption("rows", rows + 1), { disabled: rows >= 10, "aria-label": `${t("Rows")} +` }))),
                    h("div", { className: "mbm-section-title" }, h("span", null, side === "all" ? t("Groups")
                        : `${t("Groups")} (${t(side === "left" ? "LeftLauncherShort" : "RightLauncherShort")})`),
                        groupNames.length > 0 && info("GroupsHint")),
                    groupNames.length === 0 && h("p", { className: "mbm-hint" }, t("GroupsHint")),
                    h("div", { ref: groupBox, className: "mbm-fill", style: listHeights.groups ? { height: `${listHeights.groups}px` } : null },
                    h(Scrollable, { className: "mbm-group-list", vertical: true, horizontal: false, trackVisibility: "scrollable" },
                    groupNames.map((name, index) => h("div", { key: `group-${index}-${name}`, className: "mbm-row" },
                        textInput(name, t("GroupName"), value => {
                            if (value.trim() && value.trim() !== name) trigger(group, "renameGroup", index, value.trim());
                        }),
                        h(Tooltip, { tooltip: t("FolderLetters") }, h("div", { className: "mbm-choices mbm-letters" },
                            small("−", false, () => trigger(group, "setGroupLetters", index, folderLetters(index) - 1),
                                { disabled: folderLetters(index) <= 0, "aria-label": `${t("FolderLetters")} −` }),
                            h("span", { className: "mbm-stepper-value" }, folderLetters(index)),
                            small("+", false, () => trigger(group, "setGroupLetters", index, folderLetters(index) + 1),
                                { disabled: folderLetters(index) >= 7, "aria-label": `${t("FolderLetters")} +` }))),
                        h("span", { className: "mbm-count" }, memberCount(index)),
                        h("button", { type: "button", className: "mbm-icon-button", "aria-label": t("RemoveGroup"),
                            onClick: () => {
                                setFolder(folder === index ? -1 : folder > index ? folder - 1 : folder);
                                trigger(group, "removeGroup", index);
                            } }, icon("M4 4l8 8M12 4l-8 8")))))),
                    h("div", { ref: footer, className: "mbm-footer" },
                        h("button", { type: "button", className: "mbm-small-button", disabled: groupNames.length >= MAX_GROUPS,
                            onClick: () => trigger(group, "addGroup", `${t("NewGroup")} ${groupNames.length + 1}`) }, `+ ${t("AddGroup")}`),
                        h("button", { type: "button", className: "mbm-small-button", onClick: () => trigger(group, "reset") }, t("Reset")))),
                h("div", { className: "mbm-column mbm-buttons", style: { height: `${columnHeight}px` } },
                    h("div", { className: "mbm-section-title" }, h("span", null, `${t("Selection")} (${view.items.length})`), info("SelectionHint")),
                    !hookAvailable && h("p", { className: "mbm-hint" }, t("Unavailable")),
                    view.items.length === 0 && h("p", { className: "mbm-hint" }, t("Empty")),
                    h("div", { ref: listBox, className: "mbm-fill", style: listHeights.buttons ? { height: `${listHeights.buttons}px` } : null },
                    h(Scrollable, { className: "mbm-list", vertical: true, horizontal: false, trackVisibility: "scrollable" }, view.items.map(item => {
                        const name = customNames.get(item.id) || item.name;
                        const groupIndex = assignments.has(item.id) ? Number(assignments.get(item.id)) : -1;
                        const groupName = groupNames[groupIndex];
                        return h("div", { key: item.id, className: "mbm-entry",
                            onMouseEnter: () => controller.current?.highlight(item.id, true),
                            onMouseLeave: () => controller.current?.highlight(item.id, false) },
                            h("div", { className: "mbm-row" },
                                renaming === item.id ? textInput(name, t("Rename"), value => commitName(item.id, value), () => setRenaming(null)) :
                                h(Checkbox, {
                                    className: `mbm-item ${item.supported ? "" : "mbm-unsupported"} ${item.active ? "mbm-item-active" : ""}`,
                                    label: name, checked: item.supported && !excludedIds.has(item.id),
                                    disabled: !item.supported || !selecting,
                                    title: item.supported ? name : t("Unsupported"),
                                    onChange: include => controller.current?.includeButton(item.id, include)
                                }),
                                item.supported && groupNames.length > 0 && h(Tooltip, { tooltip: t("AssignGroup") }, h("button", { type: "button",
                                    className: `mbm-chip ${groupName ? "" : "mbm-chip-empty"} ${picking === item.id ? "mbm-selected" : ""}`,
                                    "aria-label": `${t("AssignGroup")}: ${groupName || t("NoGroup")}`, "aria-expanded": picking === item.id,
                                    onClick: event => { event.stopPropagation(); setPicking(picking === item.id ? null : item.id); } },
                                    icon("M2 4.5h4l1.5 1.5H14v6.5H2z", 12), h("span", null, groupName || t("NoGroup")))),
                                item.supported && renaming !== item.id && h(Tooltip, { tooltip: t("Rename") }, h("button", { type: "button",
                                    className: "mbm-icon-button", "aria-label": t("Rename"),
                                    onClick: event => { event.stopPropagation(); setRenaming(item.id); } },
                                    icon("M3 13l1-4 6.5-6.5 3 3L7 12zM9.5 3.5l3 3")))),
                            picking === item.id && h("div", { className: "mbm-picker" },
                                small(t("NoGroup"), groupIndex < 0, () => assignGroup(item.id, -1)),
                                groupNames.map((entry, index) => h(React.Fragment, { key: index },
                                    small(entry, groupIndex === index, () => assignGroup(item.id, index))))));
                    })))))));
}

// Extending the hook itself covers existing and later registrations. No
// interception of append(), no enumeration of private registry internals.
export default function register(registry) {
    const path = "game-ui/modding/modding-hook.tsx";
    try {
        if (typeof registry.get(path, "ModdingHook") !== "function") throw new Error("ModdingHook unavailable");
        registry.extend(path, "ModdingHook", Previous => function DockScope(props) {
            const start = useRef(null);
            const tracked = props.name === "GameTopRight" || props.name === "GameTopLeft";
            useLayoutEffect(() => {
                if (!tracked || !start.current?.parentElement) return;
                const parent = start.current.parentElement;
                const previous = parent.getAttribute("data-mbm-scope");
                parent.setAttribute("data-mbm-scope", props.name);
                return () => {
                    if (previous === null) parent.removeAttribute("data-mbm-scope");
                    else parent.setAttribute("data-mbm-scope", previous);
                };
            }, [tracked, props.name]);
            if (!tracked) return h(Previous, props);
            // Invisible range markers preserve the original flex parent, child
            // selectors and spacing. No wrapper remains when the dock is off.
            return h(React.Fragment, null,
                h("span", { ref: start, "data-mbm-start": props.name, style: { display: "none" } }),
                h(Previous, props),
                h("span", { "data-mbm-end": props.name, style: { display: "none" } }));
        });
        hookAvailable = true;
    } catch (error) {
        console.warn("[ModButtonManager] Shared mod UI hook unavailable; original buttons are unchanged.", error);
    }
    registry.append("Game", Manager);
}
