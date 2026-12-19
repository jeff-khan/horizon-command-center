import { useState } from "react";
import { formatMinutes, type MoveProposal, type Unplaced } from "@horizon/core";
import { useStore } from "../lib/store.js";
import { toast } from "./Toast.js";

const when = (ms: number | null) =>
  ms == null ? "not scheduled" : new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }).format(ms);

/**
 * Shows proposed start-time changes. Nothing is changed until the user approves;
 * deadlines are never part of a proposal.
 */
export function ProposalReview({ title, intro, moves, unplaced, onDone }: { title: string; intro?: string; moves: MoveProposal[]; unplaced: Unplaced[]; onDone: () => void }) {
  const store = useStore();
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const chosen = moves.filter((m) => !skip.has(m.taskId));
  async function apply() {
    const undo = await store.applyMoves(chosen.map((m) => ({ taskId: m.taskId, toStart: m.toStart })));
    toast(`Planned ${chosen.length} ${chosen.length === 1 ? "task" : "tasks"}. Deadlines unchanged.`, { label: "Undo", run: () => void store.applyMoves(undo) });
    onDone();
  }
  return (
    <section className="card proposal" aria-label={title}>
      <h2 className="h3">{title}</h2>
      {intro && <p className="muted">{intro}</p>}
      {moves.length === 0 && unplaced.length === 0 && <p className="muted">Nothing to change.</p>}
      {moves.length > 0 && (
        <ul className="proposal__list">
          {moves.map((m) => (
            <li key={m.taskId}>
              <label>
                <input type="checkbox" checked={!skip.has(m.taskId)} onChange={(e) => setSkip((s) => { const n = new Set(s); if (e.target.checked) n.delete(m.taskId); else n.add(m.taskId); return n; })} />
                <span className="proposal__title">{m.title}</span>
                <span className="proposal__when">{m.fromStart != null ? <><s>{when(m.fromStart)}</s> → </> : null}<b>{when(m.toStart)}</b> · {formatMinutes(m.minutes)}</span>
                <span className="proposal__why">{m.reason}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {unplaced.length > 0 && (
        <>
          <h3 className="h4">Doesn't fit</h3>
          <ul className="proposal__list proposal__list--bad">
            {unplaced.map((u) => <li key={u.taskId}><span className="proposal__title">{u.title}</span> <span className="proposal__why">{u.reason}</span></li>)}
          </ul>
        </>
      )}
      <div className="row-btns">
        {moves.length > 0 && <button className="btn btn--primary" disabled={chosen.length === 0} onClick={() => void apply()}>Apply {chosen.length} {chosen.length === 1 ? "change" : "changes"}</button>}
        <button className="btn btn--ghost" onClick={onDone}>{moves.length ? "Not now" : "Close"}</button>
      </div>
    </section>
  );
}
