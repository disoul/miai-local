// The player's saved positions, at an address of their own (`/favorites`): the folders, and in the one chosen its
// positions, each to open (the room then asks what to play there), rename, move to another folder, or remove.
import React from 'react';
import { HomeHeader, useStrings } from '@miai/ui';
import { strings } from '@viewer/i18n';
import type { Favorites, Folder, Position } from '../host/favorites';
import { localweb } from '../host/install';
import { localStrings } from '../strings';
import { HandTiles, useRoundText } from './positions';

/** A name being typed in place of one shown: a folder's, a position's, or a new folder's. */
interface Naming {
  of: 'folder' | 'position' | 'new';
  id: string;
  text: string;
}

export default function FavoritesPage(props: { navigate: (path: string) => void }): JSX.Element {
  const t = useStrings(strings);
  const l = useStrings(localStrings);
  const roundText = useRoundText();
  const [kept, setKept] = React.useState<Favorites | null>(null);
  const [chosen, setChosen] = React.useState<string | null>(null);
  const [naming, setNaming] = React.useState<Naming | null>(null);
  // Removing takes two taps: what is removed is not kept anywhere else.
  const [sure, setSure] = React.useState<string | null>(null);
  const [failure, setFailure] = React.useState<string | null>(null);
  const read = React.useCallback(async () => setKept(await localweb.favorites.list()), []);
  React.useEffect(() => { void read().catch(() => setKept({ folders: [], positions: [] })); }, [read]);

  const folders = kept?.folders ?? [];
  const folder: Folder | null = folders.find(each => each.id === chosen) ?? folders[0] ?? null;
  const positions: Position[] = folder === null || kept === null ? [] : kept.positions.filter(each => each.folder === folder.id);
  const count = (id: string) => (kept?.positions ?? []).filter(each => each.folder === id).length;
  /** Do one change, then read what is kept again. */
  const change = (work: () => Promise<unknown>) => {
    setFailure(null);
    setSure(null);
    setNaming(null);
    void work().then(read, error => setFailure(error instanceof Error ? error.message : String(error)));
  };
  const named = () => {
    if (naming === null) return;
    const text = naming.text.trim();
    if (!text) {
      setNaming(null);
      return;
    }
    if (naming.of === 'new') change(async () => setChosen((await localweb.favorites.createFolder(text)).id));
    else if (naming.of === 'folder') change(() => localweb.favorites.renameFolder(naming.id, text));
    else change(() => localweb.favorites.rename(naming.id, text));
  };
  const nameField = (
    <form className="localweb-naming" onSubmit={event => { event.preventDefault(); named(); }}>
      <input type="text" autoFocus maxLength={40} value={naming?.text ?? ''} onChange={event => naming !== null && setNaming({ ...naming, text: event.target.value })} />
      <button type="submit" className="secondary-button">{l.favoritesDone}</button>
      <button type="button" className="secondary-button" onClick={() => setNaming(null)}>{l.favoritesCancel}</button>
    </form>
  );
  const open = (id: string) => {
    setFailure(null);
    void localweb.favorites.open(id).then(props.navigate, error => setFailure(error instanceof Error ? error.message : String(error)));
  };
  const home = (event: React.MouseEvent) => { event.preventDefault(); props.navigate('/'); };

  return (
    <div className="page page-home page-settings localweb-favorites">
      <nav className="markdown-back"><a href="/" onClick={home}>← {t.brand}</a></nav>
      <HomeHeader title={l.favorites} />
      <section className="card-panel">
        {kept === null ? <p className="home-block-hint">{t.loading}</p> : (
          <>
            <div className="field">
              <div className="choices localweb-folders" role="group" aria-label={l.favoritesFolder}>
                {folders.map(each => (
                  <button type="button" key={each.id} aria-pressed={folder?.id === each.id} onClick={() => { setChosen(each.id); setSure(null); setNaming(null); }}>
                    {each.name}<span className="choices-tag">{count(each.id)}</span>
                  </button>
                ))}
                <button type="button" onClick={() => setNaming({ of: 'new', id: '', text: '' })}>{l.favoritesNewFolder}</button>
              </div>
              {naming?.of === 'new' && nameField}
            </div>
            {folder === null ? <p className="home-block-hint">{l.favoritesEmpty}</p> : (
              <>
                <div className="field localweb-folder-head">
                  {naming?.of === 'folder' ? nameField : (
                    <>
                      <h2 className="home-block-title">{folder.name}</h2>
                      <button type="button" className="secondary-button" onClick={() => setNaming({ of: 'folder', id: folder.id, text: folder.name })}>{l.favoritesRename}</button>
                      <button type="button" className="secondary-button" data-sure={sure === folder.id || undefined}
                        onClick={() => (sure === folder.id ? change(() => localweb.favorites.deleteFolder(folder.id)) : setSure(folder.id))}>
                        {sure === folder.id ? l.favoritesRemoveFolderSure(positions.length) : l.favoritesRemoveFolder}
                      </button>
                    </>
                  )}
                </div>
                {positions.length === 0 && <p className="home-block-hint">{l.favoritesEmptyFolder}</p>}
                <ul className="localweb-positions">
                  {positions.map(position => (
                    <li key={position.id}>
                      {naming?.of === 'position' && naming.id === position.id ? nameField : (
                        <button type="button" className="localweb-position-open" onClick={() => open(position.id)}>
                          <span className="localweb-position-name">{position.name}</span>
                          <span className="localweb-position-round">{roundText(position.shown)}</span>
                          <HandTiles shown={position.shown} />
                        </button>
                      )}
                      <div className="localweb-position-actions">
                        <button type="button" className="secondary-button" onClick={() => setNaming({ of: 'position', id: position.id, text: position.name })}>{l.favoritesRename}</button>
                        {folders.length > 1 && (
                          <select aria-label={l.favoritesMove} value="" onChange={event => { const to = event.target.value; if (to) change(() => localweb.favorites.move(position.id, to)); }}>
                            <option value="">{l.favoritesMove}</option>
                            {folders.filter(each => each.id !== folder.id).map(each => <option key={each.id} value={each.id}>{each.name}</option>)}
                          </select>
                        )}
                        <button type="button" className="secondary-button" data-sure={sure === position.id || undefined}
                          onClick={() => (sure === position.id ? change(() => localweb.favorites.remove(position.id)) : setSure(position.id))}>
                          {sure === position.id ? l.favoritesRemoveSure : l.favoritesRemove}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {failure !== null && <p className="localweb-save-failure" role="alert">{failure}</p>}
          </>
        )}
      </section>
    </div>
  );
}
