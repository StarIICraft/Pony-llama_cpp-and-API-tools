const DEFAULT_VISIBLE_IMAGE_INPUTS = 1;

function isChineseLocale() {
    const locale = String(
        globalThis?.app?.ui?.settings?.getSettingValue?.("Comfy.Locale")
        || "en"
    ).toLowerCase();
    return locale.startsWith("zh");
}

function localized(value) {
    if (
        value
        && typeof value === "object"
        && !Array.isArray(value)
    ) {
        return isChineseLocale() ? value.zh : value.en;
    }
    return value;
}


export const NODE_CONFIGS = {
    PonyImageInputBundle: {
        pattern: /^image_(\d+)$/,
        format(index) {
            return `image_${index}`;
        },
        label(index) {
            return isChineseLocale()
                ? `图像输入 ${index}`
                : `Image input ${index}`;
        },
        maxInputs: 10,
        type: "IMAGE",
        fixedTailInputs: [],
    },
};


export function applyWidgetLabels(node, config) {
    for (const widget of node?.widgets || []) {
        const label = config?.widgetLabels?.[widget?.name];

        if (label) {
            widget.label = localized(label);
        }
    }
}


export function imageInputNumber(name, config) {
    const match = config?.pattern?.exec?.(String(name ?? ""));

    if (!match) {
        return null;
    }

    return Number(match[1] ?? 1);
}


const FIXED_OUTPUT_LABELS = [
    ["输出图像列表", "输出图像列表", "Output image list"],
    ["图1遮罩", "图1遮罩", "Image 1 mask"],
    ["图1拓展遮罩", "图1拓展遮罩", "Image 1 padding mask"],
    ["图1宽度", "图1宽度", "Image 1 width"],
    ["图1高度", "图1高度", "Image 1 height"],
    ["执行报告", "执行报告", "Report"],
    ["多图预览", "多图预览", "Combined preview"],
];


export function outputLabelForName(name, english = false) {
    const text = String(name ?? "");
    const imageMatch = text.match(/^输出图像(\d+)/);

    if (imageMatch) {
        const index = imageMatch[1];
        return english
            ? `Output image ${index}`
            : `输出图像${index}`;
    }

    const fixed = FIXED_OUTPUT_LABELS.find(([prefix]) =>
        text.startsWith(prefix)
    );
    return fixed ? fixed[english ? 2 : 1] : null;
}


function imageEntries(node, config) {
    return (node?.inputs || [])
        .map((input, index) => ({
            input,
            index,
            number: imageInputNumber(input?.name, config),
        }))
        .filter(entry => Number.isInteger(entry.number));
}


function graphLinkById(node, linkId) {
    if (linkId === undefined || linkId === null) {
        return null;
    }

    const links = node?.graph?.links;

    if (!links) {
        return null;
    }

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


export function inputLinkForSlot(node, slot) {
    if (
        !node?.graph
        || !Number.isInteger(slot)
        || slot < 0
    ) {
        return null;
    }

    let link = null;

    if (typeof node.getInputLink === "function") {
        try {
            link = node.getInputLink(slot);
        } catch {
            link = null;
        }
    }

    return link ?? graphLinkById(
        node,
        node.inputs?.[slot]?.link,
    );
}


function graphNodeById(graph, id) {
    if (id === undefined || id === null) {
        return null;
    }
    return (
        graph?.getNodeById?.(id)
        ?? graph?.getNodeById?.(String(id))
        ?? graph?.getNodeById?.(Number(id))
        ?? (graph?._nodes || graph?.nodes || []).find(
            entry => String(entry?.id) === String(id)
        )
        ?? null
    );
}


function editableSourceWidget(node, preferredName) {
    const widgets = (node?.widgets || []).filter(
        widget => (
            widget
            && widget.name
            && widget.options?.serialize !== false
        )
    );
    const preferred = widgets.find(
        widget => widget.name === preferredName
    );
    if (preferred) {
        return preferred;
    }
    for (const name of [
        "value",
        "数值",
        "text",
        "text_0",
        "string",
        "Constant",
    ]) {
        const widget = widgets.find(entry => entry.name === name);
        if (widget) {
            return widget;
        }
    }
    return widgets.length === 1 ? widgets[0] : null;
}


function resolveSourceWidgetValue(
    source,
    preferredName,
    visited,
) {
    if (!source) {
        return undefined;
    }
    const key = String(source.id);
    if (visited.has(key)) {
        return undefined;
    }
    visited.add(key);

    if (source.type === "Reroute" || source.type === "SetNode") {
        const next = resolveSourceWidgetValue(
            graphNodeById(
                source.graph,
                inputLinkForSlot(source, 0)?.origin_id,
            ),
            source.inputs?.[0]?.name || preferredName,
            visited,
        );
        if (next !== undefined) {
            return next;
        }
    }

    if (
        source.type === "GetNode"
        && typeof source.getSourceNode === "function"
    ) {
        const next = resolveSourceWidgetValue(
            source.getSourceNode()?.node,
            preferredName,
            visited,
        );
        if (next !== undefined) {
            return next;
        }
    }

    return editableSourceWidget(source, preferredName)?.value;
}


export function resolvedWidgetValue(node, name) {
    const localWidget = (node?.widgets || []).find(
        widget => widget?.name === name
    );
    const inputIndex = (node?.inputs || []).findIndex(
        input => (
            input?.name === name
            || input?.widget?.name === name
        )
    );
    const link = inputLinkForSlot(node, inputIndex);
    if (!link) {
        return localWidget?.value;
    }

    const origin = graphNodeById(
        node.graph,
        link.origin_id ?? link.originId,
    );
    const resolved = resolveSourceWidgetValue(
        origin,
        name,
        new Set(),
    );
    return resolved === undefined
        ? localWidget?.value
        : resolved;
}


export function synchronizedNodeWidth(owner, companion) {
    const ownerWidth = Number(owner?.size?.[0]);
    const targetWidth = (
        Number.isFinite(ownerWidth) && ownerWidth > 0
            ? ownerWidth
            : 1
    );
    let minimumWidth = 1;

    if (typeof companion?.computeSize === "function") {
        const computedWidth = Number(companion.computeSize()?.[0]);
        if (
            Number.isFinite(computedWidth)
            && computedWidth > 0
        ) {
            minimumWidth = computedWidth;
        }
    }

    return Math.max(targetWidth, minimumWidth);
}


function inputLinkForEntry(node, entry) {
    return inputLinkForSlot(node, entry.index);
}


function inputIsLinked(node, entry) {
    return Boolean(inputLinkForEntry(node, entry));
}


function captureInputLinks(node) {
    const links = new Map();

    for (const [slot, input] of (node?.inputs || []).entries()) {
        let link = null;

        if (typeof node.getInputLink === "function") {
            link = node.getInputLink(slot);
        }

        if (!link) {
            link = graphLinkById(node, input?.link);
        }

        if (link) {
            links.set(input, link);
        }
    }

    return links;
}


function graphLinkValues(graph) {
    const links = graph?.links;

    if (!links) {
        return [];
    }

    if (typeof links.values === "function") {
        return [...links.values()];
    }

    return Object.values(links);
}


function beginGraphMutation(graph) {
    graph?.beforeChange?.();
    graph?.canvasAction?.((canvas) => {
        canvas?.emitBeforeChange?.();
    });
}


function endGraphMutation(graph) {
    graph?.canvasAction?.((canvas) => {
        canvas?.emitAfterChange?.();
    });
    graph?.afterChange?.();
}


export function repairInputTargetSlots(node) {
    if (typeof node?.getInputLink === "function") {
        for (
            let slot = 0;
            slot < (node.inputs || []).length;
            slot += 1
        ) {
            const link = node.getInputLink(slot);
            if (
                link
                && Number(link.target_slot) !== slot
            ) {
                link.target_slot = slot;
            }
        }
        return;
    }

    for (const link of graphLinkValues(node?.graph)) {
        if (String(link?.target_id) !== String(node?.id)) {
            continue;
        }

        const index = (node.inputs || []).findIndex(
            input => (
                input?.link !== undefined
                && input.link !== null
                && String(input.link) === String(link.id)
            )
        );

        if (index >= 0) {
            link.target_slot = index;
        }
    }
}


export function repairOutputOriginSlots(node) {
    for (const link of graphLinkValues(node?.graph)) {
        if (String(link?.origin_id) !== String(node?.id)) {
            continue;
        }

        const index = (node.outputs || []).findIndex(
            output => (
                Array.isArray(output?.links)
                && output.links.some(
                    linkedId => String(linkedId) === String(link.id)
                )
            )
        );

        if (index >= 0) {
            link.origin_slot = index;
        }
    }
}


function replaceImageInputLayout(node, config) {
    const capturedLinks = captureInputLinks(node);
    const originalInputs = [...node.inputs];
    let entries = imageEntries(node, config)
        .sort((left, right) => left.number - right.number);
    const connectedLinks = entries.flatMap(entry => {
        const link = capturedLinks.get(entry.input);
        return link ? [link] : [];
    });
    const visibleCount = Math.min(
        config.maxInputs,
        Math.max(
            DEFAULT_VISIBLE_IMAGE_INPUTS,
            connectedLinks.length + 1,
        ),
    );
    const usedNumbers = new Set(
        entries.map(entry => entry.number)
    );

    for (let number = 1; number <= visibleCount; number += 1) {
        if (usedNumbers.has(number)) {
            continue;
        }
        const added = node.addInput(
            config.format(number),
            config.type,
        );
        if (added) {
            added.label = config.label(number);
            added.localized_name = config.label(number);
        }
    }

    entries = imageEntries(node, config)
        .sort((left, right) => left.number - right.number);
    const allImageInputs = new Set(
        entries.map(entry => entry.input)
    );
    const visibleEntries = entries.slice(0, visibleCount);
    const visibleImageInputs = visibleEntries.map(
        entry => entry.input
    );
    const fixedInputs = node.inputs.filter(
        input => !allImageInputs.has(input)
    );
    const firstImageIndex = originalInputs.findIndex(
        input => imageInputNumber(input?.name, config) !== null
    );
    const fixedBeforeCount = (
        firstImageIndex >= 0
            ? originalInputs
                .slice(0, firstImageIndex)
                .filter(input => !allImageInputs.has(input))
                .length
            : Math.max(0, fixedInputs.length - 1)
    );
    const finalInputs = [
        ...fixedInputs.slice(0, fixedBeforeCount),
        ...visibleImageInputs,
        ...fixedInputs.slice(fixedBeforeCount),
    ];
    const finalSlots = new Map(
        finalInputs.map((input, slot) => [input, slot])
    );
    const assignments = new Map(capturedLinks);

    for (const input of allImageInputs) {
        assignments.delete(input);
    }

    connectedLinks.forEach((link, index) => {
        const input = visibleImageInputs[index];
        if (input) {
            assignments.set(input, link);
        }
    });

    for (const [input, link] of assignments) {
        const slot = finalSlots.get(input);
        if (
            Number.isInteger(slot)
            && Number(link.target_slot) !== slot
        ) {
            link.target_slot = slot;
        }
    }

    node.inputs.splice(0, node.inputs.length, ...finalInputs);
    for (const entry of imageEntries(node, config)) {
        const label = config.label(entry.number);
        entry.input.label = label;
        entry.input.localized_name = label;
    }
    node._setConcreteSlots?.();
}


export function compactImageInputs(node, config) {
    if (!node || !Array.isArray(node.inputs) || !config) {
        return;
    }

    const graph = node.graph;
    beginGraphMutation(graph);
    try {
        replaceImageInputLayout(node, config);

        const width = node.size?.[0] || 210;
        const height = node.computeSize?.()[1];

        if (height) {
            node.setSize?.([width, height]);
        }

        node._setConcreteSlots?.();
        repairInputTargetSlots(node);
        repairOutputOriginSlots(node);
        node.arrange?.();
    } finally {
        endGraphMutation(graph);
    }

    node.setDirtyCanvas?.(true, true);
    graph?.setDirtyCanvas?.(true, true);
}


export function normalizeImageInputOrder(node, config) {
    if (
        !node
        || !Array.isArray(node.inputs)
        || !config
    ) {
        return;
    }

    const entries = imageEntries(node, config)
        .sort((left, right) => left.number - right.number);
    const imageInputs = new Set(
        entries.map(entry => entry.input)
    );
    const fixedInputs = node.inputs.filter(
        input => !imageInputs.has(input)
    );
    const firstImageIndex = node.inputs.findIndex(
        input => imageInputs.has(input)
    );
    let insertIndex;

    if (firstImageIndex >= 0) {
        insertIndex = node.inputs
            .slice(0, firstImageIndex)
            .filter(input => !imageInputs.has(input))
            .length;
    } else {
        const tailNames = new Set(config.fixedTailInputs || []);
        insertIndex = fixedInputs.findIndex(
            input => tailNames.has(input?.name)
        );
        if (insertIndex < 0) {
            insertIndex = fixedInputs.length;
        }
    }

    const normalized = [
        ...fixedInputs.slice(0, insertIndex),
        ...entries.map(entry => entry.input),
        ...fixedInputs.slice(insertIndex),
    ];
    const changed = (
        normalized.length !== node.inputs.length
        || normalized.some((input, index) => input !== node.inputs[index])
    );

    if (!changed) {
        return;
    }

    const capturedLinks = captureInputLinks(node);
    const finalSlots = new Map(
        normalized.map((input, slot) => [input, slot])
    );

    for (const [input, link] of capturedLinks) {
        const slot = finalSlots.get(input);
        if (
            Number.isInteger(slot)
            && Number(link.target_slot) !== slot
        ) {
            link.target_slot = slot;
        }
    }

    node.inputs = normalized;
    node._setConcreteSlots?.();
    repairOutputOriginSlots(node);
}
