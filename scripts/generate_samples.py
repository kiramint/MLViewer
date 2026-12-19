#!/usr/bin/env python3
"""
Generate sample datasets for all 6 formats supported by MLViewer:
  - sample_data/metrics.csv
  - sample_data/dataset.parquet  (metrics + labels + encoded PNG binary image column)
  - sample_data/dataset.arrow    (Arrow IPC file)
  - sample_data/tensors.npz      (row-wise images, 4D CHW RGB images, 1D loss curve)
  - sample_data/images.h5        (HDF5 with row-wise (32, 784), col-wise (784, 32), 4D RGB, and curves)
  - sample_data/dataset.zarr     (Zarr store with chunked images and metrics)

Optional dependencies: numpy, pyarrow, h5py, zarr
"""
import io
import math
import os
import struct
import zlib

os.makedirs("sample_data", exist_ok=True)


def make_synthetic_png(idx: int, w: int = 32, h: int = 32) -> bytes:
    """Create a tiny valid RGB PNG using only Python stdlib."""
    rows = []
    for y in range(h):
        row = bytearray([0])
        for x in range(w):
            r = int((x * 8 + idx * 23) % 256)
            g = int((y * 8 + idx * 11) % 256)
            b = int(((x ^ y) * 8 + idx * 37) % 256)
            row.extend([r, g, b])
        rows.append(bytes(row))
    raw = b"".join(rows)

    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw, 6))
        + chunk(b"IEND", b"")
    )


def generate_csv():
    path = "sample_data/metrics.csv"
    classes = ["cat", "dog", "bird", "car", "plane", "ship", "frog", "horse"]
    with open(path, "w") as f:
        f.write("step,train_loss,val_loss,accuracy,lr,label\n")
        for i in range(2000):
            t = i / 200.0
            train_loss = 2.5 * math.exp(-t * 0.4) + 0.08 * math.sin(i * 0.2) + 0.1
            val_loss = 2.6 * math.exp(-t * 0.35) + 0.12 * math.cos(i * 0.15) + 0.15
            acc = min(0.99, 0.2 + 0.78 * (1 - math.exp(-t * 0.45)))
            lr = 1e-3 * (0.5 * (1 + math.cos(math.pi * i / 2000)))
            lbl = classes[(i * i + i) % len(classes)]
            f.write(f"{i},{train_loss:.5f},{val_loss:.5f},{acc:.5f},{lr:.7f},{lbl}\n")
    print("Generated", path)


def generate_numpy_and_others():
    try:
        import numpy as np
    except ImportError:
        print("numpy not installed; skipping npz/h5/zarr/parquet/arrow")
        return

    # Synthetic 28x28 grayscale pattern images
    n_imgs = 32
    yy, xx = np.mgrid[0:28, 0:28]
    imgs_gray = np.zeros((n_imgs, 28, 28), dtype=np.float32)
    for i in range(n_imgs):
        cx = 14 + 6 * math.cos(i * 0.4)
        cy = 14 + 6 * math.sin(i * 0.4)
        r = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2)
        imgs_gray[i] = np.exp(-((r - (4 + (i % 6))) ** 2) / 6.0) + 0.2 * np.sin(xx * 0.5 + i)

    row_flat = imgs_gray.reshape(n_imgs, 28 * 28)  # (32, 784) row-wise
    col_flat = row_flat.T.copy()  # (784, 32) col-wise

    # 4D CHW RGB images (16, 3, 32, 32)
    yy32, xx32 = np.mgrid[0:32, 0:32]
    imgs_rgb_chw = np.zeros((16, 3, 32, 32), dtype=np.uint8)
    for i in range(16):
        imgs_rgb_chw[i, 0] = ((xx32 * 8 + i * 16) % 256).astype(np.uint8)
        imgs_rgb_chw[i, 1] = ((yy32 * 8 + i * 24) % 256).astype(np.uint8)
        imgs_rgb_chw[i, 2] = (((xx32 + yy32) * 4 + i * 32) % 256).astype(np.uint8)

    loss_curve = (2.0 * np.exp(-np.linspace(0, 5, 1000)) + 0.05 * np.random.randn(1000)).astype(
        np.float32
    )

    # 1. NPZ
    np.savez(
        "sample_data/tensors.npz",
        images_row_flat=row_flat,
        images_col_flat=col_flat,
        images_rgb_chw=imgs_rgb_chw,
        loss_curve=loss_curve,
    )
    print("Generated sample_data/tensors.npz")

    # 2. HDF5
    try:
        import h5py

        with h5py.File("sample_data/images.h5", "w") as hf:
            hf.attrs["description"] = "MLViewer sample HDF5 with row-wise and col-wise images"
            g_img = hf.create_group("images")
            ds_row = g_img.create_dataset("row_wise_28x28", data=row_flat, chunks=(8, 784))
            ds_row.attrs["layout"] = "row_wise_flattened_28x28"
            ds_col = g_img.create_dataset("col_wise_28x28", data=col_flat, chunks=(784, 8))
            ds_col.attrs["layout"] = "col_wise_flattened_28x28"
            g_img.create_dataset("rgb_chw_32x32", data=imgs_rgb_chw)

            g_met = hf.create_group("metrics")
            g_met.create_dataset("train_loss", data=loss_curve)
            g_met.create_dataset("labels", data=np.random.randint(0, 10, size=(5000,), dtype=np.int32))
        print("Generated sample_data/images.h5")
    except ImportError:
        print("h5py not installed; skipping sample_data/images.h5")

    # 3. Zarr
    try:
        import zarr

        root = zarr.open("sample_data/dataset.zarr", mode="w")
        root.attrs["description"] = "MLViewer sample Zarr store"
        root.create_array("images_row_flat", data=row_flat, chunks=(8, 784))
        root.create_array("images_col_flat", data=col_flat, chunks=(784, 8))
        root.create_array("loss_curve", data=loss_curve, chunks=(256,))
        print("Generated sample_data/dataset.zarr")
    except Exception as e:
        print(f"zarr generation skipped ({e})")

    # 4. Parquet & Arrow IPC
    try:
        import pyarrow as pa
        import pyarrow.ipc as ipc
        import pyarrow.parquet as pq

        n = 500
        classes = ["cat", "dog", "bird", "car", "plane", "ship"]
        table = pa.table(
            {
                "id": pa.array(range(n), type=pa.int64()),
                "loss": pa.array(
                    [2.0 * math.exp(-i / 120.0) + 0.05 * math.sin(i * 0.3) for i in range(n)],
                    type=pa.float32(),
                ),
                "score": pa.array(np.random.normal(0.75, 0.12, size=n).astype(np.float32)),
                "category": pa.array([classes[(i * 7 + i // 5) % len(classes)] for i in range(n)]),
                "image_png": pa.array([make_synthetic_png(i) for i in range(n)], type=pa.binary()),
            }
        )
        pq.write_table(table, "sample_data/dataset.parquet")
        print("Generated sample_data/dataset.parquet")

        with pa.OSFile("sample_data/dataset.arrow", "wb") as sink:
            with ipc.new_file(sink, table.schema) as writer:
                writer.write_table(table)
        print("Generated sample_data/dataset.arrow")
    except ImportError:
        print("pyarrow not installed; skipping parquet & arrow samples")


if __name__ == "__main__":
    generate_csv()
    generate_numpy_and_others()
