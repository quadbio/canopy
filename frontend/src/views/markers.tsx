// Marker genes (issue #4): results of scanpy's rank_genes_groups stored with the dataset. Pick a
// result (by its groupby column), then a group: its top 50 genes are listed, best first; a click
// colours the view by that gene. Genes not in the dataset's genes (e.g. computed on raw) are left
// out. Not offered in linked views (owner) or for files in anndata's pre-0.8 layouts.

import { useState } from 'react';

import { useMarkerList, useMarkerSets } from '../api/queries';
import type { MarkerSet } from '../api/types';
import { useWorkspace } from '../state/workspace';
import { Field, Select } from '../ui/controls';

/** The result and group chosen per view, for this page (they come back when the view is
 * selected again); forgotten when the view closes. */
const chosen = new Map<string, { result: number; group: string }>();
useWorkspace.subscribe((s) => {
  if (!chosen.size) return;
  const open = new Set(s.views.map((v) => v.id));
  for (const id of chosen.keys()) if (!open.has(id)) chosen.delete(id);
});

/** Results labelled by their column; the uns key is added where columns repeat. */
export function resultLabels(results: MarkerSet[]): string[] {
  const count = new Map<string, number>();
  for (const r of results) count.set(r.groupby, (count.get(r.groupby) ?? 0) + 1);
  return results.map((r) => ((count.get(r.groupby) ?? 0) > 1 ? `${r.groupby} · ${r.key}` : r.groupby));
}

/** What the user should know about a result and group that no longer match the dataset. */
export function mismatchNote(r: MarkerSet, group: string | null): string | null {
  if (r.column === 'missing') return `“${r.groupby}” is not a column of this dataset (renamed or removed since the markers were computed).`;
  if (group !== null && r.missing_groups.includes(group))
    return `“${group}” is not a category of “${r.groupby}” in this dataset (changed since the markers were computed).`;
  return null;
}

const STAT_NAMES = { scores: 'score', logfoldchanges: 'log fold change', pvals_adj: 'adjusted p-value' } as const;

const fmt = {
  scores: (v: number) => v.toFixed(Math.abs(v) >= 100 ? 0 : 1),
  logfoldchanges: (v: number) => v.toFixed(2),
  pvals_adj: (v: number) => (v === 0 ? '0' : v < 1e-3 ? v.toExponential(0) : v.toPrecision(2)),
};

export function MarkerFields({
  viewId,
  datasetId,
  table,
  version,
  current,
  onPick,
}: {
  viewId: string;
  datasetId: string;
  table: string | null;
  version: string | undefined;
  /** The gene colouring the view (highlighted in the list). */
  current: string | null;
  onPick: (name: string) => void;
}) {
  const sets = useMarkerSets(datasetId, table, version);
  const results = sets.data?.available ? sets.data.results : [];
  const [pick, setPick] = useState(() => chosen.get(viewId) ?? null);
  const result = results.find((r) => r.id === pick?.result) ?? results[0] ?? null;
  const group = result && pick && result.id === pick.result && result.groups.includes(pick.group) ? pick.group : (result?.groups[0] ?? null);
  const list = useMarkerList(datasetId, table, version, result?.id ?? null, group);
  if (sets.error)
    // not "no markers": the section says so and can try again (review I345 CX-M4)
    return (
      <Field label="Markers">
        <p className="error small" role="status" data-testid="markers-error">
          Marker genes could not be read ({String(sets.error.message)}).{' '}
          <button className="link" onClick={() => void sets.refetch()}>
            Retry
          </button>
        </p>
      </Field>
    );
  if (!results.length || !result) return null;
  const choose = (next: { result: number; group: string }) => {
    chosen.set(viewId, next);
    setPick(next);
  };
  const labels = resultLabels(results);
  const note = mismatchNote(result, group);
  return (
    <Field
      label="Markers"
      help={
        <>
          <p>
            Marker genes saved with the dataset by scanpy’s <code>rank_genes_groups</code>: choose the column they were
            computed for, then a group, to list its 50 best genes. Click a gene to colour the view by it.
          </p>
          <p>
            Genes that are not among the dataset’s genes (for example markers computed on <code>raw</code>) are left out.
            Score, log fold change (<code>logFC</code>) and adjusted p-value are scanpy’s.
          </p>
        </>
      }
    >
      <div className="markers" data-testid="markers">
        {results.length > 1 && (
          <Select
            label="Marker result"
            testId="marker-result"
            value={String(result.id)}
            onChange={(v) => {
              const r = results.find((x) => String(x.id) === v);
              if (r) choose({ result: r.id, group: r.groups[0] });
            }}
            groups={[
              {
                label: 'results',
                options: results.map((r, i) => ({ value: String(r.id), label: labels[i], hint: r.method ?? undefined })),
              },
            ]}
          />
        )}
        <Select
          label="Group"
          testId="marker-group"
          value={group}
          onChange={(v) => v && choose({ result: result.id, group: v })}
          groups={[{ label: `groups of ${result.groupby}`, options: result.groups.map((g) => ({ value: g, label: g })) }]}
        />
        {results.length === 1 && (
          <p className="muted small">
            for {labels[0]}
            {result.reference && result.reference !== 'rest' ? `, against ${result.reference}` : ''}
          </p>
        )}
        {note && (
          <p className="note-warn small" role="status" data-testid="marker-note">
            {note}
          </p>
        )}
        {list.error && <p className="error small">{String(list.error.message)}</p>}
        {list.data && (
          <>
            {list.data.genes.length > 0 && (
              <p className="marker-head muted small" aria-hidden="true">
                <span>gene</span>
                <span>score · logFC · adj. p</span>
              </p>
            )}
            <ol className="marker-list" data-testid="marker-list" aria-label={`Marker genes of ${group}`}>
              {list.data.genes.map((g) => (
                <li key={`${g.rank}:${g.name}`}>
                  <button
                    className={`marker-row${g.name === current ? ' on' : ''}`}
                    onClick={() => onPick(g.name)}
                    aria-pressed={g.name === current}
                    title={`Colour by ${g.label}`}
                  >
                    <span className="marker-rank" title="Rank in the result">
                      {g.rank}
                    </span>
                    <span className="marker-name">{g.label}</span>
                    <span className="marker-stats">
                      {(['scores', 'logfoldchanges', 'pvals_adj'] as const).map((f) =>
                        g.values[f] !== undefined && g.values[f] !== null ? (
                          <span key={f} title={STAT_NAMES[f]}>
                            <span className="sr-only">{STAT_NAMES[f]} </span>
                            {fmt[f](g.values[f]!)}
                          </span>
                        ) : null,
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
            {list.data.skipped > 0 && (
              <p className="muted small" data-testid="marker-skipped">
                {list.data.skipped} {list.data.skipped === 1 ? 'gene' : 'genes'} ranked above the last one listed{' '}
                {list.data.skipped === 1 ? 'is' : 'are'} not among this dataset’s genes and left out (their ranks are
                skipped).
              </p>
            )}
          </>
        )}
      </div>
    </Field>
  );
}
