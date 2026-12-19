# MLViewer

跨平台桌面端深度学习数据浏览器，基于 **Tauri v2 (Rust) + React + TypeScript + Apache ECharts** 构建。

## 支持平台

- **macOS**：`arm64` (Apple Silicon)
- **Windows**：`x86_64`、`arm64`
- **Linux**：`x86_64`、`arm64`

## 核心特性

1. **多格式原生高速读取（支持按页/切片懒加载）**
   - `Parquet` (`.parquet`, `.pq`)
   - `HDF5` (`.h5`, `.hdf5`)
   - `NPZ / NPY` (`.npz`, `.npy`)
   - `Arrow IPC` (`.arrow`, `.feather`, `.ipc`)
   - `Zarr v2 & v3` (`.zarr` 目录)
   - `CSV / TSV` (`.csv`, `.tsv`)
2. **图像预览工具**
   - 支持 **HDF5 / Zarr / NPZ 按行（Row-wise）与按列（Col-wise）** 提取展平图像，自动推断或手动指定 `W × H × C`、`HWC/CHW`、`C/F` 内存序与转置
   - 支持 3D/4D 批次张量图像预览及 Parquet/Arrow 二进制图像列（PNG/JPEG/WebP）直接解码
   - 网格画廊 + 单图检视器（滚轮缩放、拖拽平移、悬停实时查看原始像素值、6 种科学伪彩色 Colormap 与多种归一化模式）
3. **可交互图表工作台（Apache ECharts）**
   - **折线图**：多序列叠加、后端 LTTB 保形降采样、EMA 平滑
   - **直方图**：可调分箱数、对数 Y 轴、实时统计量（Min/Max/Mean/Std/P50/NaN）
   - **Top-K 条形图**：自定义 K 值、Top/Bottom 切换、合并 Others
   - 所有图表均支持**鼠标滚轮缩放、滑块缩放、框选放大、一键还原与导出 PNG**

## 本地开发

```bash
# 1. 安装前端依赖
pnpm install

# 2. 生成样例测试数据（可选）
python3 scripts/generate_samples.py

# 3. 启动桌面应用开发模式
CMAKE_POLICY_VERSION_MINIMUM=3.5 pnpm tauri dev

# 4. 构建当前平台发布包
CMAKE_POLICY_VERSION_MINIMUM=3.5 pnpm tauri build
```
