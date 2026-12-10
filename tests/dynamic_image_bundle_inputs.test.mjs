import assert from "node:assert/strict";
import test from "node:test";

import {
    NODE_CONFIGS,
    compactImageInputs,
    inputLinkForSlot,
    normalizeImageInputOrder,
    repairInputTargetSlots,
} from "../web/dynamic_image_inputs_core.js";

globalThis.app = {
    ui: {
        settings: {
            getSettingValue() {
                return "zh";
            },
        },
    },
};

const config = NODE_CONFIGS.PonyImageInputBundle;


function imageNames(node) {
    return node.inputs
        .map(input => input.name)
        .filter(name => config.pattern.test(name));
}


function fakeNode(names, linkedNumbers = []) {
    const linked = new Set(linkedNumbers);
    const links = new Map();
    const node = {
        id: 10,
        inputs: [],
        outputs: [],
        graph: { links },
        size: [320, 200],
        getInputLink(slot) {
            return [...links.values()].find(
                link => (
                    String(link.target_id) === String(this.id)
                    && link.target_slot === slot
                )
            ) || null;
        },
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
    };

    for (const [index, name] of names.entries()) {
        const number = Number(
            String(name).match(/(\d+)$/)?.[1] ?? 1
        );
        const link = linked.has(number) ? `link-${index}` : null;
        node.inputs.push({ name, type: "IMAGE", link });
        if (link) {
            links.set(link, {
                id: link,
                target_id: node.id,
                target_slot: index,
            });
        }
    }
    return node;
}


test("new image bundle starts with one image input", () => {
    const node = fakeNode(
        Array.from({ length: 6 }, (_, index) => `image_${index + 1}`)
    );

    compactImageInputs(node, config);

    assert.deepEqual(imageNames(node), ["image_1"]);
});


test("connected images preserve one following empty input", () => {
    const node = fakeNode(
        Array.from({ length: 6 }, (_, index) => `image_${index + 1}`),
        [1, 2, 3, 4]
    );

    compactImageInputs(node, config);

    assert.deepEqual(imageNames(node), [
        "image_1",
        "image_2",
        "image_3",
        "image_4",
        "image_5",
    ]);
    assert.notEqual(node.inputs[3].link, null);
    assert.equal(node.inputs[4].link, null);
});


test("input slots are repaired after gaps collapse", () => {
    const node = fakeNode(
        ["image_1", "image_2", "image_3", "image_4", "image_5", "skill"],
        [1, 2, 4, 5]
    );
    const fourth = node.graph.links.get(node.inputs[3].link);
    const fifth = node.graph.links.get(node.inputs[4].link);

    compactImageInputs(node, config);
    repairInputTargetSlots(node);

    assert.equal(fourth.target_slot, 2);
    assert.equal(fifth.target_slot, 3);
    assert.equal(node.inputs.at(-1).name, "skill");
});


test("interleaved fixed inputs stay after the image block", () => {
    const node = fakeNode([
        "image_1",
        "metadata",
        "note",
        "image_3",
        "image_2",
    ]);

    normalizeImageInputOrder(node, config);

    assert.deepEqual(
        node.inputs.map(input => input.name),
        ["image_1", "image_2", "image_3", "metadata", "note"]
    );
});


test("image lookup is safe before graph attachment", () => {
    const node = {
        inputs: [{ name: "image_1", type: "IMAGE", link: 7 }],
        getInputLink() {
            throw new Error("NullGraphError");
        },
    };

    assert.equal(inputLinkForSlot(node, 0), null);
});


test("image bundle keeps the unified ten-input ceiling", () => {
    assert.equal(config.maxInputs, 10);
    assert.equal(config.format(1), "image_1");
    assert.equal(config.format(10), "image_10");
});
