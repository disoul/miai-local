// What the pages that keep, list and show saved positions share (host/favorites.ts): reading the position a page was
// opened on from its address, what a list shows of one, and the small window that keeps one.
import React from 'react';
import { useStrings } from '@miai/ui';
import { replay } from '@viewer/board/replay';
import { Tile } from '@viewer/board/Tile';
import { sortTiles } from '@viewer/board/tiles';
import { strings } from '@viewer/i18n';
import type { Review } from '@viewer/review/review';
import { appLocation } from '../base';
import { nextName, type Favorites, type Position, type PositionShown } from '../host/favorites';
import { localweb } from '../host/install';
import { localStrings } from '../strings';

const WINDS = ['E', 'S', 'W', 'N'];

/** The saved position the page's address names (`?pos=<id>`), followed as the app moves between addresses. */
export function usePositionInAddress(): string | null {
  const read = () => new URLSearchParams(appLocation.search).get('pos');
  const [id, setId] = React.useState(read);
  React.useEffect(() => {
    const follow = () => setId(read());
    window.addEventListener('popstate', follow);
    return () => window.removeEventListener('popstate', follow);
  }, []);
  return id;
}

/** The step a review's room opens on when its address names none: the deal of its first hand. */
export function firstStep(review: Review): number {
  return replay(review.events).hands[0]?.start ?? 0;
}

/** What a list shows of a review's frame: its round, and the tiles the reviewed seat holds there. */
export function shownAt(review: Review, step: number): PositionShown {
  const { steps } = replay(review.events);
  const state = steps[Math.min(Math.max(step, 0), steps.length - 1)];
  return {
    bakaze: state.bakaze, kyoku: state.kyoku, honba: state.honba,
    hand: sortTiles(state.hands[review.seat] ?? []), drawn: state.drawn[review.seat] ?? null,
  };
}

/** A position's round in words: East 2, 1 honba. */
export function useRoundText(): (shown: PositionShown) => string {
  const t = useStrings(strings);
  return shown => `${t.round(Math.max(0, WINDS.indexOf(shown.bakaze)), shown.kyoku)}${shown.honba ? t.honba(shown.honba) : ''}`;
}

/** The hand a position's seat holds, small: its concealed tiles in order, the one just drawn apart. */
export function HandTiles(props: { shown: PositionShown }): JSX.Element {
  return (
    <span className="localweb-hand">
      {props.shown.hand.map((name, index) => <Tile key={index} name={name} size="cm" />)}
      {props.shown.drawn !== null && <span className="localweb-hand-drawn"><Tile name={props.shown.drawn} size="cm" /></span>}
    </span>
  );
}

const NEW_FOLDER = '+';

/** The window that keeps a frame of a review as a position: which folder (one of the player's, or a new one), and
 *  under what name (the folder's next number unless one is typed). */
export function SavePosition(props: { review: string; step: number; shown: PositionShown; onClose: (saved: Position | null) => void }): JSX.Element {
  const l = useStrings(localStrings);
  const roundText = useRoundText();
  const [kept, setKept] = React.useState<Favorites | null>(null);
  const [folder, setFolder] = React.useState<string>(NEW_FOLDER);
  const [folderName, setFolderName] = React.useState('');
  const [name, setName] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);
  React.useEffect(() => {
    let current = true;
    localweb.favorites.list().then(list => {
      if (!current) return;
      setKept(list);
      // The folder last kept to, or the only one; a player with none starts with a new one.
      const last = list.positions[list.positions.length - 1]?.folder;
      setFolder(list.folders.find(each => each.id === last)?.id ?? list.folders[0]?.id ?? NEW_FOLDER);
    }, () => { if (current) setKept({ folders: [], positions: [] }); });
    return () => { current = false; };
  }, []);
  const number = kept === null || folder === NEW_FOLDER ? '1' : nextName(kept.positions, folder);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const into = folder === NEW_FOLDER ? (await localweb.favorites.createFolder(folderName.trim() || l.favoritesFirstFolder)).id : folder;
      props.onClose(await localweb.favorites.save({ folder: into, name, review: props.review, step: props.step, shown: props.shown }));
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  };
  return (
    <div className="localweb-resume" role="dialog" aria-modal="true" aria-labelledby="localweb-save-title">
      <form className="localweb-resume-card localweb-save" onSubmit={event => { event.preventDefault(); void save(); }}>
        <h2 id="localweb-save-title">{l.favoritesSaveTitle}</h2>
        <p>{roundText(props.shown)}</p>
        <div className="localweb-save-hand"><HandTiles shown={props.shown} /></div>
        <label className="field">
          <span>{l.favoritesFolder}</span>
          <select value={folder} onChange={event => setFolder(event.target.value)}>
            {(kept?.folders ?? []).map(each => <option key={each.id} value={each.id}>{each.name}</option>)}
            <option value={NEW_FOLDER}>{l.favoritesNewFolder}</option>
          </select>
        </label>
        {folder === NEW_FOLDER && (
          <label className="field">
            <span>{l.favoritesFolderName}</span>
            <input type="text" value={folderName} maxLength={40} placeholder={l.favoritesFirstFolder} onChange={event => setFolderName(event.target.value)} />
          </label>
        )}
        <label className="field">
          <span>{l.favoritesName}</span>
          <input type="text" value={name} maxLength={40} placeholder={number} onChange={event => setName(event.target.value)} />
        </label>
        {failure !== null && <p className="localweb-save-failure" role="alert">{failure}</p>}
        <button type="submit" className="primary-button" disabled={busy || kept === null}>{l.favoritesSave}</button>
        <button type="button" className="localweb-resume-later" onClick={() => props.onClose(null)}>{l.favoritesCancel}</button>
      </form>
    </div>
  );
}
