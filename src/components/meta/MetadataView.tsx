import type { DataNode, OpenDatasetResponse } from "../../lib/types";
import { formatBytes } from "../../lib/api";

interface Props {
  dataset: OpenDatasetResponse;
  node: DataNode;
  selectedColumns?: string[];
}

export function MetadataView({ dataset, node, selectedColumns }: Props) {
  const visibleColumns =
    node.kind.type === "table"
      ? selectedColumns
        ? node.kind.columns.filter((c) => selectedColumns.includes(c.name))
        : node.kind.columns
      : [];
  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6 bg-[#0d1117]">
      {/* File Summary */}
      <section className="bg-[#161b22] border border-[#30363d] rounded-lg p-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
          Dataset Info
        </h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
          <div>
            <div className="text-slate-500 mb-1">File Name</div>
            <div className="font-mono text-slate-100">{dataset.file_name}</div>
          </div>
          <div>
            <div className="text-slate-500 mb-1">Format</div>
            <div className="font-mono uppercase text-sky-300">{dataset.format}</div>
          </div>
          <div>
            <div className="text-slate-500 mb-1">Size</div>
            <div className="font-mono text-slate-100">
              {formatBytes(dataset.file_size)}
            </div>
          </div>
          <div>
            <div className="text-slate-500 mb-1">Selected Node</div>
            <div className="font-mono text-emerald-300">{node.path}</div>
          </div>
        </div>
        <div className="mt-3 pt-3 border-t border-[#30363d] text-xs">
          <span className="text-slate-500 mr-2">Full Path:</span>
          <span className="font-mono text-slate-300 break-all">
            {dataset.file_path}
          </span>
        </div>
      </section>

      {/* Schema / Tensor details */}
      {node.kind.type === "table" && (
        <section className="bg-[#161b22] border border-[#30363d] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#30363d] flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Table Schema ({visibleColumns.length} / {node.kind.columns.length} columns,{" "}
              {node.kind.num_rows.toLocaleString()} rows)
            </h3>
          </div>
          <table className="w-full text-xs text-left font-mono">
            <thead className="bg-[#0d1117] text-slate-400">
              <tr>
                <th className="px-4 py-2 border-b border-[#30363d]">#</th>
                <th className="px-4 py-2 border-b border-[#30363d]">Column</th>
                <th className="px-4 py-2 border-b border-[#30363d]">Type</th>
                <th className="px-4 py-2 border-b border-[#30363d]">Nullable</th>
                <th className="px-4 py-2 border-b border-[#30363d]">Role</th>
              </tr>
            </thead>
            <tbody>
              {visibleColumns.map((c, idx) => (
                <tr key={c.name} className="border-b border-[#21262d] hover:bg-[#21262d]/40">
                  <td className="px-4 py-2 text-slate-500">{idx}</td>
                  <td className="px-4 py-2 text-slate-100">{c.name}</td>
                  <td className="px-4 py-2 text-sky-300">{c.dtype}</td>
                  <td className="px-4 py-2 text-slate-400">
                    {c.nullable ? "true" : "false"}
                  </td>
                  <td className="px-4 py-2">
                    {c.is_binary ? (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">
                        binary/image
                      </span>
                    ) : c.is_numeric ? (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                        numeric
                      </span>
                    ) : (
                      <span className="px-1.5 py-0.5 rounded bg-slate-700/60 text-slate-300">
                        categorical/text
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {node.kind.type === "tensor" && (
        <section className="bg-[#161b22] border border-[#30363d] rounded-lg p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
            Tensor Details
          </h3>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs font-mono">
            <div>
              <div className="text-slate-500 mb-1">Shape</div>
              <div className="text-sky-300">[{node.kind.shape.join(", ")}]</div>
            </div>
            <div>
              <div className="text-slate-500 mb-1">Dtype</div>
              <div className="text-emerald-300">{node.kind.dtype}</div>
            </div>
            <div>
              <div className="text-slate-500 mb-1">Total Elements</div>
              <div className="text-slate-100">
                {node.kind.total_elements.toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-slate-500 mb-1">Chunks</div>
              <div className="text-purple-300">
                {node.kind.chunks ? `[${node.kind.chunks.join(", ")}]` : "Contiguous"}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Raw Attributes */}
      <section className="bg-[#161b22] border border-[#30363d] rounded-lg p-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
          Attributes (JSON)
        </h3>
        <pre className="text-xs font-mono text-slate-300 bg-[#0d1117] p-3 rounded border border-[#30363d] overflow-x-auto">
          {JSON.stringify(node.attributes, null, 2)}
        </pre>
      </section>
    </div>
  );
}
