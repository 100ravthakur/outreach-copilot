import { useEffect, useMemo, useState } from 'react';
import * as L from '../lib/logic.js';
import * as ai from '../lib/ai.js';
import * as actions from '../actions.js';
import { fmtDateTime } from './ui.jsx';

/**
 * AI research for one contact: search the web for their company, or paste text
 * from LinkedIn / a website. Facts are shown for review; only ticked ones go into the notes.
 * onUseForEmail(): optional, called after notes are saved so the card can rewrite its draft.
 */
export default function ResearchPanel({ contact, store, onUseForEmail }) {
  const { settings, contacts, reload } = store;
  const research = useMemo(() => L.companyResearchFor(contact, contacts, new Date()) || contact.research || null, [contact, contacts]);
  const [picked, setPicked] = useState(() => new Set());
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasted, setPasted] = useState('');

  const factKey = (f) => `${f.text}|${f.source?.url || ''}`;
  // New research: tick every fact that has a source (or came from pasted text); the rest are for the user to judge.
  useEffect(() => {
    setPicked(new Set((research?.facts || []).filter((f) => f.source || research.mode === 'paste').map(factKey)));
  }, [research?.at]); // eslint-disable-line react-hooks/exhaustive-deps

  const canWeb = ai.canWebResearch(settings);
  const hasAi = ai.providerOf(settings) !== 'templates';
  const company = (contact.company || '').trim();

  const go = async (label, fn) => {
    setBusy(label); setError(''); setInfo('');
    try {
      const r = await fn();
      if (r?.ok === false) setError(r.reason);
      return r;
    } catch (e) {
      setError(e?.message || 'Research failed.');
      return null;
    } finally {
      setBusy('');
      await reload();
    }
  };

  const searchWeb = () => go('web', () => actions.researchWeb(contact.id));
  const clips = contact.clips || [];
  const fromClip = (clip) => go(`clip-${clip.id}`, () => actions.researchClip(contact.id, clip.id));
  const dropClip = (clip) => go(`drop-${clip.id}`, () => actions.removeClip(contact.id, clip.id));

  const fromPaste = async () => {
    const r = await go('paste', () => actions.researchPaste(contact.id, pasted));
    if (r?.ok) {
      setPasted(''); setPasteOpen(false);
      if (r.truncated) setInfo(`Only the first ${ai.PASTE_LIMIT.toLocaleString()} characters were used.`);
    }
  };
  const chosen = (research?.facts || []).filter((f) => picked.has(factKey(f)));
  const addToNotes = async (thenWrite) => {
    const r = await go('notes', () => actions.addFactsToNotes(contact.id, chosen));
    if (r?.ok) {
      setInfo(r.unchanged ? 'Those facts are already in the notes.' : `${chosen.length} fact${chosen.length === 1 ? '' : 's'} added to the research notes.`);
      if (thenWrite && onUseForEmail) onUseForEmail();
    }
  };
  const toggle = (f) => setPicked((prev) => { const n = new Set(prev); const k = factKey(f); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  return (
    <div className="research">
      <div className="actions">
        <button type="button" className="btn primary" disabled={!!busy || !canWeb || !company} onClick={searchWeb}
          title={!canWeb ? 'Needs OpenAI, Google Gemini (free) or Claude in Settings' : !company ? 'Add the company name first' : ''}>
          {busy === 'web' ? 'Searching the web…' : `Search the web for ${company || 'the company'}`}
        </button>
        <button type="button" className="btn" disabled={!!busy || !hasAi} aria-expanded={pasteOpen} onClick={() => setPasteOpen((v) => !v)}>
          Paste from LinkedIn or a website
        </button>
      </div>
      {!hasAi && <p className="muted">Research needs an AI provider. In <a href="#settings">Settings</a>, choose Google Gemini (free) and add a key.</p>}
      {hasAi && !canWeb && <p className="muted">Your provider cannot search the web. Pasting text works; for web search choose OpenAI, Gemini or Claude in <a href="#settings">Settings</a>.</p>}

      {pasteOpen && (
        <div className="paste">
          <label className="field-label" htmlFor={`paste-${contact.id}`}>Paste a LinkedIn post, a profile, a job ad or a careers page</label>
          <textarea id={`paste-${contact.id}`} rows={6} value={pasted} onChange={(e) => setPasted(e.target.value)}
            placeholder="On LinkedIn, select the text of the post or profile, copy it, and paste it here." />
          <div className="actions">
            <button type="button" className="btn primary" disabled={!!busy || pasted.trim().length < 20} onClick={fromPaste}>
              {busy === 'paste' ? 'Reading…' : 'Pull out the facts'}
            </button>
            <button type="button" className="btn quiet" onClick={() => { setPasteOpen(false); setPasted(''); }}>Cancel</button>
          </div>
        </div>
      )}

      {clips.length > 0 && (
        <div className="clips">
          <p className="field-label">Pages clipped with the browser extension</p>
          <ul>
            {clips.map((clip) => (
              <li key={clip.id} className={clip.used ? 'used' : ''}>
                <div className="clip-what">
                  <a href={clip.url} target="_blank" rel="noopener noreferrer">{clip.title || L.sourceDomain(clip.url)}</a>
                  <span className="muted">{L.sourceDomain(clip.url)} · {fmtDateTime(clip.at)}{clip.used ? ' · facts pulled out' : ''}</span>
                </div>
                <div className="actions tight">
                  {hasAi && <button type="button" className={`btn small ${clip.used ? '' : 'primary'}`} disabled={!!busy} onClick={() => fromClip(clip)}>{busy === `clip-${clip.id}` ? 'Reading…' : clip.used ? 'Read again' : 'Pull out the facts'}</button>}
                  <button type="button" className="btn small quiet" disabled={!!busy} onClick={() => dropClip(clip)}>Remove</button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && <p className="notice bad" role="alert">{error}</p>}
      {info && <p className="notice good" role="status">{info}</p>}

      {research && (
        <div className="research-result">
          <p className="muted">
            {research.mode === 'paste' ? 'From text you pasted' : 'From a web search'} · {fmtDateTime(research.at)}
            {research.sharedFrom ? ` · found while researching ${research.sharedFrom} at the same company` : ''}
          </p>
          {research.summary && <p>{research.summary}</p>}
          {research.opportunity && <p className="notice good"><strong>Opportunity:</strong> {research.opportunity}</p>}
          {research.facts?.length ? (
            <ul className="facts">
              {research.facts.map((f) => (
                <li key={factKey(f)}>
                  <label>
                    <input type="checkbox" checked={picked.has(factKey(f))} onChange={() => toggle(f)} />
                    <span>
                      <span className="pill">{L.FACT_KINDS[f.kind] || 'Other'}</span>{' '}
                      {f.text}{f.date ? ` (${f.date})` : ''}
                      {f.source
                        ? <> · <a href={f.source.url} target="_blank" rel="noopener noreferrer">{L.sourceDomain(f.source.url) || 'source'}</a></>
                        : research.mode === 'web' && <span className="muted"> · no source given, check it</span>}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          ) : <p className="muted">Nothing useful was found. That is normal for smaller companies; try pasting a LinkedIn post instead.</p>}

          {research.facts?.length > 0 && (
            <div className="actions">
              {onUseForEmail && (
                <button type="button" className="btn good" disabled={!!busy || !chosen.length} onClick={() => addToNotes(true)}>
                  Add to notes and write the email
                </button>
              )}
              <button type="button" className="btn" disabled={!!busy || !chosen.length} onClick={() => addToNotes(false)}>
                Add {chosen.length || ''} to research notes
              </button>
            </div>
          )}

          {research.sources?.length > 0 && (
            <details className="sources">
              <summary>Pages the search used ({research.sources.length})</summary>
              <ul>{research.sources.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noopener noreferrer">{s.title || L.sourceDomain(s.url)}</a></li>)}</ul>
            </details>
          )}
          {research.searchHtml && (
            <iframe className="search-chips" title="Google search suggestions" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={research.searchHtml} />
          )}
          <p className="muted">The AI can be wrong. Open the source before you rely on a fact.</p>
        </div>
      )}
    </div>
  );
}
