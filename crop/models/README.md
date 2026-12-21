`ball-finder.onnx` is RF-DETR Nano (Roboflow, Apache License 2.0, https://github.com/roboflow/rf-detr), the COCO checkpoint
exported to ONNX at 384x384 and stored with 16-bit weights (it runs in 32-bit, so it works on every graphics card). Input: RGB, ImageNet-normalised. Classes used: 37 (sports ball), 1 (person).

`ball-finder-f16.onnx` is the same checkpoint running in 16-bit throughout. It is faster, and is used when the graphics card supports it (`shader-f16`).
