import { app } from "../../scripts/app.js";

import {
    inputLinkForSlot,
    resolvedWidgetValue,
} from "./dynamic_image_inputs_core.js";

const NODE_NAME = "PonyMultiImageResize";
const OUTPUT_GRID_COLUMNS = 2;
const OUTPUT_GRID_MIN_WIDTH = 250;
const OUTPUT_GRID_COLUMN_OFFSET = 55;
const INNER_ROUTE_COLORS = [
    "#f6c85f",
    "#b58cff",
    "#ff8f70",
    "#65d6b4",
    "#f07ec8",
    "#7eb6ff",
    "#d3e56f",
];

const LABELS = {
    resize_mode: ["缩放模式", "Resize mode"],
    megapixels: ["百万像素上限", "Megapixel limit"],
    area_multiplier: [
        "其余图像面积乘数",
        "Other image area multiplier",
    ],
    color_preset: ["填充颜色", "Fill color"],
    fill_color: ["自定义RGB颜色", "Custom RGB color"],
    ratio_preset: ["比例预设", "Aspect ratio preset"],
    aspect_ratio: ["手动比例", "Manual aspect ratio"],
    manual_width: ["宽度", "Width"],
    manual_height: ["高度", "Height"],
    edge_length: ["将边缩放到", "Target edge length"],
    crop_mode: ["裁剪模式", "Fit mode"],
    resize_method: ["缩放方式", "Resize method"],
    interpolation: ["缩放插值", "Resize interpolation"],
    divisor: ["整除数", "Divisor"],
    mask_1: ["图1遮罩", "Image 1 mask"],
};

const CONTROLLER_OUTPUT_LABELS = [
    ["图1", "Image 1"],
    ["图2", "Image 2"],
    ["图3", "Image 3"],
    ["图4", "Image 4"],
    ["图5", "Image 5"],
    ["图6", "Image 6"],
    ["图7", "Image 7"],
    ["图8", "Image 8"],
    ["图1遮罩", "Image 1 mask"],
    ["图像包", "Image bundle"],
    ["图1拓展遮罩", "Image 1 padding mask"],
    ["图1宽度", "Image 1 width"],
    ["图1高度", "Image 1 height"],
    ["执行报告", "Report"],
    ["多图预览", "Combined preview"],
];

const RESIZE_WIDGET_NAMES = [
    "resize_mode",
    "megapixels",
    "area_multiplier",
    "color_preset",
    "fill_color",
    "ratio_preset",
    "aspect_ratio",
    "manual_width",
    "manual_height",
    "edge_length",
    "crop_mode",
    "resize_method",
    "interpolation",
    "divisor",
];

const COMBO_WIDGET_NAMES = new Set([
    "resize_mode",
    "color_preset",
    "ratio_preset",
    "crop_mode",
    "resize_method",
    "interpolation",
]);

const widgetStates = new WeakMap();
const comboLabelStates = new WeakMap();
const hookedWidgets = new WeakSet();
const initializeTimers = new WeakMap();
const visibilitySignatures = new WeakMap();
const minimumSizeApplied = new WeakSet();
const outputLayoutInProgress = new WeakSet();
const configuredInputLinks = new WeakMap();
let bootstrapStarted = false;

function findWidget(node, name) {
    return node.widgets?.find(widget => widget.name === name);
}

function valueOf(node, name) {
    return String(resolvedWidgetValue(node, name) ?? "");
}


function rememberConfiguredInputLinks(node, info) {
    if (!Array.isArray(info?.inputs)) {
        return;
    }
    const links = new Map();
    for (const input of info.inputs) {
        if (
            input?.name
            && input.link !== undefined
            && input.link !== null
        ) {
            links.set(input.name, input.link);
        }
    }
    if (links.size) {
        configuredInputLinks.set(node, links);
    } else {
        configuredInputLinks.delete(node);
    }
}


function restoreConfiguredInputLinks(node) {
    const links = configuredInputLinks.get(node);
    if (!links?.size || !node?.graph) {
        return;
    }

    const assignments = [];
    for (const [slot, input] of node.inputs.entries()) {
        const linkId = links.get(input?.name);
        if (linkId === undefined) {
            continue;
        }
        const link = (
            node.graph.links?.get?.(linkId)
            ?? node.graph._links?.get?.(linkId)
            ?? node.graph.getLink?.(linkId)
            ?? findGraphLink(node.graph, linkId)
        );
        if (!link) {
            continue;
        }
        assignments.push({
            slot,
            input,
            linkId,
            link,
        });
    }

    const reconnect = (
        typeof node.disconnectInput === "function"
        && typeof node.graph.getNodeById === "function"
    );
    let changed = false;
    if (reconnect) {
        for (const assignment of assignments) {
            const currentSlot = node.inputs.findIndex((candidate, index) => {
                const candidateLink = inputLinkForSlot(node, index);
                return (
                    candidateLink?.id !== undefined
                    && String(candidateLink.id)
                    === String(assignment.linkId)
                );
            });
            if (currentSlot !== assignment.slot) {
                changed = true;
                break;
            }
        }
    }
    if (changed) {
        node.graph.beforeChange?.();
    }
    for (const {
        slot,
        input,
        linkId,
        link,
    } of assignments) {
        const currentSlot = node.inputs.findIndex((candidate, index) => {
            const candidateLink = inputLinkForSlot(node, index);
            return (
                candidateLink?.id !== undefined
                && String(candidateLink.id) === String(linkId)
            );
        });
        if (currentSlot === slot) {
            continue;
        }

        if (reconnect) {
            const origin = node.graph.getNodeById(link.origin_id);
            if (typeof origin?.connect !== "function") {
                continue;
            }
            if (currentSlot >= 0) {
                node.disconnectInput(currentSlot);
            }
            if (inputLinkForSlot(node, slot)) {
                node.disconnectInput(slot);
            }
            const connected = origin.connect(
                Number(link.origin_slot) || 0,
                node,
                slot,
            );
            if (connected && link.color) {
                connected.color = link.color;
            }
            changed = true;
            continue;
        }

        for (const other of node.inputs) {
            if (
                other !== input
                && String(other?.link) === String(linkId)
            ) {
                other.link = null;
            }
        }
        input.link = linkId;
        link.target_id = node.id;
        link.target_slot = slot;
    }
    if (changed) {
        node._setConcreteSlots?.();
        node.graph.afterChange?.();
        node.graph.setDirtyCanvas?.(true, true);
    }
}


function normalizeInputOrder(node) {
    if (!node || !Array.isArray(node.inputs) || !node.inputs.length) {
        return;
    }

    const images = node.inputs
        .map((input, index) => {
            const match = /^image_(\d+)$/.exec(String(input?.name ?? ""));
            return {
                input,
                index,
                number: match ? Number(match[1]) : Number.NaN,
            };
        })
        .filter(entry => Number.isInteger(entry.number))
        .sort((left, right) => left.number - right.number);
    if (!images.length) {
        return;
    }

    const imageInputs = new Set(images.map(entry => entry.input));
    const mask = node.inputs.find(input => input?.name === "mask_1");
    const ordered = [
        ...images.map(entry => entry.input),
        ...(mask ? [mask] : []),
        ...node.inputs.filter(
            input => !imageInputs.has(input) && input !== mask
        ),
    ];
    let changed = false;
    if (!ordered.every((input, index) => input === node.inputs[index])) {
        changed = true;
        const capturedLinks = new Map(
            node.inputs.map((input, slot) => [
                input,
                inputLinkForSlot(node, slot),
            ])
        );
        node.graph?.beforeChange?.();
        node.inputs.splice(0, node.inputs.length, ...ordered);

        for (const [slot, input] of node.inputs.entries()) {
            const link = capturedLinks.get(input);
            if (link && Number(link.target_slot) !== slot) {
                link.target_slot = slot;
            }
        }
    }

    restoreConfiguredInputLinks(node);
    node._setConcreteSlots?.();
    if (changed) {
        node.graph?.afterChange?.();
    }
}


function outputGridRows(node) {
    return Math.ceil(
        (node?.outputs?.length || 0) / OUTPUT_GRID_COLUMNS
    );
}


function applyOutputGrid(node, arrange = true) {
    if (
        !node
        || !Array.isArray(node.outputs)
        || !node.outputs.length
        || outputLayoutInProgress.has(node)
    ) {
        return;
    }

    outputLayoutInProgress.add(node);
    try {
        const slotHeight = Number(
            globalThis.LiteGraph?.NODE_SLOT_HEIGHT
        ) || 20;
        const slotOffset = slotHeight * 0.5;
        const startY = (
            Number(node.constructor?.slot_start_y) || 0
        ) + slotHeight * 0.7;
        const width = Number(node.size?.[0]) || OUTPUT_GRID_MIN_WIDTH;
        const rows = outputGridRows(node);
        const outerX = width - slotOffset;
        const innerX = width - OUTPUT_GRID_COLUMN_OFFSET - slotOffset;

        for (const [index, output] of node.outputs.entries()) {
            const column = index < rows ? 0 : 1;
            const row = index < rows ? index : index - rows;
            output.pos = [
                column === 0 ? outerX : innerX,
                startY + row * slotHeight,
            ];
            if (column === 1) {
                const color = INNER_ROUTE_COLORS[
                    row % INNER_ROUTE_COLORS.length
                ];
                output.routeColor = color;
                for (const linkId of output.links || []) {
                    const link = (
                        node.graph?.links?.get?.(linkId)
                        ?? node.graph?._links?.get?.(linkId)
                        ?? node.graph?.getLink?.(linkId)
                        ?? findGraphLink(node.graph, linkId)
                    );
                    if (link) {
                        link.color = color;
                    }
                }
            }
        }

        node._setConcreteSlots?.();
        // Older frontends can invoke onResize while the node is still being
        // constructed. arrange() needs an attached graph and throws otherwise.
        if (arrange && node.graph) {
            node.arrange?.();
        }
    } finally {
        outputLayoutInProgress.delete(node);
    }
}


function drawInnerOutputRoutes(node, ctx, canvas) {
    if (!node?.graph || node.flags?.collapsed) {
        return;
    }

    const rows = outputGridRows(node);
    const selected = (
        node.is_selected
        || canvas?.selectedItems?.has?.(node)
    );

    ctx.save();
    for (let index = rows; index < node.outputs.length; index += 1) {
        const output = node.outputs[index];
        for (const linkId of output?.links || []) {
            const link = (
                node.graph?.links?.get?.(linkId)
                ?? node.graph?._links?.get?.(linkId)
                ?? node.graph?.getLink?.(linkId)
                ?? findGraphLink(node.graph, linkId)
            );
            if (!link) continue;

            const target = node.graph.getNodeById?.(
                link.target_id
            );
            if (!target) continue;

            let targetPos;
            if (typeof target.getInputPos === "function") {
                targetPos = target.getInputPos(link.target_slot);
            } else {
                targetPos = target.getConnectionPos?.(
                    true,
                    link.target_slot,
                    [0, 0],
                );
            }
            if (!targetPos) continue;

            const localStart = output.pos || [
                node.size[0] - 10,
                20 + (index - rows) * 20,
            ];
            const start = [
                node.pos[0] + localStart[0],
                node.pos[1] + localStart[1],
            ];
            const endX = targetPos[0];
            const endY = targetPos[1];
            const bend = Math.max(35, Math.abs(endX - start[0]) * 0.45);
            const color = INNER_ROUTE_COLORS[
                (index - rows) % INNER_ROUTE_COLORS.length
            ];
            link.color = color;

            ctx.globalAlpha = selected ? 0.95 : 0.62;
            ctx.strokeStyle = color;
            ctx.lineWidth = selected ? 2.5 : 2;
            ctx.beginPath();
            ctx.moveTo(start[0], start[1]);
            ctx.bezierCurveTo(
                start[0] + bend,
                start[1],
                endX - bend,
                endY,
                endX,
                endY,
            );
            ctx.stroke();
        }
    }
    ctx.restore();
}


function findGraphLink(graph, linkId) {
    const links = graph?.links ?? graph?._links;
    if (!links) return null;
    if (typeof links.get === "function") {
        return (
            links.get(linkId)
            ?? links.get(String(linkId))
            ?? links.get(Number(linkId))
            ?? null
        );
    }
    return links[linkId] ?? links[String(linkId)] ?? null;
}


function installOutputGrid(nodeType) {
    const prototype = nodeType?.prototype;
    if (!prototype || prototype.__ponyOutputGridInstalled) {
        return;
    }
    prototype.__ponyOutputGridInstalled = true;

    const originalComputeSize = prototype.computeSize;
    prototype.computeSize = function (out) {
        const size = originalComputeSize?.call(this, out) || [320, 200];
        const outputCount = this.outputs?.length || 0;
        if (outputCount > 1) {
            const inputRows = (this.inputs || []).filter(
                input => !input?.widget
            ).length;
            const slotHeight = Number(
                globalThis.LiteGraph?.NODE_SLOT_HEIGHT
            ) || 20;
            const previousRows = Math.max(inputRows, outputCount);
            const compactRows = Math.max(
                inputRows,
                outputGridRows(this),
            );
            size[0] = Math.max(size[0], OUTPUT_GRID_MIN_WIDTH);
            size[1] -= Math.max(
                0,
                previousRows - compactRows,
            ) * slotHeight;
        }
        return size;
    };
}


function visibilitySignature(node) {
    return JSON.stringify([
        node?.widgets?.length || 0,
        (node?.widgets || []).map(widget => widget?.name),
        valueOf(node, "resize_mode"),
        valueOf(node, "resize_method"),
        valueOf(node, "crop_mode"),
        valueOf(node, "color_preset"),
        valueOf(node, "ratio_preset"),
    ]);
}


function eachGraphNode(visitor) {
    const seen = new Set();

    function visit(graph) {
        if (!graph || seen.has(graph)) {
            return;
        }
        seen.add(graph);
        for (const node of graph?._nodes || graph?.nodes || []) {
            visitor(node);
            if (node?.subgraph) {
                visit(node.subgraph);
            }
        }
    }

    visit(app?.graph);
    if (app?.rootGraph !== app?.graph) {
        visit(app?.rootGraph);
    }
}


export function localizedOptionLabel(value, english) {
    const text = String(value ?? "");
    const parts = text.split(/\s+\/\s+/);
    if (parts.length > 1) {
        return (
            english
                ? parts.slice(1).join(" / ")
                : parts[0]
        ).trim();
    }

    const translated = {
        "手动": ["手动", "Manual"],
        "原图": ["原图", "Original"],
    }[text];
    return translated
        ? translated[english ? 1 : 0]
        : text;
}


function applyComboLocalization(widget, english) {
    if (!widget || !COMBO_WIDGET_NAMES.has(widget.name)) {
        return;
    }
    widget.options ||= {};
    if (!comboLabelStates.has(widget)) {
        comboLabelStates.set(widget, {
            getOptionLabel: widget.options.getOptionLabel,
        });
    }
    const state = comboLabelStates.get(widget);
    widget.options.getOptionLabel = value => {
        const localized = localizedOptionLabel(value, english);
        if (localized !== String(value ?? "")) {
            return localized;
        }
        return state.getOptionLabel
            ? state.getOptionLabel.call(widget.options, value)
            : localized;
    };
}


function setVisible(widget, visible) {
    if (!widget) return;

    // 不干预已经转换为输入端口的控件。
    if (String(widget.type).startsWith("converted-widget")) return;

    if (!widgetStates.has(widget)) {
        widgetStates.set(widget, {
            type: widget.type,
            computeSize: widget.computeSize,
        });
    }

    const original = widgetStates.get(widget);

    if (visible) {
        widget.type = original.type;
        if (original.computeSize === undefined) {
            delete widget.computeSize;
        } else {
            widget.computeSize = original.computeSize;
        }
    } else {
        widget.type = "hidden";
        widget.computeSize = () => [0, -4];
    }
}

function updateNode(node) {
    normalizeInputOrder(node);
    const english = !String(
        app?.ui?.settings?.getSettingValue?.("Comfy.Locale")
        || "en"
    ).toLowerCase().startsWith("zh");
    const languageColumn = english ? 1 : 0;

    for (const widget of node.widgets ?? []) {
        if (LABELS[widget.name]) {
            widget.label = LABELS[widget.name][languageColumn];
        }
        applyComboLocalization(widget, english);
    }

    for (const input of node.inputs ?? []) {
        const match = /^image_(\d+)$/.exec(input.name);

        if (match) {
            input.label = english
                ? `Image ${match[1]}`
                : `图${match[1]}`;
        } else if (LABELS[input.name]) {
            input.label = LABELS[input.name][languageColumn];
        }
    }

    const outputLabels = CONTROLLER_OUTPUT_LABELS;
    for (let index = 0; index < (node.outputs?.length ?? 0); index++) {
        const label = outputLabels[index]?.[languageColumn];
        if (label) {
            node.outputs[index].label = label;
        }
    }

    const mode = valueOf(node, "resize_mode");
    const limit = mode.startsWith("统一百万像素限制");
    const force = mode.startsWith("所有图像强制缩放");
    const manual = mode.startsWith("图1手动尺寸/边模式");
    const padding = mode.startsWith("统一比例填充");

    const resizeMethod = valueOf(node, "resize_method");
    const customSize = resizeMethod.startsWith("自定义宽高");
    const cropMode = valueOf(node, "crop_mode");
    const fitPadding = cropMode.startsWith("填充");

    const needsFillColor = padding || (manual && customSize && fitPadding);
    const isCustomColor = valueOf(node, "color_preset").startsWith("自定义");
    const manualRatio = valueOf(node, "ratio_preset") === "手动";

    const visibility = {
        megapixels: limit || force,
        area_multiplier: limit || force,
        color_preset: needsFillColor,
        fill_color: needsFillColor && isCustomColor,
        ratio_preset: padding,
        aspect_ratio: padding && manualRatio,
        manual_width: manual && customSize,
        manual_height: manual && customSize,
        edge_length: manual && !customSize,
        crop_mode: manual && customSize,
        resize_method: manual,
        interpolation: true,
        divisor: true,
    };

    // 处理 unused 变量，同时保留模式判定易读性。
    void force;

    for (const [name, visible] of Object.entries(visibility)) {
        setVisible(findWidget(node, name), visible);
    }

    if (
        !minimumSizeApplied.has(node)
        && typeof node.computeSize === "function"
    ) {
        const computed = node.computeSize();
        const width = node.outputs.length > 1
            ? OUTPUT_GRID_MIN_WIDTH
            : computed[0];
        node.setSize([width, computed[1]]);
        minimumSizeApplied.add(node);
    }
    applyOutputGrid(node);

    node.setDirtyCanvas(true, true);
    visibilitySignatures.set(node, visibilitySignature(node));
}

function hookWidget(node, name) {
    const widget = findWidget(node, name);
    if (!widget || hookedWidgets.has(widget)) return;

    hookedWidgets.add(widget);
    const previous = widget.callback;

    widget.callback = function (...args) {
        try {
            return previous?.apply(this, args);
        } finally {
            visibilitySignatures.delete(node);
            updateNode(node);
        }
    };
}

function initialize(node) {
    // Older frontends expose app.canvas only after extension setup() has run.
    // Retry installation here once a resize node is actually initialized.
    installVisibilitySweep(node.graph);
    const nodeType = node.comfyClass || node.type;
    if (nodeType !== NODE_NAME) {
        updateNode(node);
        return;
    }
    for (const name of RESIZE_WIDGET_NAMES) {
        hookWidget(node, name);
    }

    updateNode(node);
}


function scheduleInitialize(node) {
    visibilitySignatures.delete(node);
    minimumSizeApplied.delete(node);
    clearTimeout(initializeTimers.get(node));
    const timer = setTimeout(() => {
        if (app.configuringGraph) {
            scheduleInitialize(node);
            return;
        }
        initializeTimers.delete(node);
        initialize(node);
        if (typeof requestAnimationFrame === "function") {
            requestAnimationFrame(() => {
                if (!app.configuringGraph) {
                    initialize(node);
                }
            });
        }
    }, 0);
    initializeTimers.set(node, timer);
}


function installCanvasForeground(canvas) {
    if (!canvas || canvas.__ponyResizeVisibilitySweep) {
        return;
    }
    canvas.__ponyResizeVisibilitySweep = true;
    const previous = canvas.onDrawForeground;
    canvas.onDrawForeground = function (...args) {
        const result = previous?.apply(this, args);
        eachGraphNode(node => {
            if ((node?.comfyClass || node?.type) !== NODE_NAME) {
                return;
            }
            const signature = visibilitySignature(node);
            if (visibilitySignatures.get(node) !== signature) {
                updateNode(node);
            }
            drawInnerOutputRoutes(node, args[0], this);
        });
        return result;
    };
}


function installVisibilitySweep(graph) {
    const canvases = new Set();
    const appCanvas = app?.canvas;
    if (appCanvas) {
        canvases.add(appCanvas);
    }
    for (const canvas of graph?.list_of_graphcanvas || []) {
        canvases.add(canvas);
    }
    for (const canvas of canvases) {
        installCanvasForeground(canvas);
    }
}


function bootstrapResizeGraph(attempt = 0) {
    if (typeof document === "undefined") {
        return;
    }
    if (attempt === 0) {
        if (bootstrapStarted) {
            return;
        }
        bootstrapStarted = true;
    }
    let graph = null;
    try {
        graph = app?.rootGraph || app?.graph;
    } catch {
        // The old frontend throws while the root graph is still initializing.
    }

    if (graph) {
        installVisibilitySweep(graph);
        for (const node of graph?._nodes || graph?.nodes || []) {
            if ((node?.comfyClass || node?.type) === NODE_NAME) {
                initialize(node);
            }
        }
    }

    // Frontend 1.48 restores the graph after extension setup and does not
    // consistently invoke loadedGraphNode for restored workflow tabs.
    if (attempt < 200) {
        setTimeout(() => bootstrapResizeGraph(attempt + 1), 50);
    }
}


app.registerExtension({
    name: "PonyToolbox.MultiImageResize.UI",

    setup() {
        installVisibilitySweep();
        bootstrapResizeGraph();
    },

    async beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== NODE_NAME) return;

        bootstrapResizeGraph();
        installOutputGrid(nodeType);

        const previousCreated = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function (...args) {
            const result = previousCreated?.apply(this, args);
            scheduleInitialize(this);
            return result;
        };

        const previousConfigure = nodeType.prototype.onConfigure;
        nodeType.prototype.onConfigure = function (...args) {
            rememberConfiguredInputLinks(this, args[0]);
            const result = previousConfigure?.apply(this, args);
            scheduleInitialize(this);
            return result;
        };

        const previousAdded = nodeType.prototype.onAdded;
        nodeType.prototype.onAdded = function (...args) {
            const result = previousAdded?.apply(this, args);
            scheduleInitialize(this);
            return result;
        };

        const previousResize = nodeType.prototype.onResize;
        nodeType.prototype.onResize = function (...args) {
            const result = previousResize?.apply(this, args);
            applyOutputGrid(this, false);
            this.setDirtyCanvas?.(true, true);
            return result;
        };

    },

    loadedGraphNode(node) {
        if (node?.comfyClass === NODE_NAME) {
            scheduleInitialize(node);
        }
    },
});
