// SPDX-License-Identifier: CPAL-1.0
//
// The Original Code is Miai Riichi Viewer (pages/Room.tsx). The Initial Developer of the Original Code is nanomena.
// Portions written by nanomena are Copyright (c) 2026 nanomena. This file is a Modification of that Original Code.
//
// The review room of this app: the viewer's own room, without the position editor, which this offline app does not
// have. Simulate and Take over play a hand on from its own kept wall (host/branch.ts).
//
// Adapted from Miai Riichi Viewer's `pages/Room.tsx` (CPAL-1.0, © 2026 nanomena): the same polling and the same
// view, with the branch actions' `edit` left out so that its button stands disabled, and a quicker poll (the review
// is made in this browser).
//
// The room also keeps positions and shows them (host/favorites.ts). The frame it stands at is kept from a button in
// the window's top corner. Opened on a kept position (`?pos=<id>`), it first asks: the table stands at the frame
// with the viewer's own covers on (its panels, the decision, the marks on the tiles: what was played there and what
// Miai makes of it) and cannot be stepped, until its player asks for the answer.
import React from 'react';
import { appLocation } from '../base';
import { CanvasFrame, useErrorText, usePlayerErrorText, useStrings } from '@miai/ui';
import type { CanvasLayout, PlayerErrorCode } from '@miai/ui';
import { getReview, unreachable } from '@viewer/api';
import { searchWithStep, stepInSearch } from '@viewer/review/place';
import { strings } from '@viewer/i18n';
import type { ReviewStatus } from '@viewer/review/review';
import { REVIEW_PORTRAIT } from '@viewer/review/roomLayout';
import { ReviewProgress } from '@viewer/review/ReviewProgress';
import { RoomShell, RoomView } from '@viewer/review/RoomView';
import type { BranchActions } from '@viewer/review/RoomView';
import { useTilesReady } from '@viewer/board/Tile';
import { useRequestCheck } from '@viewer/requestCheck';
import { useModelReviews } from '@viewer/review/models';
import { useSettle } from '@viewer/settle';
import type { MainReview } from '@viewer/review/models';
import type { Folder, Position } from '../host/favorites';
import { localweb } from '../host/install';
import { localStrings } from '../strings';
import { SavePosition, firstStep, shownAt, usePositionInAddress } from './positions';

const POLL_MS = 700;
const RETRY_MS = 3000;

/** A kept position as its room shows it: its folder, and the positions before and after it there. */
interface Opened {
  position: Position;
  folder: Folder | null;
  before: string | null;
  after: string | null;
}

export default function LocalRoom(props: { id: string; navigate: (path: string) => void }): JSX.Element {
  const t = useStrings(strings);
  const l = useStrings(localStrings);
  const errorText = useErrorText();
  const playerErrorText = usePlayerErrorText();
  const [status, setStatus] = React.useState<ReviewStatus | null>(null);
  const [error, setError] = React.useState<unknown>(null);
  const [offline, setOffline] = React.useState(false);
  const main: MainReview | null = status === null && error === null && !offline ? null
    : status?.status === 'done' ? { state: 'ready', review: status.review, external: status.reviewer === 'external' }
    : status?.status === 'failed' || error !== null ? { state: 'failed' } : { state: 'pending', progress: status };
  const check = useRequestCheck();
  const models = useModelReviews(props.id, main, { headers: check.headers, edit: null });
  const shownId = models?.current.id ?? props.id;
  const tilesReady = useTilesReady();
  const settle = useSettle();
  // Simulate and Take over open a page of their own (the viewer's Branch), which asks the host.
  const branching: BranchActions = {
    simulate: (at, belief) => `/r/${shownId}/simulate/${at}/${belief}`,
    takeOver: (at, belief) => `/r/${shownId}/take-over/${at}/${belief}`,
    original: id => props.navigate(`/r/${id}`),
  };

  React.useEffect(() => {
    let stopped = false;
    let timer = 0;
    async function poll(): Promise<void> {
      try {
        const next = await getReview(props.id);
        if (stopped) return;
        setOffline(false);
        setStatus(next);
        if (next.status === 'queued' || next.status === 'running') timer = window.setTimeout(poll, POLL_MS);
      } catch (e) {
        if (stopped) return;
        if (unreachable(e)) {
          setOffline(true);
          timer = window.setTimeout(poll, RETRY_MS);
        } else {
          setError(e);
        }
      }
    }
    void poll();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [props.id]);

  const home = () => props.navigate('/');
  // The step the room stands at: what its address names, then wherever its player goes.
  const [at, setAt] = React.useState<number | undefined>(() => stepInSearch(window.location.search));
  const keepStep = (step: number) => {
    setAt(step);
    settle.after(() => window.history.replaceState(window.history.state, '',
      `${appLocation.pathname}${searchWithStep(appLocation.search, step)}${appLocation.hash}`));
  };

  // A kept position the room was opened on, and whether its answer has been asked for.
  const pos = usePositionInAddress();
  const [opened, setOpened] = React.useState<Opened | null>(null);
  const [answered, setAnswered] = React.useState(false);
  React.useEffect(() => {
    let current = true;
    setOpened(null);
    setAnswered(false);
    if (pos === null) return undefined;
    setAt(stepInSearch(window.location.search));
    localweb.favorites.list().then(kept => {
      if (!current) return;
      const position = kept.positions.find(each => each.id === pos);
      // A position that is gone (removed in another tab): the room is a review's like any other.
      if (position === undefined) {
        setAnswered(true);
        return;
      }
      const beside = kept.positions.filter(each => each.folder === position.folder);
      const place = beside.indexOf(position);
      setOpened({
        position, folder: kept.folders.find(each => each.id === position.folder) ?? null,
        before: beside[place - 1]?.id ?? null, after: beside[place + 1]?.id ?? null,
      });
    }, () => { if (current) setAnswered(true); });
    return () => { current = false; };
  }, [pos]);
  const asking = pos !== null && !answered;
  // While it asks, the room is not stepped: by the mouse and by touch it is under a veil, and its keys are kept
  // from it here.
  React.useEffect(() => {
    if (!asking) return undefined;
    document.documentElement.dataset.lwAsking = '';
    const keep = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest('.localweb-asking') !== null) return;
      if (event.key === 'Tab') return;
      event.stopPropagation();
    };
    window.addEventListener('keydown', keep, true);
    return () => {
      delete document.documentElement.dataset.lwAsking;
      window.removeEventListener('keydown', keep, true);
    };
  }, [asking]);
  const goTo = (id: string | null) => {
    if (id !== null) void localweb.favorites.open(id).then(props.navigate, error => console.error('The position could not be opened.', error));
  };

  // Keeping the frame the room stands at.
  const [saving, setSaving] = React.useState(false);
  const [saved, setSaved] = React.useState<Position | null>(null);
  const ready = models !== null && tilesReady;
  const review = ready ? models.current.review : null;
  const keepable = review !== null && !review.branch && !asking;
  const standing = review === null ? 0 : at ?? firstStep(review);
  const connected = !offline;
  const back = <button type="button" className="action-btn" onClick={home}>{t.backHome}</button>;
  function body(layout: CanvasLayout): JSX.Element {
    if (models !== null && tilesReady) {
      // A position waits for its record before it is drawn: it opens at its own step, covered.
      if (asking && opened === null) return <RoomShell onHome={home} connected={connected} message={t.loading} />;
      return <RoomView key={`${pos ?? ''}:${asking ? 'asked' : 'shown'}`} layout={layout} initialHover={null} models={models}
        initialStep={asking && opened !== null ? opened.position.step : at ?? stepInSearch(window.location.search)}
        initialAnalysis={asking ? false : undefined} initialOdds={asking ? false : undefined}
        onStep={keepStep} onHome={home} branching={branching} />;
    } else if (models !== null) {
      return <RoomShell onHome={home} connected={connected} message={t.loading} />;
    } else if (error !== null) {
      return <RoomShell onHome={home} connected={connected} message={errorText(error)} detail={back} />;
    } else if (status?.status === 'failed') {
      return <RoomShell onHome={home} connected={connected} message={playerErrorText(status.error as PlayerErrorCode)} detail={back} />;
    } else if (status?.status === 'queued' || status?.status === 'running') {
      const message = status.status === 'queued' ? t.queued(status.ahead) : t.running;
      return <RoomShell onHome={home} connected={connected} message={message}
        detail={<ReviewProgress key={`${status.id}:${status.status}`} elapsed={status.elapsed} estimate={status.estimate}
          waiting={status.status === 'queued'} label={message} />} />;
    }
    return <RoomShell onHome={home} connected={connected} message={t.loading} />;
  }
  return (
    <>
      <CanvasFrame portrait={REVIEW_PORTRAIT}>{body}</CanvasFrame>
      <div className="review-check">{check.slot}</div>
      {asking && ready && opened !== null && (
        <div className="localweb-asking">
          <div className="localweb-asking-card">
            <p className="localweb-asking-name">{opened.folder === null ? opened.position.name : `${opened.folder.name} · ${opened.position.name}`}</p>
            <p className="localweb-asking-question">{l.favoritesQuestion}</p>
            <button type="button" className="primary-button" onClick={() => setAnswered(true)}>{l.favoritesAnswer}</button>
            <div className="localweb-asking-beside">
              <button type="button" className="secondary-button" disabled={opened.before === null} onClick={() => goTo(opened.before)}>{l.favoritesBefore}</button>
              <button type="button" className="secondary-button" disabled={opened.after === null} onClick={() => goTo(opened.after)}>{l.favoritesAfter}</button>
            </div>
            <button type="button" className="localweb-resume-later" onClick={() => props.navigate('/favorites')}>{l.favoritesBack}</button>
          </div>
        </div>
      )}
      {!asking && ready && (
        <div className="localweb-room-corner">
          {opened !== null && (
            <>
              <button type="button" className="localweb-corner-name" onClick={() => props.navigate('/favorites')}>★ {opened.position.name}</button>
              <button type="button" aria-label={l.favoritesBefore} title={l.favoritesBefore} disabled={opened.before === null} onClick={() => goTo(opened.before)}>‹</button>
              <button type="button" aria-label={l.favoritesAfter} title={l.favoritesAfter} disabled={opened.after === null} onClick={() => goTo(opened.after)}>›</button>
            </>
          )}
          {keepable && (
            <button type="button" onClick={() => { setSaved(null); setSaving(true); }}>{saved !== null && saved.step === standing ? l.favoritesKept : l.favoritesKeep}</button>
          )}
        </div>
      )}
      {saving && review !== null && (
        <SavePosition review={shownId} step={standing} shown={shownAt(review, standing)}
          onClose={kept => { setSaving(false); if (kept !== null) setSaved(kept); }} />
      )}
    </>
  );
}
