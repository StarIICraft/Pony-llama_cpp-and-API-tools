import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";


const TEST_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_DIRECTORY = path.resolve(TEST_DIRECTORY, "..");
const WEB_DIRECTORY = path.join(PLUGIN_DIRECTORY, "web");
let moduleCounter = 0;


function dataModule(source, suffix) {
    return `data:text/javascript;base64,${
        Buffer.from(source).toString("base64")
    }#${suffix}`;
}


async function loadLocalization() {
    let locale = "zh";
    let extension = null;
    const app = {
        canvas: {},
        graph: { _nodes: [] },
        ui: {
            settings: {
                getSettingValue() {
                    return locale;
                },
            },
        },
        registerExtension(value) {
            extension = value;
        },
    };
    globalThis.app = app;
    const coreSource = await readFile(
        path.join(WEB_DIRECTORY, "dynamic_image_inputs_core.js"),
        "utf8",
    );
    const coreUrl = dataModule(coreSource, "core");
    let source = await readFile(
        path.join(WEB_DIRECTORY, "multi_image_resize.js"),
        "utf8",
    );
    source = source
        .replace(
            /import \{ app \} from "\.\.\/\.\.\/scripts\/app\.js";\r?\n\r?\n/,
            "const app = globalThis.app;\n\n",
        )
        .replace(
            'from "./dynamic_image_inputs_core.js";',
            `from ${JSON.stringify(coreUrl)};`,
        );
    moduleCounter += 1;
    const module = await import(
        dataModule(source, `localization-${moduleCounter}`)
    );
    return {
        localizedOptionLabel: module.localizedOptionLabel,
        extension,
        app,
        setLocale(value) {
            locale = value;
        },
    };
}


test("localizes resize combo option labels without changing values", async () => {
    const { localizedOptionLabel } = await loadLocalization();

    assert.equal(
        localizedOptionLabel(
            "统一百万像素限制 / Megapixel limit",
            false,
        ),
        "统一百万像素限制",
    );
    assert.equal(
        localizedOptionLabel(
            "统一百万像素限制 / Megapixel limit",
            true,
        ),
        "Megapixel limit",
    );
    assert.equal(
        localizedOptionLabel(
            "图1手动尺寸/边模式 / Image 1 manual size or edge",
            true,
        ),
        "Image 1 manual size or edge",
    );
    assert.equal(
        localizedOptionLabel("手动", false),
        "手动",
    );
    assert.equal(
        localizedOptionLabel("手动", true),
        "Manual",
    );
    assert.equal(localizedOptionLabel("原图", true), "Original");
    assert.equal(localizedOptionLabel("Lanczos", false), "Lanczos");
});


test("applies localized labels to the combo widget menu", async () => {
    const {
        extension,
        setLocale,
    } = await loadLocalization();
    const mode = "统一百万像素限制 / Megapixel limit";
    const callback = () => {};

    class ResizeNode {
        constructor() {
            this.comfyClass = "PonyMultiImageResize";
            this.type = "PonyMultiImageResize";
            this.properties = {};
            this.inputs = [];
            this.outputs = [];
            this.size = [320, 200];
            this.widgets = [{
                name: "resize_mode",
                type: "combo",
                value: mode,
                callback,
                options: {
                    values: [
                        mode,
                        "所有图像强制缩放到百万像素 / Force megapixel size",
                    ],
                },
            }, {
                name: "area_multiplier",
                type: "number",
                value: 1,
                callback,
            }];
        }

        computeSize() {
            return [320, 200];
        }

        setSize(size) {
            this.size = size;
        }

        setDirtyCanvas() {}
    }

    await extension.beforeRegisterNodeDef(
        ResizeNode,
        { name: "PonyMultiImageResize" },
    );
    const node = new ResizeNode();
    node.onNodeCreated();
    await new Promise(resolve => setTimeout(resolve, 0));

    const widget = node.widgets[0];
    assert.equal(widget.value, mode);
    assert.equal(
        widget.options.getOptionLabel(mode),
        "统一百万像素限制",
    );

    setLocale("en");
    widget.callback();
    assert.equal(widget.value, mode);
    assert.equal(
        widget.options.getOptionLabel(mode),
        "Megapixel limit",
    );

    const areaWidget = node.widgets[1];
    widget.value =
        "所有图像强制缩放到百万像素 / Force megapixel size";
    widget.callback();
    assert.notEqual(areaWidget.type, "hidden");
});


test("draws inner output routes above native links through the canvas foreground", async () => {
    const { extension, app } = await loadLocalization();
    const target = {
        getInputPos() {
            return [500, 220];
        },
    };
    const innerLink = {
        id: 101,
        target_id: 2,
        target_slot: 0,
    };
    const resizeNode = {
        id: 1,
        type: "PonyMultiImageResize",
        comfyClass: "PonyMultiImageResize",
        pos: [100, 100],
        size: [250, 314],
        flags: {},
        widgets: [],
        inputs: [],
        outputs: Array.from({ length: 15 }, (_, index) => ({
            name: `output_${index}`,
            type: "IMAGE",
            links: index === 14 ? [101] : [],
            pos: index < 8
                ? [240, 20 + index * 20]
                : [185, 20 + (index - 8) * 20],
        })),
        graph: {
            _links: new Map([[101, innerLink]]),
            getNodeById(id) {
                return id === 2 ? target : null;
            },
        },
        setDirtyCanvas() {},
        _setConcreteSlots() {},
    };
    resizeNode.graph.getNodeById = id => (id === 1 ? resizeNode : target);

    const strokes = [];
    const moves = [];
    const context = {
        save() {},
        restore() {},
        beginPath() {},
        moveTo(x, y) {
            moves.push([x, y]);
        },
        bezierCurveTo() {},
        stroke() {
            strokes.push(this.strokeStyle);
        },
    };
    const canvas = {
        selectedItems: new Set(),
        onDrawForeground: null,
    };
    app.graph._nodes = [resizeNode];
    app.canvas = canvas;

    extension.setup();
    canvas.onDrawForeground(context);

    assert.ok(strokes.includes("#d3e56f"));
    assert.deepEqual(moves.at(-1), [285, 234]);
    assert.equal(innerLink.color, "#d3e56f");
});


test("new resize node starts at its minimum computed size", async () => {
    const { extension, app } = await loadLocalization();
    const values = {
        resize_mode: "统一百万像素限制 / Megapixel limit",
        megapixels: 2.5,
        area_multiplier: 1,
        color_preset: "灰色 / Gray",
        fill_color: "0,0,0",
        ratio_preset: "原图",
        aspect_ratio: "1:1",
        manual_width: 1024,
        manual_height: 1024,
        edge_length: 2048,
        crop_mode: "填充 / Pad",
        resize_method: "自定义宽高 / Custom width and height",
        interpolation: "Lanczos",
        divisor: 32,
    };

    class ResizeNode {
        constructor() {
            this.comfyClass = "PonyMultiImageResize";
            this.type = "PonyMultiImageResize";
            this.properties = {};
            this.inputs = [];
            this.outputs = [];
            this.size = [900, 700];
            this.widgets = Object.entries(values).map(
                ([name, value]) => ({
                    name,
                    type: name === "resize_mode" ? "combo" : "number",
                    value,
                }),
            );
        }

        computeSize() {
            return [280, 420];
        }

        setSize(size) {
            this.size = size;
        }

        setDirtyCanvas() {}
    }

    await extension.beforeRegisterNodeDef(
        ResizeNode,
        { name: "PonyMultiImageResize" },
    );
    const node = new ResizeNode();
    node.onNodeCreated();
    await new Promise(resolve => setTimeout(resolve, 30));

    assert.deepEqual(node.size, [280, 420]);
    node.size = [600, 520];
    node.widgets[0].callback?.();
    assert.deepEqual(node.size, [600, 520]);
});


test("output sockets use two stable columns across load and resize", async () => {
    globalThis.LiteGraph = {
        NODE_SLOT_HEIGHT: 20,
        NODE_TITLE_HEIGHT: 30,
    };
    const { extension, app } = await loadLocalization();
    const values = {
        resize_mode: "统一百万像素限制 / Megapixel limit",
        megapixels: 2.5,
        area_multiplier: 1,
        color_preset: "灰色 / Gray",
        fill_color: "0,0,0",
        ratio_preset: "原图",
        aspect_ratio: "1:1",
        manual_width: 1024,
        manual_height: 1024,
        edge_length: 2048,
        crop_mode: "填充 / Pad",
        resize_method: "自定义宽高 / Custom width and height",
        interpolation: "Lanczos",
        divisor: 32,
    };

    class ResizeNode {
        constructor() {
            this.comfyClass = "PonyMultiImageResize";
            this.type = "PonyMultiImageResize";
            this.properties = {};
            this.inputs = Array.from({ length: 9 }, (_, index) => ({
                name: index < 8 ? `image_${index + 1}` : "mask_1",
                type: index < 8 ? "IMAGE" : "MASK",
                link: null,
            }));
            this.outputs = Array.from({ length: 15 }, (_, index) => ({
                name: `output_${index}`,
                type: "IMAGE",
                links: [],
            }));
            this.size = [900, 700];
            this.widgets = Object.entries(values).map(
                ([name, value]) => ({
                    name,
                    type: name === "resize_mode" ? "combo" : "number",
                    value,
                }),
            );
        }

        computeSize() {
            return [280, Math.max(this.inputs.length, this.outputs.length) * 20 + 120];
        }

        setSize(size) {
            this.size = size;
            this.onResize?.(size);
        }

        arrange() {
            if (!this.graph) {
                throw new Error("NullGraphError");
            }
        }
        setDirtyCanvas() {}
        _setConcreteSlots() {}
    }

    await extension.beforeRegisterNodeDef(
        ResizeNode,
        { name: "PonyMultiImageResize" },
    );
    const node = new ResizeNode();
    node.onNodeCreated();
    await new Promise(resolve => setTimeout(resolve, 30));

    assert.equal(node.size[0], 250);
    assert.equal(node.outputs[0].pos[0], 240);
    assert.equal(node.outputs[7].pos[0], 240);
    assert.equal(node.outputs[8].pos[0], 185);
    assert.equal(node.outputs[14].pos[0], 185);
    assert.equal(node.outputs[8].pos[1], node.outputs[0].pos[1]);

    node.setSize([500, 400]);
    assert.equal(node.outputs[0].pos[0], 490);
    assert.equal(node.outputs[8].pos[0], 435);

    node.outputs[6].links = [];
    node.onConfigure({ id: 999 });
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(node.outputs[0].pos[0], 240);
    assert.equal(node.outputs[8].pos[0], 185);

    const target = {
        getInputPos() {
            return [600, 300];
        },
    };
    node.id = 10;
    node.pos = [100, 100];
    node.graph = {
        links: new Map([[500, {
            id: 500,
            origin_id: 10,
            origin_slot: 8,
            target_id: 20,
            target_slot: 0,
        }]]),
        getNodeById(id) {
            return Number(id) === 20 ? target : node;
        },
    };
    node.outputs[8].links = [500];
    const canvas = {
        selectedItems: new Set([node]),
        onDrawForeground: null,
    };
    app.graph._nodes = [node];
    app.canvas = canvas;
    extension.setup();
    let strokes = 0;
    canvas.onDrawForeground({
        save() {},
        restore() {},
        beginPath() {},
        moveTo() {},
        bezierCurveTo() {},
        stroke() {
            strokes += 1;
        },
    });
    assert.equal(strokes, 1);
});


test("restores image and mask order before bypass slot mapping", async () => {
    globalThis.LiteGraph = {
        NODE_SLOT_HEIGHT: 20,
        NODE_TITLE_HEIGHT: 30,
    };
    const { extension } = await loadLocalization();
    const imageLink = {
        id: 501,
        origin_id: 1,
        origin_slot: 0,
        target_id: 183,
        target_slot: 14,
        type: "IMAGE",
    };
    const maskLink = {
        id: 502,
        origin_id: 2,
        origin_slot: 1,
        target_id: 183,
        target_slot: 22,
        type: "MASK",
    };

    class ResizeNode {
        constructor() {
            this.id = 183;
            this.type = "PonyMultiImageResize";
            this.comfyClass = "PonyMultiImageResize";
            this.properties = {};
            this.pos = [0, 0];
            this.size = [320, 400];
            this.flags = {};
            this.widgets = [];
            this.inputs = [
                { name: "resize_mode", type: "COMBO", link: null },
                { name: "megapixels", type: "FLOAT", link: null },
                ...Array.from({ length: 8 }, (_, index) => ({
                    name: `image_${index + 1}`,
                    type: "IMAGE",
                    link: index === 0 ? 501 : null,
                })),
                { name: "mask_1", type: "MASK", link: 502 },
            ];
            this.outputs = Array.from({ length: 15 }, (_, index) => ({
                name: `output_${index}`,
                type: index === 8 ? "MASK" : "IMAGE",
                links: [],
            }));
            this.graph = {
                links: new Map([
                    [501, imageLink],
                    [502, maskLink],
                ]),
                beforeChange() {},
                afterChange() {},
            };
        }

        computeSize() {
            return [320, 400];
        }
        setSize(size) {
            this.size = size;
            this.onResize?.(size);
        }
        arrange() {}
        setDirtyCanvas() {}
        _setConcreteSlots() {}
    }

    await extension.beforeRegisterNodeDef(
        ResizeNode,
        { name: "PonyMultiImageResize" },
    );
    const node = new ResizeNode();
    node.onNodeCreated();
    await new Promise(resolve => setTimeout(resolve, 30));

    assert.deepEqual(
        node.inputs.slice(0, 9).map(input => input.name),
        [
            "image_1",
            "image_2",
            "image_3",
            "image_4",
            "image_5",
            "image_6",
            "image_7",
            "image_8",
            "mask_1",
        ],
    );
    assert.equal(node.inputs[9].name, "resize_mode");
    assert.equal(imageLink.target_slot, 0);
    assert.equal(maskLink.target_slot, 8);
});


test("rebinds saved image links to their named inputs", async () => {
    const { extension } = await loadLocalization();
    const image2Link = {
        id: 601,
        origin_id: 1358,
        origin_slot: 0,
        target_id: 1364,
        target_slot: 15,
        type: "IMAGE",
    };
    const sourceNode = {
        type: "LoadImage",
        connect(originSlot, targetNode, targetSlot) {
            const link = {
                id: 602,
                origin_id: 1358,
                origin_slot: originSlot,
                target_id: targetNode.id,
                target_slot: targetSlot,
                type: "IMAGE",
            };
            targetNode.graph.links.set(link.id, link);
            targetNode.inputs[targetSlot].link = link.id;
            return link;
        },
    };

    class ResizeNode {
        constructor() {
            this.id = 1364;
            this.type = "PonyMultiImageResize";
            this.comfyClass = "PonyMultiImageResize";
            this.properties = {};
            this.pos = [0, 0];
            this.size = [250, 400];
            this.flags = {};
            this.widgets = [];
            this.inputs = [
                { name: "resize_mode", type: "COMBO", link: null },
                { name: "megapixels", type: "FLOAT", link: null },
                { name: "aspect_ratio", type: "STRING", link: 601 },
                ...Array.from({ length: 8 }, (_, index) => ({
                    name: `image_${index + 1}`,
                    type: "IMAGE",
                    link: null,
                })),
                { name: "mask_1", type: "MASK", link: null },
            ];
            this.outputs = Array.from({ length: 15 }, (_, index) => ({
                name: `output_${index}`,
                type: index === 8 ? "MASK" : "IMAGE",
                links: [],
            }));
            this.graph = {
                links: new Map([[601, image2Link]]),
                getNodeById(id) {
                    return String(id) === "1358" ? sourceNode : null;
                },
                beforeChange() {},
                afterChange() {},
                setDirtyCanvas() {},
            };
        }

        computeSize() {
            return [250, 400];
        }
        setSize(size) {
            this.size = size;
            this.onResize?.(size);
        }
        arrange() {}
        setDirtyCanvas() {}
        _setConcreteSlots() {}
        getInputLink(slot) {
            return this.graph.links.get(this.inputs[slot]?.link) ?? null;
        }
        disconnectInput(slot) {
            const link = this.getInputLink(slot);
            if (link) {
                this.graph.links.delete(link.id);
            }
            this.inputs[slot].link = null;
        }
    }

    await extension.beforeRegisterNodeDef(
        ResizeNode,
        { name: "PonyMultiImageResize" },
    );
    const node = new ResizeNode();
    node.onConfigure({
        id: 1364,
        inputs: [
            { name: "image_1", link: null },
            { name: "image_2", link: 601 },
            { name: "resize_mode", link: null },
            { name: "aspect_ratio", link: null },
        ],
    });
    await new Promise(resolve => setTimeout(resolve, 30));

    assert.equal(node.inputs.find(input => input.name === "image_2").link, 602);
    assert.equal(
        node.inputs.find(input => input.name === "aspect_ratio").link,
        null,
    );
    assert.equal(node.inputs.findIndex(input => input.name === "image_2"), 1);
    assert.equal(node.graph.links.has(601), false);
    assert.equal(node.graph.links.get(602).target_id, 1364);
    assert.equal(node.graph.links.get(602).target_slot, 1);
});


test("resize refresh does not recursively call arrange", async () => {
    globalThis.LiteGraph = {
        NODE_SLOT_HEIGHT: 20,
        NODE_TITLE_HEIGHT: 30,
    };
    const { extension } = await loadLocalization();

    class ResizeNode {
        constructor() {
            this.type = "PonyMultiImageResize";
            this.comfyClass = "PonyMultiImageResize";
            this.inputs = Array.from({ length: 9 }, (_, index) => ({
                name: index < 8 ? `image_${index + 1}` : "mask_1",
                type: index < 8 ? "IMAGE" : "MASK",
                link: null,
            }));
            this.outputs = Array.from({ length: 15 }, () => ({
                type: "IMAGE",
                links: [],
            }));
            this.size = [250, 400];
            this.graph = { links: new Map() };
            this.arrangeCalls = 0;
        }

        arrange() {
            this.arrangeCalls += 1;
            this.onResize?.(this.size);
        }
        setDirtyCanvas() {}
        _setConcreteSlots() {}
    }

    await extension.beforeRegisterNodeDef(
        ResizeNode,
        { name: "PonyMultiImageResize" },
    );
    const node = new ResizeNode();
    node.onResize([250, 400]);

    assert.equal(node.arrangeCalls, 0);
    node.arrange();
    assert.equal(node.arrangeCalls, 1);
});


test("copied or template-loaded modes hide all irrelevant controls", async () => {
    const { extension } = await loadLocalization();
    const allWidgets = [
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
    const values = {
        resize_mode: "统一百万像素限制 / Megapixel limit",
        megapixels: 2.5,
        area_multiplier: 1,
        color_preset: "灰色 / Gray",
        fill_color: "0,0,0",
        ratio_preset: "原图",
        aspect_ratio: "1:1",
        manual_width: 1024,
        manual_height: 1024,
        edge_length: 2048,
        crop_mode: "填充 / Pad",
        resize_method: "自定义宽高 / Custom width and height",
        interpolation: "Lanczos",
        divisor: 32,
    };
    const cases = [
        {
            name: "megapixel limit",
            values: {},
            visible: [
                "resize_mode",
                "megapixels",
                "area_multiplier",
                "interpolation",
                "divisor",
            ],
        },
        {
            name: "force megapixel",
            values: {
                resize_mode:
                    "所有图像强制缩放到百万像素 / Force megapixel size",
            },
            visible: [
                "resize_mode",
                "megapixels",
                "area_multiplier",
                "interpolation",
                "divisor",
            ],
        },
        {
            name: "manual custom padding",
            values: {
                resize_mode:
                    "图1手动尺寸/边模式 / Image 1 manual size or edge",
                color_preset: "自定义 / Custom",
                resize_method:
                    "自定义宽高 / Custom width and height",
                crop_mode: "填充 / Pad",
            },
            visible: [
                "resize_mode",
                "color_preset",
                "fill_color",
                "manual_width",
                "manual_height",
                "crop_mode",
                "resize_method",
                "interpolation",
                "divisor",
            ],
        },
        {
            name: "manual custom crop",
            values: {
                resize_mode:
                    "图1手动尺寸/边模式 / Image 1 manual size or edge",
                resize_method:
                    "自定义宽高 / Custom width and height",
                crop_mode: "裁剪 / Crop",
            },
            visible: [
                "resize_mode",
                "manual_width",
                "manual_height",
                "crop_mode",
                "resize_method",
                "interpolation",
                "divisor",
            ],
        },
        {
            name: "manual edge",
            values: {
                resize_mode:
                    "图1手动尺寸/边模式 / Image 1 manual size or edge",
                resize_method:
                    "按长边保持比例 / Fit long edge",
            },
            visible: [
                "resize_mode",
                "edge_length",
                "resize_method",
                "interpolation",
                "divisor",
            ],
        },
        {
            name: "aspect-ratio padding",
            values: {
                resize_mode:
                    "统一比例填充 / Pad to aspect ratio",
            },
            visible: [
                "resize_mode",
                "color_preset",
                "ratio_preset",
                "interpolation",
                "divisor",
            ],
        },
        {
            name: "padding custom color and manual ratio",
            values: {
                resize_mode:
                    "统一比例填充 / Pad to aspect ratio",
                color_preset: "自定义 / Custom",
                ratio_preset: "手动",
                aspect_ratio: "16:9",
            },
            visible: [
                "resize_mode",
                "color_preset",
                "fill_color",
                "ratio_preset",
                "aspect_ratio",
                "interpolation",
                "divisor",
            ],
        },
    ];

    class ResizeNode {
        constructor(widgetValues) {
            this.comfyClass = "PonyMultiImageResize";
            this.type = "PonyMultiImageResize";
            this.properties = {};
            this.inputs = [];
            this.outputs = [];
            this.size = [320, 200];
            this.widgets = Object.entries(values).map(
                ([name, value]) => ({
                    name,
                    type: name === "resize_mode" ? "combo" : "number",
                    value: widgetValues[name] ?? value,
                }),
            );
        }

        computeSize() {
            return [320, 200];
        }

        setSize(size) {
            this.size = size;
        }

        setDirtyCanvas() {}
    }

    await extension.beforeRegisterNodeDef(
        ResizeNode,
        { name: "PonyMultiImageResize" },
    );
    for (const testCase of cases) {
        const node = new ResizeNode(testCase.values);
        node.onNodeCreated();
        node.onConfigure({ id: 999 });
        await new Promise(resolve => setTimeout(resolve, 30));

        const widget = name => node.widgets.find(
            item => item.name === name,
        );
        for (const name of allWidgets) {
            if (testCase.visible.includes(name)) {
                assert.notEqual(
                    widget(name).type,
                    "hidden",
                    `${testCase.name}: ${name}`,
                );
            } else {
                assert.equal(
                    widget(name).type,
                    "hidden",
                    `${testCase.name}: ${name}`,
                );
            }
        }
    }
});
