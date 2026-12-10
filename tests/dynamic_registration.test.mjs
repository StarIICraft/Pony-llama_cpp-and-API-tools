import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";

const TEST_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_DIRECTORY = path.resolve(TEST_DIRECTORY, "..");
const WEB_DIRECTORY = path.join(PLUGIN_DIRECTORY, "web");
let moduleCounter = 0;


function dataModule(source) {
    moduleCounter += 1;
    return `data:text/javascript;base64,${
        Buffer.from(source).toString("base64")
    }#${moduleCounter}`;
}


async function loadExtension() {
    let extension = null;
    const graph = {
        _nodes: [],
        links: new Map(),
        add(node) {
            this._nodes.push(node);
        },
        remove(node) {
            this._nodes = this._nodes.filter(item => item !== node);
        },
        getNodeById(id) {
            return this._nodes.find(
                node => String(node.id) === String(id)
            ) || null;
        },
        setDirtyCanvas() {},
    };
    const app = {
        graph,
        canvas: { onDrawForeground: null },
        configuringGraph: false,
        ui: {
            settings: {
                getSettingValue() {
                    return "zh";
                },
            },
        },
        registerExtension(value) {
            extension = value;
        },
    };

    globalThis.app = app;
    globalThis.LiteGraph = {
        createNode() {
            return null;
        },
    };

    const coreSource = await readFile(
        path.join(WEB_DIRECTORY, "dynamic_image_inputs_core.js"),
        "utf8"
    );
    const coreUrl = dataModule(coreSource);
    let mainSource = await readFile(
        path.join(WEB_DIRECTORY, "dynamic_image_inputs.js"),
        "utf8"
    );
    mainSource = mainSource
        .replace(
            /import \{ app \} from "\.\.\/\.\.\/scripts\/app\.js";\r?\n\r?\n/,
            "const app = globalThis.app;\n"
        )
        .replace(
            /from "\.\/dynamic_image_inputs_core\.js";/,
            `from ${JSON.stringify(coreUrl)};`
        );

    await import(dataModule(mainSource));
    assert.ok(extension);
    return { extension, app, graph };
}


function createCompanion(graph, id = 50) {
    return {
        id,
        type: "PonyImageInputBundle",
        inputs: [{ name: "image_1", type: "IMAGE", link: null }],
        outputs: [{
            name: "图像包",
            type: "PONY_IMAGE_BUNDLE",
            links: [],
        }],
        properties: {},
        size: [320, 120],
        pos: [0, 0],
        graph,
        addInput(name, type) {
            const input = { name, type, link: null };
            this.inputs.push(input);
            return input;
        },
        removeInput(index) {
            this.inputs.splice(index, 1);
        },
        computeSize() {
            return [320, this.inputs.length * 20 + 80];
        },
        setSize(size) {
            this.size = size;
        },
        arrange() {},
        setDirtyCanvas() {},
        _setConcreteSlots() {},
        connect(originSlot, targetNode, targetSlot) {
            const link = {
                id: this.id + originSlot,
                origin_id: this.id,
                origin_slot: originSlot,
                target_id: targetNode.id,
                target_slot: targetSlot,
                type: "PONY_IMAGE_BUNDLE",
            };
            graph.links.set(link.id, link);
            return link;
        },
    };
}


function createOwner(graph, id, type) {
    return {
        id,
        type,
        comfyClass: type,
        inputs: [{
            name: "image_bundle",
            type: "PONY_IMAGE_BUNDLE",
            link: null,
        }],
        outputs: [],
        properties: {},
        size: [320, 200],
        pos: [100, 500],
        graph,
        setDirtyCanvas() {},
    };
}


test("LLM and API image nodes create one default image input", async () => {
    for (const type of [
        "PonyLlamaCppInstruct",
        "PonyApiLlmChain",
        "PonyApiImageEditor",
    ]) {
        const { extension, graph } = await loadExtension();
        const owner = createOwner(graph, 10, type);
        graph._nodes.push(owner);
        globalThis.app.graph = graph;
        const companion = createCompanion(graph);
        globalThis.LiteGraph.createNode = requested => (
            requested === "PonyImageInputBundle" ? companion : null
        );

        await extension.beforeRegisterNodeDef(
            class OwnerNode {},
            { name: type }
        );
        extension.loadedGraphNode(owner);
        await new Promise(resolve => setTimeout(resolve, 60));

        assert.ok(graph._nodes.includes(companion), type);
        assert.deepEqual(
            companion.inputs
                .map(input => input.name)
                .filter(name => /^image_\d+$/.test(name)),
            ["image_1"],
            type
        );
    }
});


test("single resize node never creates a companion", async () => {
    const { extension, graph } = await loadExtension();
    let created = null;
    globalThis.LiteGraph.createNode = type => {
        created = type;
        return createCompanion(graph);
    };
    const main = {
        id: 10,
        type: "PonyMultiImageResize",
        comfyClass: "PonyMultiImageResize",
        inputs: [],
        outputs: [],
        properties: {},
        graph,
        setDirtyCanvas() {},
    };
    graph._nodes.push(main);

    await extension.beforeRegisterNodeDef(
        class MainNode {},
        { name: "PonyMultiImageResize" }
    );
    extension.loadedGraphNode(main);
    extension.afterConfigureGraph();
    await new Promise(resolve => setTimeout(resolve, 80));

    assert.equal(created, null);
    assert.equal(
        graph._nodes.some(node => node.type === "PonyImageInputBundle"),
        false
    );
});
