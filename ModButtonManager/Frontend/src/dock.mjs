// Set to true to write the button detection diagnostics to the UI log.
const MBM_DEBUG_LOG = false;
const MANAGED = "data-mbm-managed";
const HIDDEN = "data-mbm-hidden";
const OWNED = [MANAGED, HIDDEN, "data-mbm-highlight", "data-mbm-excluded", "data-mbm-reordering"];
const VARIABLES = ["--mbm-left", "--mbm-top"];
const FORWARDED_EVENTS = ["mousedown", "mouseup", "click", "dblclick", "contextmenu"];
const originalHoverBounds = new WeakMap();
export const LIST_LABEL_WIDTH = 150;
const LIST_ROWS = 10;
const ACTIVE_ATTRIBUTES = ["aria-pressed", "aria-checked", "aria-selected"];
// Mods mark an open window with a state class such as selected_xxxx or active.
const ACTIVE_CLASS = /(?:^|[\s_-])(?:selected|active|toggled|checked)(?=$|[\s_-])/i;

export function attached(element) {
    if (!element) return false;
    if (typeof element.isConnected === "boolean") return element.isConnected;
    for (let current = element; current; current = current.parentNode)
        if (current === document || current === document.documentElement || current === document.body) return true;
    return false;
}

export function nearest(element, selector) {
    if (!element) return null;
    if (typeof element.closest === "function") return element.closest(selector);
    const matches = Array.from(document.querySelectorAll(selector));
    for (let current = element; current; current = current.parentElement)
        if (matches.indexOf(current) >= 0) return current;
    return null;
}

function computed(element) { return getComputedStyle(element) || {}; }

function contains(parent, child) {
    for (let current = child; current; current = current.parentElement) if (current === parent) return true;
    return false;
}

function dispatchMouse(target, type, bubbles, event = {}) {
    const forwarded = document.createEvent("MouseEvent");
    forwarded.initMouseEvent(type, bubbles, event.cancelable ?? false, null,
        event.detail ?? 0, event.screenX ?? 0, event.screenY ?? 0, event.clientX ?? 0, event.clientY ?? 0,
        !!event.ctrlKey, !!event.altKey, !!event.shiftKey, !!event.metaKey, event.button ?? 0, null);
    target.dispatchEvent(forwarded);
}

function hoverAnchors(button) {
    // The source button already has dock coordinates. Some tooltips instead
    // measure a wrapper that still sits in the original toolbar.
    const anchors = [button];
    for (let parent = button.parentElement; parent && !parent.hasAttribute("data-mbm-scope") &&
        parent.children.length === 1; parent = parent.parentElement) anchors.push(parent);
    return anchors;
}

function leaveAnchors(anchors, event) {
    const target = anchors.find(attached) ?? anchors[0];
    dispatchMouse(target, "mouseout", true, event);
    for (const anchor of anchors) dispatchMouse(anchor, "mouseleave", false, event);
}

export function isActive(button) {
    for (const node of hoverAnchors(button)) {
        if (ACTIVE_ATTRIBUTES.some(name => node.getAttribute?.(name) === "true")) return true;
        if (ACTIVE_CLASS.test(node.getAttribute?.("class") || "")) return true;
    }
    return false;
}

export function hash(value) {
    let result = 2166136261;
    for (let i = 0; i < value.length; i++) {
        result ^= value.charCodeAt(i);
        result = Math.imul(result, 16777619);
    }
    return (result >>> 0).toString(16).padStart(8, "0");
}

function classSignature(element) {
    return (element.getAttribute("class") || "").split(/\s+/)
        .filter(name => name && !/active|selected|disabled|hover|focus|pressed/i.test(name))
        // CSS module hashes can change between mod builds.
        .map(name => name.replace(/_[a-zA-Z0-9+/=-]{3,}$/, "")).sort().join(".");
}

export function buttonSignature(button, scope) {
    const parts = [scope.getAttribute("data-mbm-scope") || ""];
    let current = button;
    for (let i = 0; current && current !== scope && i < 5; i++, current = current.parentElement)
        parts.push(classSignature(current));
    const icons = Array.from(button.querySelectorAll("img, use, path, polygon, circle, rect"));
    for (const icon of icons) {
        parts.push(icon.tagName, icon.getAttribute("src")?.split("?")[0] || "",
            icon.getAttribute("href") || icon.getAttribute("xlink:href") || "",
            icon.getAttribute("d") || icon.getAttribute("points") || "",
            icon.getAttribute("cx") || "", icon.getAttribute("r") || "");
    }
    // Names are a last resort: avoid losing selections on a language change.
    if (!parts.slice(1).some(Boolean))
        parts.push(button.getAttribute("aria-label") || button.getAttribute("title") || button.textContent || "");
    return hash(parts.join("|"));
}

function visible(element) {
    if (!attached(element)) return false;
    // Our own visibility:hidden is intentional for a closed dock. Do not
    // confuse it with the source mod removing/hiding its launcher.
    const managed = nearest(element, `[${MANAGED}="true"]`);
    let belowManaged = !!managed;
    for (let current = element; current; current = current.parentElement) {
        const style = computed(current);
        if (current.hidden === true || style.display === "none" || style.opacity === "0" ||
            current.style?.display === "none" || current.style?.visibility === "hidden" ||
            (!belowManaged && (style.visibility === "hidden" || style.visibility === "collapse"))) return false;
        if (current === managed) belowManaged = false;
    }
    return true;
}

function carrierFor(button) {
    // React owns the parent: it may also host a tool window, even when that
    // window is currently closed. Never hide or reposition that shared owner.
    return button;
}

function inHookRange(element, scope) {
    // The native parent may also contain vanilla controls. Only collect nodes
    // between this hook's markers, never every button in that parent.
    let child = element;
    while (child && child.parentElement !== scope) child = child.parentElement;
    if (!child) return false;
    const name = scope.getAttribute("data-mbm-scope");
    for (let sibling = child.previousSibling; sibling; sibling = sibling.previousSibling) {
        if (sibling.getAttribute?.("data-mbm-end") === name) return false;
        if (sibling.getAttribute?.("data-mbm-start") === name) return true;
    }
    return false;
}

function trafficToolLaunchers(scope) {
    // TTE's FloatingButton is a div inside its direct Tooltip wrapper. Its
    // panels are siblings, and also contain images: never scan all clickable
    // divs or all icons in the mod root. Support both vanilla and fallback CSS.
    return Array.from(scope.querySelectorAll("#c2vm-tle > div > div > img"))
        .filter(icon => icon.parentElement.children.length === 1 &&
            icon.parentElement.parentElement.children.length === 1)
        .map(icon => icon.parentElement);
}

function eligible(button, scope, launcherRoot = null) {
    if (nearest(button, "[data-mbm-ui], [role=dialog], [role=menu], [role=listbox]")) return false;
    // A nested role=button belongs to the outer control, not a second launcher.
    if (nearest(button.parentElement, "button, [role=button]")) return false;
    if (!visible(button)) return false;
    const rect = button.getBoundingClientRect();
    if (rect.width < 12 || rect.height < 12 || rect.width > 96 || rect.height > 96) return false;
    // GameTopLeft is also used for windows. Do not grab their action buttons.
    for (let parent = button.parentElement; parent && parent !== scope && parent !== launcherRoot; parent = parent.parentElement) {
        const bounds = (originalHoverBounds.get(parent) ?? parent.getBoundingClientRect).call(parent);
        if (bounds.height > 112 ||
            parent.querySelector("input, select, textarea, [role=slider]")) return false;
    }
    return true;
}

function positioningContext(carrier) {
    let block = null;
    for (let parent = carrier.parentElement; parent; parent = parent.parentElement) {
        const style = computed(parent);
        const transform = style.transform || "none";
        if (style.perspective && style.perspective !== "none") return null;
        if (transform !== "none") {
            const matrix = transform.match(/^matrix\(([^)]+)\)$/);
            if (matrix) {
                const m = matrix[1].split(/[,\s]+/).map(Number);
                if (m.length !== 6 || m.some(value => !Number.isFinite(value)) ||
                    Math.abs(m[1]) > 0.00001 || Math.abs(m[2]) > 0.00001 || m[0] <= 0 || m[3] <= 0) return null;
            } else if (!/^(?:(?:translate(?:X|Y)?|scale(?:X|Y)?)\([^)]*\)\s*)+$/.test(transform)) return null;
        }
        if (!block && (transform !== "none" || (style.filter && style.filter !== "none") ||
            /paint|layout|strict|content/.test(style.contain || "") ||
            /transform|perspective|filter/.test(style.willChange || ""))) block = parent;
    }
    if (!block) return { left: 0, top: 0, scaleX: 1, scaleY: 1 };
    const rect = (originalHoverBounds.get(block) ?? block.getBoundingClientRect).call(block);
    const width = Number(block.offsetWidth);
    const height = Number(block.offsetHeight);
    if (!(width > 0 && height > 0)) return null;
    const scaleX = rect.width / width;
    const scaleY = rect.height / height;
    if (!(scaleX > 0 && scaleY > 0)) return null;
    return { left: rect.left + (Number(block.clientLeft) || 0) * scaleX,
        top: rect.top + (Number(block.clientTop) || 0) * scaleY, scaleX, scaleY };
}

function nameFor(button, generic, index) {
    const name = button.getAttribute("aria-label") || button.getAttribute("title") ||
        button.querySelector("img[alt]")?.getAttribute("alt") || button.textContent?.trim();
    if (name) return name.replace(/\s+/g, " ").slice(0, 100);
    const icon = button.querySelector("img[src]")?.getAttribute("src")?.split("/").pop()?.split(".")[0];
    const className = classSignature(button).split(".").find(part => !/^(button|launcher|icon)$/i.test(part));
    return `${generic} ${index + 1}${icon || className ? ` · ${icon || className}` : ""}`;
}

export function calculateLayout(anchor, count, direction, requestedRows, viewport, cell, cellWidth = cell) {
    const gap = Math.max(4, cell * 0.12);
    const margin = gap;
    const screenColumns = Math.max(1, Math.floor((viewport.width - 2 * margin) / cellWidth));
    const rows = Math.max(1, Math.min(requestedRows, Math.floor((viewport.height - 2 * margin) / cell)));
    let maximumColumns = screenColumns;
    let resolvedDirection = direction;
    if (direction === 1 || direction === 2) {
        const available = direction === 1 ? viewport.width - anchor.right - gap - margin : anchor.left - gap - margin;
        maximumColumns = Math.min(screenColumns, Math.floor(available / cellWidth));
        if (maximumColumns < 1 || (count > maximumColumns * rows && count <= screenColumns * rows)) {
            resolvedDirection = 0;
            maximumColumns = screenColumns;
        }
    }
    const capacity = Math.max(1, maximumColumns * rows);
    const columns = Math.min(maximumColumns, Math.max(1, Math.ceil(Math.min(count, capacity) / rows)));
    const width = columns * cellWidth;
    // Only filled rows count, otherwise an upward dock floats above the launcher.
    const usedRows = Math.max(1, Math.ceil(Math.min(Math.max(1, count), capacity) / columns));
    const height = usedRows * cell;
    let left = resolvedDirection === 1 ? anchor.right + gap :
        resolvedDirection === 2 ? anchor.left - gap - width : anchor.left;
    let top = resolvedDirection === 3 ? anchor.top - gap - height :
        resolvedDirection === 0 ? anchor.bottom + gap : anchor.top;
    if (resolvedDirection === 3 && top < margin && anchor.bottom + gap + height <= viewport.height - margin)
        top = anchor.bottom + gap;
    if (top + height > viewport.height - margin && resolvedDirection === 0)
        top = anchor.top - gap - height;
    left = Math.max(margin, Math.min(left, viewport.width - width - margin));
    top = Math.max(margin, Math.min(top, viewport.height - height - margin));
    return { left, top, width, height, columns, rows, usedRows, cell, cellWidth, capacity, direction: resolvedDirection,
        pages: Math.max(1, Math.ceil(count / capacity)) };
}

// Vertical docks unfold a folder beside the dock, horizontal docks below or above it.
export function calculateFolderLayout(slot, dock, count, direction, viewport, cell, cellWidth = cell) {
    const gap = Math.max(4, cell * 0.12);
    const margin = gap;
    const vertical = dock.usedRows > dock.columns;
    let columns, rows;
    if (vertical) {
        rows = Math.max(1, Math.min(count, Math.floor((viewport.height - 2 * margin) / cell)));
        columns = Math.max(1, Math.ceil(count / rows));
    } else {
        columns = Math.max(1, Math.min(count, Math.floor((viewport.width - 2 * margin) / cellWidth)));
        rows = Math.max(1, Math.ceil(count / columns));
    }
    const width = columns * cellWidth;
    const height = rows * cell;
    let left, top;
    if (vertical) {
        const roomRight = viewport.width - margin - (dock.left + dock.width + gap);
        const roomLeft = dock.left - gap - margin;
        const preferRight = direction === 1 ? true : direction === 2 ? false : roomRight >= roomLeft;
        const right = preferRight ? roomRight >= width || roomRight >= roomLeft : !(roomLeft >= width || roomLeft >= roomRight);
        left = right ? dock.left + dock.width + gap : dock.left - gap - width;
        top = direction === 3 ? slot.top + cell - height : slot.top;
    } else {
        const roomBelow = viewport.height - margin - (dock.top + dock.height + gap);
        const roomAbove = dock.top - gap - margin;
        const preferBelow = direction === 0 ? true : direction === 3 ? false : roomBelow >= roomAbove;
        const below = preferBelow ? roomBelow >= height || roomBelow >= roomAbove : !(roomAbove >= height || roomAbove >= roomBelow);
        top = below ? dock.top + dock.height + gap : dock.top - gap - height;
        left = direction === 2 ? slot.left + cellWidth - width : slot.left;
    }
    left = Math.max(margin, Math.min(left, viewport.width - width - margin));
    top = Math.max(margin, Math.min(top, viewport.height - height - margin));
    const at = index => vertical
        ? { left: left + Math.floor(index / rows) * cellWidth, top: top + (index % rows) * cell }
        : { left: left + (index % columns) * cellWidth, top: top + Math.floor(index / columns) * cell };
    return { left, top, width, height, columns, rows, capacity: columns * rows, at, vertical };
}

export function parseMap(value) {
    const result = new Map();
    for (const entry of (value || "").split("|")) {
        const split = entry.indexOf("=");
        if (split > 0) result.set(entry.slice(0, split), entry.slice(split + 1));
    }
    return result;
}

export function parseOrder(value) {
    return Array.from(new Set((value || "").split("|").filter(id => /^[a-f0-9]{8}-[0-9]{1,4}$/.test(id))));
}

export class DockController {
    constructor(anchor, config, onChange, generic, onInclude = () => {}, onOrder = () => {}) {
        this.anchor = anchor;
        this.config = config;
        this.onChange = onChange;
        this.generic = generic;
        this.onInclude = onInclude;
        this.onOrder = onOrder;
        this.order = parseOrder(config.order);
        this.receivedOrder = config.order || "";
        this.pendingOrders = [];
        this.reordering = null;
        this.owned = new Map();
        this.items = [];
        this.renderedItems = [];
        this.previews = new Map();
        this.hover = null;
        this.open = false;
        this.page = 0;
        this.highlighted = null;
        this.snapshot = "";
        this.stopped = false;
        this.frame = 0;
        this.scopes = [];
        this.appliedStyles = new Map();
        this.pendingIncludes = new Map();
        this.settleFrames = 0;
        this.editEvent = event => {
            if (event.type === "click" && Date.now() < this.suppressReorderClickUntil) {
                event.preventDefault(); event.stopPropagation(); event.stopImmediatePropagation?.();
                return;
            }
            if (this.reordering && event.type === "mouseup") {
                event.preventDefault(); event.stopPropagation(); event.stopImmediatePropagation?.();
                this.finishReorder();
                return;
            }
            if (!this.config.selecting || !this.open) return;
            let item = this.renderedItems.find(item => item.supported && contains(item.carrier, event.target) &&
                item.carrier.getAttribute(MANAGED) === "true" && item.carrier.getAttribute(HIDDEN) !== "true");
            const tail = event.type !== "mousedown" && (event.button === 2 || event.type === "contextmenu");
            if (!item && tail && this.selectionGesture && Date.now() - this.selectionGesture.time < 1000 &&
                contains(this.selectionGesture.carrier, event.target))
                item = this.items.find(entry => entry.id === this.selectionGesture.id);
            if (!item) return;
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation?.();
            if (event.type === "mousedown" && event.button === 0) {
                this.reordering = item.id;
                this.startDragPreview(item, event);
                this.refresh();
            }
            const rightDown = event.type === "mousedown" && (event.button === 2 || event.which === 3);
            const duplicateMenu = event.type === "contextmenu" && this.lastRightDown?.id === item.id &&
                Date.now() - this.lastRightDown.time < 1000;
            if (rightDown || (event.type === "contextmenu" && !duplicateMenu)) {
                if (rightDown) {
                    this.lastRightDown = { id: item.id, time: Date.now() };
                    this.selectionGesture = { id: item.id, carrier: item.carrier, time: Date.now() };
                }
                this.includeButton(item.id, this.config.excluded.split("|").indexOf(item.id) >= 0);
            }
        };
        this.reorderMove = event => {
            if (!this.reordering) return;
            this.moveDragPreview(event);
            event.preventDefault(); event.stopPropagation(); event.stopImmediatePropagation?.();
            const target = this.renderedItems.find(item => {
                if (item.carrier.getAttribute(HIDDEN) === "true") return false;
                const rect = item.carrier.getBoundingClientRect();
                return event.clientX >= rect.left && event.clientX <= rect.right &&
                    event.clientY >= rect.top && event.clientY <= rect.bottom;
            });
            if (!target || target.id === this.reordering) return;
            const from = this.order.indexOf(this.reordering);
            const to = this.order.indexOf(target.id);
            if (from < 0 || to < 0) return;
            this.order.splice(from, 1);
            this.order.splice(to, 0, this.reordering);
            this.refresh();
        };
        this.reorderBlur = () => this.finishReorder();
        this.hoverBlur = () => this.endHover();
        document.addEventListener("mousemove", this.reorderMove, true);
        window.addEventListener("blur", this.reorderBlur);
        window.addEventListener("blur", this.hoverBlur);
        this.editEvents = ["mousedown", "mouseup", "click", "dblclick", "contextmenu"];
        for (const event of this.editEvents) document.addEventListener(event, this.editEvent, true);
        this.request = () => {
            if (!this.frame && !this.stopped) this.frame = requestAnimationFrame(() => {
                this.frame = 0;
                this.refresh();
                if (this.settleFrames > 0) { this.settleFrames--; this.request(); }
            });
        };
        this.observer = typeof MutationObserver === "function" ? new MutationObserver(records => {
            if (records.some(record => {
                if (nearest(record.target, "[data-mbm-ui]")) return false;
                return record.type !== "attributes" || record.attributeName !== "style" ||
                    this.appliedStyles.get(record.target) !== record.target.getAttribute("style");
            })) this.settle();
        }) : null;
        this.timer = setInterval(this.request, 750);
        window.addEventListener("resize", this.request);
        this.refresh();
    }

    settle() {
        this.settleFrames = 2;
        this.request();
    }

    includeButton(id, include) {
        this.pendingIncludes.set(id, include);
        const excluded = new Set(this.config.excluded.split("|").filter(Boolean));
        if (include) excluded.delete(id); else excluded.add(id);
        this.config = { ...this.config, excluded: Array.from(excluded).join("|") };
        this.refresh();
        this.settle();
        this.onInclude(id, include);
    }

    saveOrder() {
        const value = this.order.join("|");
        if (value === (this.pendingOrders.length ? this.pendingOrders[this.pendingOrders.length - 1] : this.receivedOrder)) return;
        this.pendingOrders.push(value);
        this.onOrder(value);
    }

    startDragPreview(item, event) {
        this.removeDragPreview();
        // Reuse the styled, inert icon copy used for excluded buttons, but
        // keep it out of the selection-preview cache and the dock layout.
        const preview = this.preview(item, new Map());
        const rect = item.carrier.getBoundingClientRect();
        preview.carrier.className = "mbm-drag-preview";
        preview.carrier.setAttribute("aria-hidden", "true");
        this.dragPreview = { ...preview,
            offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top };
        this.moveDragPreview(event);
    }

    moveDragPreview(event) {
        const preview = this.dragPreview;
        if (!preview) return;
        const context = positioningContext(preview.carrier) || preview.context;
        preview.carrier.style.left = `${(event.clientX - preview.offsetX - context.left) / context.scaleX}px`;
        preview.carrier.style.top = `${(event.clientY - preview.offsetY - context.top) / context.scaleY}px`;
    }

    removeDragPreview() {
        this.dragPreview?.carrier.parentNode?.removeChild(this.dragPreview.carrier);
        this.dragPreview = null;
    }

    finishReorder() {
        if (!this.reordering) return;
        this.reordering = null;
        this.removeDragPreview();
        this.suppressReorderClickUntil = Date.now() + 300;
        this.saveOrder();
        this.refresh();
    }

    update(config, open) {
        if (!config.selecting || !config.enabled || !open) this.finishReorder();
        const incoming = config.order || "";
        if (incoming !== this.receivedOrder) {
            this.receivedOrder = incoming;
            const acknowledged = this.pendingOrders.indexOf(incoming);
            if (acknowledged >= 0) this.pendingOrders.splice(0, acknowledged + 1);
            else {
                this.pendingOrders = [];
                this.order = parseOrder(incoming);
            }
        }
        const excluded = new Set(config.excluded.split("|").filter(Boolean));
        for (const [id, include] of this.pendingIncludes) {
            if (excluded.has(id) === !include) this.pendingIncludes.delete(id);
            else if (include) excluded.delete(id); else excluded.add(id);
        }
        this.config = { ...config, excluded: Array.from(excluded).join("|") };
        this.open = open;
        this.refresh();
        this.settle();
    }

    changePage(delta) {
        this.page = Math.max(0, this.page + delta);
        this.refresh();
    }

    own(carrier) {
        if (this.owned.has(carrier)) return;
        this.owned.set(carrier, {
            attributes: OWNED.map(name => [name, carrier.getAttribute(name)]),
            variables: VARIABLES.map(name => [name, carrier.style.getPropertyValue(name), carrier.style.getPropertyPriority?.(name) || ""])
        });
    }

    restore(keep = null) {
        for (const [element, state] of this.owned) {
            if (keep?.has(element)) continue;
            for (const [name, value] of state.attributes) {
                if (value === null) element.removeAttribute(name); else element.setAttribute(name, value);
            }
            for (const [name, value, priority] of state.variables) {
                if (value) element.style.setProperty(name, value, priority); else element.style.removeProperty(name);
            }
            this.owned.delete(element);
        }
    }

    preview(item, cache = this.previews) {
        const markup = item.button.outerHTML;
        let preview = cache.get(item.id);
        if (!preview) {
            const carrier = document.createElement("div");
            carrier.setAttribute("data-mbm-ui", "true");
            carrier.setAttribute("data-mbm-preview", item.id);
            carrier.style.pointerEvents = "auto";
            carrier.style.display = "flex";
            carrier.style.alignItems = "center";
            carrier.style.justifyContent = "center";
            (nearest(this.anchor, "[data-mbm-ui]") || this.anchor.parentElement).appendChild(carrier);
            preview = { carrier, markup: null };
            cache.set(item.id, preview);
        }
        const rect = item.button.getBoundingClientRect();
        const context = positioningContext(preview.carrier) || { left: 0, top: 0, scaleX: 1, scaleY: 1 };
        preview.carrier.style.width = `${rect.width / context.scaleX}px`;
        preview.carrier.style.height = `${rect.height / context.scaleY}px`;
        if (preview.markup !== markup) {
            const copy = item.button.cloneNode(true);
            const originals = [item.button, ...Array.from(item.button.querySelectorAll("*"))];
            const copies = [copy, ...Array.from(copy.querySelectorAll("*"))];
            const ids = new Map();
            const prefix = cache === this.previews ? "mbm-preview" : "mbm-drag";
            copies.forEach(node => {
                const id = node.getAttribute("id");
                if (id) ids.set(id, `${prefix}-${item.id}-${id}`);
            });
            copies.forEach((node, index) => {
                for (const attribute of Array.from(node.attributes)) {
                    if (/^on/i.test(attribute.name) || attribute.name === "data-fixture" ||
                        attribute.name.startsWith("data-mbm-")) node.removeAttribute(attribute.name);
                    else {
                        let value = attribute.value;
                        if (attribute.name === "id") value = ids.get(value);
                        for (const [oldId, newId] of ids) {
                            if ((attribute.name === "href" || attribute.name === "xlink:href") && value === `#${oldId}`) value = `#${newId}`;
                            value = value.split(`url(#${oldId})`).join(`url(#${newId})`);
                        }
                        if (value !== attribute.value) node.setAttribute(attribute.name, value);
                    }
                }
                const style = computed(originals[index]);
                for (const property of ["width", "height", "color", "background-color", "background-image",
                    "padding-top", "padding-right", "padding-bottom", "padding-left",
                    "border-top-width", "border-right-width", "border-bottom-width", "border-left-width",
                    "border-top-style", "border-right-style", "border-bottom-style", "border-left-style",
                    "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
                    "border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius",
                    "display", "align-items", "justify-content", "font-size", "font-family", "cursor",
                    "fill", "stroke", "mask-image", "mask-size", "mask-position", "mask-repeat"]) {
                    const value = style.getPropertyValue(property);
                    if (value && value !== "auto" && value !== "initial") node.style.setProperty(property, value);
                }
                node.setAttribute("tabindex", "-1");
            });
            copy.style.position = "relative";
            copy.style.left = "auto";
            copy.style.top = "auto";
            copy.style.margin = "0";
            while (preview.carrier.firstChild) preview.carrier.removeChild(preview.carrier.firstChild);
            preview.carrier.appendChild(copy);
            preview.markup = markup;
            preview.button = copy;
        }
        return { ...item, carrier: preview.carrier, button: preview.button,
            context };
    }

    startHover(preview, event) {
        const { carrier, source } = preview;
        if (this.hover?.preview === preview || !this.open || !attached(source) || source.disabled ||
            preview.excluded || this.config.selecting || carrier.getAttribute(HIDDEN) === "true") return;
        this.endHover();
        const anchors = hoverAnchors(source);
        const rect = () => carrier.getBoundingClientRect();
        const geometry = [];
        for (const anchor of anchors.slice(1)) {
            const original = Object.getOwnPropertyDescriptor(anchor, "getBoundingClientRect");
            if (original ? !original.configurable : !Object.isExtensible(anchor)) continue;
            const getBounds = anchor.getBoundingClientRect;
            Object.defineProperty(anchor, "getBoundingClientRect",
                { configurable: true, writable: true, enumerable: original?.enumerable ?? false, value: rect });
            originalHoverBounds.set(anchor, getBounds);
            geometry.push({ anchor, original });
        }
        this.hover = { preview, anchors, geometry, rect };
        dispatchMouse(source, "mouseover", true, event);
        for (const anchor of anchors.slice().reverse()) dispatchMouse(anchor, "mouseenter", false, event);
    }

    endHover(event) {
        if (!this.hover) return;
        const { anchors, geometry, rect } = this.hover;
        this.hover = null;
        for (const { anchor, original } of geometry) {
            originalHoverBounds.delete(anchor);
            if (anchor.getBoundingClientRect !== rect) continue;
            if (original) Object.defineProperty(anchor, "getBoundingClientRect", original);
            else delete anchor.getBoundingClientRect;
        }
        leaveAnchors(anchors, event);
    }

    dockButton(item, excluded) {
        // Paint next to the launcher while leaving the source in its React tree.
        const display = this.preview(item);
        const preview = this.previews.get(item.id);
        if (!preview.source) {
            const enter = event => {
                if (!contains(display.carrier, event.relatedTarget)) this.startHover(preview, event);
            };
            const leave = event => {
                if (this.hover?.preview === preview && !contains(display.carrier, event.relatedTarget))
                    this.endHover(event);
            };
            for (const type of ["mouseover", "mouseenter"]) display.carrier.addEventListener(type, enter);
            for (const type of ["mouseout", "mouseleave"]) display.carrier.addEventListener(type, leave);
            display.carrier.addEventListener("mousemove", event => this.startHover(preview, event));
            for (const type of FORWARDED_EVENTS) {
                display.carrier.addEventListener(type, event => {
                    const source = preview.source;
                    if (!attached(source) || source.disabled || preview.excluded ||
                        this.config.selecting || display.carrier.getAttribute(HIDDEN) === "true") return;
                    dispatchMouse(source, type, event.bubbles, event);
                    event.preventDefault();
                    event.stopPropagation();
                });
            }
        }
        preview.source = item.button;
        preview.excluded = excluded;
        if (!excluded && !this.config.selecting) {
            const tabIndex = item.button.getAttribute("tabindex");
            if (tabIndex === null) display.button.removeAttribute("tabindex");
            else display.button.setAttribute("tabindex", tabIndex);
        } else {
            display.button.setAttribute("tabindex", "-1");
        }
        return display;
    }

    decorate(id, display, active, label) {
        // preview() rebuilds the carrier's children, so re-attach the decorations.
        const preview = this.previews.get(id);
        if (!preview) return;
        if (!preview.dot) {
            preview.dot = document.createElement("span");
            preview.dot.className = "mbm-active-dot";
            preview.dot.setAttribute("aria-hidden", "true");
        }
        if (preview.dot.parentNode !== display.carrier) display.carrier.appendChild(preview.dot);
        display.carrier.setAttribute("data-mbm-active", String(active));
        if (label === null) {
            preview.label?.parentNode?.removeChild(preview.label);
            return;
        }
        if (!preview.label) {
            preview.label = document.createElement("span");
            preview.label.className = "mbm-label";
        }
        if (preview.label.textContent !== label) preview.label.textContent = label;
        if (preview.label.parentNode !== display.carrier) display.carrier.appendChild(preview.label);
    }

    placeButton(item, left, top, hidden) {
        this.own(item.carrier);
        item.carrier.setAttribute(MANAGED, "true");
        item.carrier.setAttribute(HIDDEN, String(hidden));
        item.carrier.style.setProperty("--mbm-left", `${(left - item.context.left) / item.context.scaleX}px`);
        item.carrier.style.setProperty("--mbm-top", `${(top - item.context.top) / item.context.scaleY}px`);
    }

    highlight(id, active) {
        this.highlighted = active ? id : null;
        const item = this.items.find(entry => entry.id === id);
        const carrier = this.previews.get(id)?.carrier ?? item?.carrier;
        if (!attached(carrier)) return;
        this.own(carrier);
        if (active) carrier.setAttribute("data-mbm-highlight", "true");
        else {
            carrier.removeAttribute("data-mbm-highlight");
            item?.carrier.removeAttribute("data-mbm-highlight");
        }
    }

    refresh() {
        if (this.stopped || !attached(this.anchor)) {
            this.endHover();
            return;
        }
        const previous = new Map(this.items.map(item => [item.button, item]));
        const items = [];
        const duplicates = new Map();
        const seen = new Set();
        let candidates = 0;
        const scopes = Array.from(document.querySelectorAll("[data-mbm-scope]"));
        if (scopes.length !== this.scopes.length || scopes.some((scope, i) => scope !== this.scopes[i])) {
            this.observer?.disconnect();
            for (const scope of scopes) this.observer?.observe(scope, { childList: true, subtree: true, attributes: true,
                attributeFilter: ["class", "style", "hidden", "aria-hidden", "disabled", "aria-disabled"] });
            this.scopes = scopes;
        }
        for (const scope of scopes) {
            const target = scope.getAttribute("data-mbm-scope");
            if (this.config.source === "left" && target !== "GameTopLeft") continue;
            if (this.config.source === "right" && target !== "GameTopRight") continue;
            if (scope.getAttribute("data-mbm-scope") === "GameTopLeft" && !this.config.topLeft) continue;
            const trafficLaunchers = new Set(trafficToolLaunchers(scope));
            for (const button of [...Array.from(scope.querySelectorAll("button, [role=button]")), ...trafficLaunchers]) {
                candidates++;
                const launcherRoot = trafficLaunchers.has(button) ? nearest(button, "#c2vm-tle") : null;
                if (nearest(button, "[data-mbm-scope]") !== scope || !inHookRange(button, scope) || seen.has(button) || !eligible(button, scope, launcherRoot)) continue;
                seen.add(button);
                const signature = buttonSignature(button, scope);
                const occurrence = duplicates.get(signature) || 0;
                duplicates.set(signature, occurrence + 1);
                const old = previous.get(button);
                const carrier = carrierFor(button);
                const context = positioningContext(carrier);
                items.push({ id: old ? old.id : `${signature}-${occurrence}`, button, carrier,
                    context, name: nameFor(button, this.generic, items.length), supported: !!context });
            }
        }
        // Keep missing/excluded IDs. Newly discovered buttons always append.
        const known = new Set(this.order);
        for (const item of items) if (!known.has(item.id)) {
            known.add(item.id);
            this.order.push(item.id);
        }
        const rank = new Map(this.order.map((id, index) => [id, index]));
        items.sort((a, b) => rank.get(a.id) - rank.get(b.id));
        if (!this.reordering) this.saveOrder();
        this.items = items;
        const excluded = new Set(this.config.excluded.split("|").filter(Boolean));
        const included = this.config.enabled ? items.filter(item => item.supported && !excluded.has(item.id)) : [];
        const highlighted = items.find(item => item.id === this.highlighted);
        const originals = this.config.enabled && this.config.selecting ? items.filter(item => item.supported) : included;
        const previewIds = new Set(originals.map(item => item.id));
        if (this.hover) {
            const { preview, anchors } = this.hover;
            const currentAnchors = hoverAnchors(preview.source);
            if (!this.open || this.config.selecting || preview.source.disabled ||
                !included.some(item => item.button === preview.source && this.previews.get(item.id) === preview) ||
                currentAnchors.length !== anchors.length || currentAnchors.some((anchor, i) => anchor !== anchors[i]))
                this.endHover();
        }
        // Excluded originals return to their native toolbar in both modes.
        this.restore(new Set([...included.map(item => item.carrier), ...Array.from(this.previews)
            .filter(([id]) => previewIds.has(id)).map(([, preview]) => preview.carrier)]));
        const collected = originals.map(item => this.dockButton(item, excluded.has(item.id)));
        for (const [id, preview] of this.previews) {
            if (previewIds.has(id)) continue;
            preview.carrier.parentNode?.removeChild(preview.carrier);
            this.owned.delete(preview.carrier);
            this.previews.delete(id);
        }
        this.renderedItems = collected;
        const anchor = this.anchor.getBoundingClientRect();
        const scale = Math.max(0.5, anchor.width / 40);
        const maximumSize = collected.reduce((max, item) => {
            const rect = item.carrier.getBoundingClientRect();
            return Math.max(max, rect.width, rect.height);
        }, 40 * scale);
        const cell = maximumSize + 8 * scale;
        const listView = !!this.config.listView;
        const cellWidth = listView ? cell + LIST_LABEL_WIDTH * scale : cell;
        const viewport = { width: window.innerWidth, height: window.innerHeight };
        const rows = listView ? LIST_ROWS : this.config.rows;
        const groups = parseMap(this.config.groups);
        const groupCount = this.config.selecting ? 0 : Math.max(0, this.config.groupCount | 0);
        const groupOf = item => {
            const index = Number(groups.get(item.id));
            return Number.isInteger(index) && index >= 0 && index < groupCount ? index : -1;
        };
        const members = new Map();
        for (const item of collected) {
            const index = groupOf(item);
            if (index < 0) continue;
            if (!members.has(index)) members.set(index, []);
            members.get(index).push(item);
        }
        const entries = [...Array.from(members.keys()).sort((a, b) => a - b).map(folder => ({ folder })),
            ...collected.filter(item => groupOf(item) < 0).map(item => ({ item }))];
        const layout = calculateLayout(anchor, entries.length, this.config.direction, rows, viewport, cell, cellWidth);
        this.page = Math.min(this.page, layout.pages - 1);
        const start = this.page * layout.capacity;
        const slots = new Map();
        const folders = [];
        entries.forEach((entry, index) => {
            const local = index - start;
            if (local < 0 || local >= layout.capacity) return;
            const slot = { left: layout.left + (local % layout.columns) * cellWidth,
                top: layout.top + Math.floor(local / layout.columns) * cell };
            if (entry.item) { slots.set(entry.item, slot); return; }
            const folderItems = members.get(entry.folder);
            folders.push({ index: entry.folder, count: folderItems.length,
                left: slot.left + (cell - maximumSize) / 2, top: slot.top + (cell - maximumSize) / 2, size: maximumSize,
                open: entry.folder === this.config.folder });
            if (entry.folder !== this.config.folder) return;
            const sub = calculateFolderLayout(slot, layout, folderItems.length, layout.direction, viewport, cell, cellWidth);
            folderItems.slice(0, sub.capacity).forEach((item, position) => slots.set(item, sub.at(position)));
        });
        const names = parseMap(this.config.names);
        let activeCount = 0;
        const activeIds = new Set();
        collected.forEach((item, index) => {
            const original = originals[index];
            const active = !!this.config.showActive && !excluded.has(item.id) && isActive(original.button);
            if (active) { activeCount++; activeIds.add(item.id); }
            this.decorate(item.id, item, active, listView ? names.get(item.id) || item.name : null);
        });
        for (const folder of folders)
            folder.active = members.get(folder.index).some(item => activeIds.has(item.id));
        collected.forEach((item, index) => {
            const slot = slots.get(item);
            const rect = item.carrier.getBoundingClientRect();
            const left = (slot ? slot.left : layout.left) + (cell - rect.width) / 2;
            const top = (slot ? slot.top : layout.top) + (cell - rect.height) / 2;
            const hidden = !this.open || !slot;
            if (this.hover?.preview.carrier === item.carrier &&
                (hidden || Math.abs(left - rect.left) > 0.5 || Math.abs(top - rect.top) > 0.5)) this.endHover();
            this.placeButton(item, left, top, hidden);
            const original = originals[index];
            const reordering = item.id === this.reordering;
            const excludedFromDock = excluded.has(item.id);
            item.carrier.setAttribute("data-mbm-reordering", String(reordering));
            item.carrier.setAttribute("data-mbm-excluded", String(!!this.config.selecting && excludedFromDock));
            item.carrier.setAttribute("data-mbm-hoverable", String(!hidden && !excludedFromDock && !reordering &&
                !original.button.disabled && original.button.getAttribute("aria-disabled") !== "true"));
            if (!excludedFromDock) {
                const sourceRect = original.carrier.getBoundingClientRect();
                if (original.carrier.getAttribute(HIDDEN) !== "true") {
                    const anchors = hoverAnchors(original.carrier);
                    if (anchors.some(anchor => anchor.matches?.(":hover"))) leaveAnchors(anchors);
                }
                this.placeButton(original, left + (rect.width - sourceRect.width) / 2,
                    top + (rect.height - sourceRect.height) / 2, true);
            }
        });
        if (highlighted) {
            const carrier = this.previews.get(highlighted.id)?.carrier ?? highlighted.carrier;
            this.own(carrier);
            carrier.setAttribute("data-mbm-highlight", "true");
        }
        const view = { items: items.map(({ id, name, supported }) => ({ id, name, supported, active: activeIds.has(id) })),
            excluded: this.config.excluded, count: included.length, active: activeCount, page: this.page, pages: layout.pages,
            folders: this.open ? folders : [], listView,
            detection: { scopes: scopes.length, candidates, found: items.length,
                supported: items.filter(item => item.supported).length } };
        this.appliedStyles.clear();
        for (const carrier of this.owned.keys()) this.appliedStyles.set(carrier, carrier.getAttribute("style"));
        const snapshot = JSON.stringify(view);
        if (snapshot !== this.snapshot) { this.snapshot = snapshot; this.onChange(view); }
        const diagnostics = JSON.stringify(view.detection);
        if (MBM_DEBUG_LOG && diagnostics !== this.diagnostics) {
            this.diagnostics = diagnostics;
            console.log("[ModButtonManager] Detection " + (this.config.source || "all") + " " + diagnostics);
        }
    }

    stop() {
        this.finishReorder();
        this.endHover();
        document.removeEventListener("mousemove", this.reorderMove, true);
        window.removeEventListener("blur", this.reorderBlur);
        window.removeEventListener("blur", this.hoverBlur);
        this.stopped = true;
        clearInterval(this.timer);
        cancelAnimationFrame(this.frame);
        window.removeEventListener("resize", this.request);
        for (const event of this.editEvents) document.removeEventListener(event, this.editEvent, true);
        this.observer?.disconnect();
        for (const preview of this.previews.values()) {
            preview.carrier.parentNode?.removeChild(preview.carrier);
            this.owned.delete(preview.carrier);
        }
        this.previews.clear();
        this.restore();
        this.appliedStyles.clear();
        this.pendingIncludes.clear();
        this.renderedItems = [];
        this.items = [];
        this.scopes = [];
    }
}
