// A kept game at an address of its own (`/log/<id>`): who played and how it ended, its record to download or copy,
// its rounds as tenhou.net/6 links, and the way to its review. The viewer's server answers this address with the
// rounds' links as text; here it is a page of the app, drawn from the browser's own library.
import React from 'react';
import { HomeHeader, useLanguage, useStrings } from '@miai/ui';
import { strings } from '@viewer/i18n';
import { libraryDate } from '@viewer/library';
import { openGame } from '@viewer/pages/Library';
import type { GameRecord } from '../host/storage';
import { localweb } from '../host/install';
import { localStrings } from '../strings';

const VIEWER = 'https://tenhou.net/6/#json=';
const WINDS = '東南西北';

/** A game as NAGA's custom analysis and the tenhou.net/6 viewer take it: a link per round, each carrying that round
 *  under the game's other fields. */
function roundLinks(log: GameRecord['log']): { label: string; href: string }[] {
  const { log: rounds, ...fields } = log;
  return rounds.map(round => {
    const [number, honba] = round[0] as number[];
    const line = JSON.stringify({ ...fields, log: [round] });
    return {
      label: `${WINDS[Math.floor(number / 4)]}${number % 4 + 1}局 ${honba}本場`,
      href: VIEWER + encodeURIComponent(line).replace(/%2C/g, ','),
    };
  });
}

export default function LogPage(props: { id: string; navigate: (path: string) => void }): JSX.Element {
  const t = useStrings(strings);
  const l = useStrings(localStrings);
  const { language } = useLanguage();
  const [game, setGame] = React.useState<GameRecord | null | undefined>(undefined);
  const [copied, setCopied] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    void localweb.hostReady.then(host => host.game(props.id)).then(read => { if (live) setGame(read); }, () => { if (live) setGame(null); });
    return () => { live = false; };
  }, [props.id]);
  const home = (event: React.MouseEvent) => { event.preventDefault(); props.navigate('/'); };

  let body: JSX.Element;
  if (game === undefined) {
    body = <p className="home-block-hint">{t.loading}</p>;
  } else if (game === null) {
    body = <p className="home-block-hint">{l.logMissing}</p>;
  } else {
    const order = game.scores === null ? [] : game.scores.map((_, seat) => seat).sort((a, b) => game.scores![b] - game.scores![a] || a - b);
    const download = async () => {
      const host = await localweb.hostReady;
      await localweb.download(`miai-${game.id}.json`, await host.exportGame(game.id));
    };
    const copy = async () => {
      const text = JSON.stringify(game.log);
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // No clipboard API (a page opened over plain http on the local network): the selection is copied instead.
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.append(area);
        area.select();
        document.execCommand('copy');
        area.remove();
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    };
    const remove = async () => {
      if (!window.confirm(l.logDeleteConfirm)) return;
      await (await localweb.hostReady).deleteGame(game.id);
      props.navigate('/library');
    };
    body = (
      <>
        <div className="field home-ruled">
          <div className="settings-row">
            <span>{l.logSaved}</span>
            <span className="settings-value">{libraryDate(language).format(new Date(game.savedAt))}</span>
          </div>
          {game.names.map((name, seat) => (
            <div className="settings-row" key={seat}>
              <span>
                <span className="choices-tag">{t.winds[seat]}</span>{' '}{name}
                {game.table?.seat === seat ? ' ★' : ''}
              </span>
              <span className="settings-value">
                {game.scores === null ? '—' : `${game.scores[seat]} · ${l.logPlace(order.indexOf(seat) + 1)}`}
              </span>
            </div>
          ))}
          <div className="settings-actions localweb-actions">
            <button type="button" className="primary-button" onClick={() => openGame(props.navigate, { id: game.id, savedAt: game.savedAt, names: game.names, scores: game.scores })}>{l.logReview}</button>
            <button type="button" className="secondary-button" onClick={() => void download()}>{l.logDownload}</button>
            <button type="button" className="secondary-button" onClick={() => void copy()}>{copied ? l.logCopied : l.logCopy}</button>
            <button type="button" className="secondary-button" onClick={() => void remove()}>{l.logDelete}</button>
          </div>
        </div>
        <div className="field">
          <h2 className="home-block-title">{l.logRounds}</h2>
          <p className="home-block-hint">{l.logRoundsHint}</p>
          <ol className="localweb-rounds">
            {roundLinks(game.log).map((round, index) => (
              <li key={index}><a href={round.href} target="_blank" rel="noopener noreferrer">{round.label}</a></li>
            ))}
          </ol>
        </div>
      </>
    );
  }
  return (
    <div className="page page-home page-settings">
      <nav className="markdown-back"><a href="/" onClick={home}>← {t.brand}</a></nav>
      <HomeHeader title={l.logTitle} />
      <section className="card-panel">{body}</section>
    </div>
  );
}
