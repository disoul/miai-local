// The app's home page: the viewer's own, and over it the way back to a table that was left in the middle of its game.
//
// Every step of a table is written down as it is played, so a table can be left at any moment (the app closed, the
// phone put away) and gone back to. Opened again on its home page, the app asks first: go on with that game, or give
// it up. Turned down for the moment, the offer stays in a corner of the page.
import React from 'react';
import { createPortal } from 'react-dom';
import { useLanguage, useStrings } from '@miai/ui';
import Home from '@viewer/pages/Home';
import { strings } from '@viewer/i18n';
import { appLocation } from '../base';
import type { Unfinished } from '../host/host';
import { localweb } from '../host/install';
import { localStrings } from '../strings';

// Asked once, of a player who opens the app: one who walks from a table to the home page by the toolbar has just
// chosen to leave it, and finds the offer in the corner.
let greet = appLocation.pathname === '/' || appLocation.pathname === '/play';

/** How long ago, in the page's language: minutes, then hours, then days. */
function ago(seconds: number, language: string): string {
  const format = new Intl.RelativeTimeFormat(language, { numeric: 'always' });
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return format.format(-minutes, 'minute');
  const hours = Math.round(minutes / 60);
  return hours < 48 ? format.format(-hours, 'hour') : format.format(-Math.round(hours / 24), 'day');
}

export default function LocalHome(props: { navigate: (path: string) => void; tab: 'play' | 'review' }): JSX.Element {
  const t = useStrings(strings);
  const l = useStrings(localStrings);
  const { language } = useLanguage();
  const [table, setTable] = React.useState<Unfinished | null>(null);
  const [asking, setAsking] = React.useState(false);
  // Giving a game up takes two taps: there is no record of it to bring back.
  const [sure, setSure] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    let current = true;
    localweb.unfinished().then(found => {
      const first = greet;
      greet = false;
      if (!current || found === null) return;
      setTable(found);
      setAsking(first);
    }, () => undefined);
    return () => { current = false; };
  }, []);

  // The way to the saved positions stands in the page's heading, beside its title: a place of this app's own, put
  // after what the viewer's home page draws there.
  const [heading, setHeading] = React.useState<HTMLElement | null>(null);
  React.useEffect(() => {
    const place = document.querySelector('.page-home .riichi-home-heading');
    if (place === null) return undefined;
    const slot = document.createElement('div');
    slot.className = 'localweb-home-links';
    place.append(slot);
    setHeading(slot);
    return () => { slot.remove(); setHeading(null); };
  }, []);

  const goOn = () => { if (table !== null) props.navigate(localweb.resume(table)); };
  const giveUp = () => {
    if (table === null || busy) return;
    if (!sure) {
      setSure(true);
      return;
    }
    setBusy(true);
    localweb.abandon(table).catch(error => console.error('The table could not be closed.', error)).finally(() => {
      setBusy(false);
      setTable(null);
      setAsking(false);
    });
  };
  const later = () => { setAsking(false); setSure(false); };

  return (
    <>
      <Home {...props} />
      {heading !== null && createPortal(
        <a className="secondary-button" href="/favorites" onClick={event => { event.preventDefault(); props.navigate('/favorites'); }}>★ {l.favorites}</a>,
        heading,
      )}
      {table !== null && !asking && (
        <button type="button" className="localweb-resume-pill secondary-button" onClick={() => setAsking(true)}>{l.resumePill}</button>
      )}
      {table !== null && asking && (
        <div className="localweb-resume" role="dialog" aria-modal="true" aria-labelledby="localweb-resume-title">
          <div className="localweb-resume-card">
            <h2 id="localweb-resume-title">{l.resumeTitle}</h2>
            <p>
              {[
                table.length === 'single' ? t.singleHand : table.length === 'east' ? t.eastOnly : t.hanchan,
                l.resumeOpponent(`Miai ${table.bot}`),
                l.resumeHands(table.hands),
                ago(Date.now() / 1000 - table.updated, language),
              ].join(' · ')}
            </p>
            <button type="button" className="primary-button" onClick={goOn}>{l.resumeContinue}</button>
            <button type="button" className="secondary-button" data-sure={sure || undefined} disabled={busy} onClick={giveUp}>{sure ? l.resumeAbandonSure : l.resumeAbandon}</button>
            <button type="button" className="localweb-resume-later" onClick={later}>{l.resumeLater}</button>
          </div>
        </div>
      )}
    </>
  );
}
