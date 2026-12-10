import importlib.util
import sys
from pathlib import Path

import torch


PLUGIN_ROOT = Path(__file__).resolve().parents[1]
COMFY_ROOT = PLUGIN_ROOT.parents[1]
sys.path.insert(0, str(PLUGIN_ROOT))
sys.path.insert(0, str(COMFY_ROOT))

spec = importlib.util.spec_from_file_location(
    "multi_image_resize_combined",
    PLUGIN_ROOT / "multi_image_resize.py",
)
module = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = module
spec.loader.exec_module(module)

resize_type = module.NODE_CLASS_MAPPINGS["PonyMultiImageResize"]


def default_inputs():
    values = {}
    for name, (kind, options) in resize_type.INPUT_TYPES()[
        "required"
    ].items():
        values[name] = options.get(
            "default",
            kind[0] if isinstance(kind, list) else None,
        )
    return values


def test_only_one_resize_node_is_registered():
    assert set(module.NODE_CLASS_MAPPINGS) == {"PonyMultiImageResize"}
    assert set(module.NODE_DISPLAY_NAME_MAPPINGS) == {
        "PonyMultiImageResize"
    }


def test_combined_node_exposes_all_inputs_and_outputs():
    inputs = resize_type.INPUT_TYPES()
    optional = inputs["optional"]
    for index in range(1, 9):
        assert optional[f"image_{index}"][0] == "IMAGE"
    assert "mask_1" in optional
    assert "resize_config" not in optional
    assert set(inputs["required"]) == set(module.RUNTIME_CONFIG_FIELDS)

    assert resize_type.RETURN_TYPES[:8] == ("IMAGE",) * 8
    assert resize_type.RETURN_TYPES[8:] == (
        "MASK",
        "PONY_IMAGE_BUNDLE",
        "MASK",
        "INT",
        "INT",
        "STRING",
        "IMAGE",
    )
    assert len(resize_type.RETURN_NAMES) == 15
    assert resize_type.RETURN_NAMES[0].startswith("图1")
    assert resize_type.RETURN_NAMES[7].startswith("图8")
    assert resize_type.RETURN_NAMES[8].startswith("图1遮罩")
    assert resize_type.RETURN_NAMES[9].startswith("图像包")
    assert resize_type.RETURN_NAMES[10].startswith("图1拓展遮罩")
    assert resize_type.RETURN_NAMES[14].startswith("多图预览")


def test_empty_combined_node_returns_stable_fifteen_outputs():
    result = resize_type().resize(**default_inputs())
    assert len(result) == 15
    assert result[8].ndim == 3
    assert isinstance(result[9], module.ResizeBundle)
    assert result[9] == []
    assert result[9].width == 0
    assert result[9].height == 0
    assert isinstance(result[9].report, str)
    assert result[9].preview.ndim == 4
    assert result[10] is result[9].padding_mask
    assert result[11] == 0
    assert result[12] == 0
    assert result[13] == result[9].report
    assert result[14] is result[9].preview


def test_combined_node_resizes_and_extracts_all_results():
    values = default_inputs()
    values["divisor"] = 0
    mask = torch.ones((1, 8, 8), dtype=torch.float32)
    result = resize_type().resize(
        image_1=torch.zeros((1, 8, 8, 3), dtype=torch.float32),
        image_2=torch.zeros((2, 8, 16, 3), dtype=torch.float32),
        mask_1=mask,
        **values,
    )

    assert len(result) == 15
    assert result[0].shape == (1, 8, 8, 3)
    assert result[1].shape[0] == 2
    assert (
        result[1].shape[1] * result[1].shape[2]
        <= result[0].shape[1] * result[0].shape[2]
    )
    assert result[8].shape == (1, 8, 8)
    assert len(result[9]) == 2
    assert result[9].width == 8
    assert result[9].height == 8
    assert result[10] is result[9].padding_mask
    assert result[11] == 8
    assert result[12] == 8
    assert isinstance(result[13], str)
    assert result[14] is result[9].preview


def test_force_mode_applies_area_multiplier_to_other_images():
    values = default_inputs()
    values["resize_mode"] = module.MODE_FORCE
    values["megapixels"] = 10_000 / module.PIXELS_PER_MEGAPIXEL
    values["area_multiplier"] = 0.5
    values["divisor"] = 0

    result = resize_type().resize(
        image_1=torch.zeros((1, 10, 10, 3)),
        image_2=torch.zeros((1, 8, 8, 3)),
        **values,
    )

    first_height, first_width = result[0].shape[1:3]
    second_height, second_width = result[1].shape[1:3]
    assert first_width * first_height == 10_000
    assert second_width * second_height == 4_900


def test_bundle_preserves_nested_image_order():
    first = object()
    second = object()
    third = object()

    assert module.unpack_image_bundle(
        [first, [second, third]]
    ) == [first, second, third]


def test_resize_uses_binary_megapixel_area():
    assert module.PIXELS_PER_MEGAPIXEL == 1024 * 1024
    values = default_inputs()
    values["megapixels"] = 1.0
    values["divisor"] = 0

    result = resize_type().resize(
        image_1=torch.zeros((1, 1000, 2000, 3)),
        **values,
    )
    height, width = result[0].shape[1:3]
    assert width * height <= 1_048_576
    assert width * height > 1_000_000


if __name__ == "__main__":
    for name, value in sorted(globals().items()):
        if name.startswith("test_") and callable(value):
            value()
    print("combined multi-image resize: OK")
