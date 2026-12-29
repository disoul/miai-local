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

const POLL_MS = 700;
const RETRY_MS = 3000;

export default function LocalRoom(props: { id: string; navigate: (path: string) => void }): JSX.Element {
  const t = useStrings(strings);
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
  const keepStep = (step: number) => settle.after(() => window.history.replaceState(window.history.state, '',
    `${appLocation.pathname}${searchWithStep(appLocation.search, step)}${appLocation.hash}`));
  const connected = !offline;
  const back = <button type="button" className="action-btn" onClick={home}>{t.backHome}</button>;
  function body(layout: CanvasLayout): JSX.Element {
    if (models !== null && tilesReady) {
      return <RoomView layout={layout} initialHover={null} models={models} initialStep={stepInSearch(window.location.search)} onStep={keepStep} onHome={home} branching={branching} />;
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
  return <><CanvasFrame portrait={REVIEW_PORTRAIT}>{body}</CanvasFrame><div className="review-check">{check.slot}</div></>;
}
