// This app's settings: the viewer's language, colours and sounds, and what a browser-only app adds or changes: the
// table's speed, the data the browser keeps (with export and import in place of a folder), offline use, and the
// credits its parts ask for.
//
// It takes the place of Miai Riichi Viewer's desktop `pages/Settings.tsx` (CPAL-1.0, © 2026 nanomena), whose
// blocks for model lists, the data folder and program updates have no meaning in a browser.
import React from 'react';
import { HomeHeader, LANGUAGES, LANGUAGE_NAMES, chooseTheme, lazyComponent, readChosenTheme, type ThemeChoice, useLanguage, useStrings } from '@miai/ui';
import { strings } from '@viewer/i18n';
import { sizeText } from '@viewer/desktop';
import type { SoundHost } from '@viewer/sounds/host';
import { MiaiLogo } from '@viewer/MiaiLogo';
import { MODEL_RELEASE } from '../engine/engine';
import { choosePace, localweb, paceName, type PaceName } from '../host/install';
import { offlineKind, onOffline } from '../offline';
import { runPreflight, type CheckResult } from '../preflight';
import { localStrings, type LocalStrings } from '../strings';

declare const __APP_VERSION__: string;

const SoundSettings = lazyComponent(() => import('@viewer/pages/SoundSettings'));

function Row(props: { name: React.ReactNode; children: React.ReactNode }): JSX.Element {
  return (
    <div className="settings-row">
      <span>{props.name}</span>
      <span className="settings-value">{props.children}</span>
    </div>
  );
}

/** One row of the check before going offline: what was checked, and what it found. */
function checkText(l: LocalStrings, result: CheckResult): [string, string] {
  const { figures } = result;
  const failed = typeof figures.error === 'string' ? `${l.checkFailed}: ${figures.error}` : l.checkFailed;
  switch (result.key) {
    case 'window':
      return [l.checkWindow, result.state === 'pass' ? l.checkWindowPass : l.checkWindowFail];
    case 'files':
      if (figures.packaged) return [l.checkFiles, l.offlinePackaged];
      return [l.checkFiles, Number(figures.total) ? l.checkFilesValue(Number(figures.kept), Number(figures.total)) : l.checkFilesNone];
    case 'engine':
      return [l.checkEngine, result.state === 'pass' ? l.checkEngineValue(Number(figures.ms)) : failed];
    case 'storage':
      return [l.checkStorage, result.state === 'pass' ? l.checkStorageValue(Number(figures.games)) : failed];
    default:
      return [l.checkPersistence, result.state === 'pass' ? l.checkPersistencePass(Number(figures.megabytes)) : l.checkPersistenceWarn];
  }
}

const MARKS = { pass: '✓', fail: '✗', warn: '!' } as const;

interface Held {
  games: number;
  reviews: number;
  tables: number;
  library: number;
  reviewBytes: number;
}

export default function LocalSettings(props: { sounds: SoundHost; navigate: (path: string) => void }): JSX.Element {
  const t = useStrings(strings);
  const l = useStrings(localStrings);
  const { language, choose } = useLanguage();
  const [theme, setTheme] = React.useState<ThemeChoice>(() => readChosenTheme(document.cookie));
  const [pace, setPace] = React.useState<PaceName>(paceName);
  const [held, setHeld] = React.useState<Held | null>(null);
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const offline = React.useSyncExternalStore(onOffline, offlineKind);
  const [checks, setChecks] = React.useState<CheckResult[] | null>(null);
  const [checking, setChecking] = React.useState(false);
  async function preflight(): Promise<void> {
    setChecking(true);
    setChecks([]);
    try {
      await runPreflight(result => setChecks(old => [...(old ?? []), result]));
    } finally {
      setChecking(false);
    }
  }
  const ready = checks !== null && !checking && checks.every(check => check.state !== 'fail');

  const read = React.useCallback(async () => {
    const host = await localweb.hostReady;
    const [counts, usage] = await Promise.all([host.counts(), localweb.store.usage()]);
    setHeld({ ...counts, library: usage.library, reviewBytes: usage.reviews });
  }, []);
  React.useEffect(() => { void read().catch(() => undefined); }, [read]);

  async function run(work: () => Promise<string | void>): Promise<void> {
    setBusy(true);
    setNote('');
    try {
      setNote(await work() ?? '');
      await read();
    } catch (error) {
      setNote(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }
  const exportLibrary = () => run(async () => {
    const host = await localweb.hostReady;
    await localweb.download(`miai-library-${new Date().toISOString().slice(0, 10)}.json`, await host.exportLibrary());
  });
  const importGames = () => run(async () => {
    const files = await localweb.chooseFiles('.json,application/json');
    if (files === null) return;
    const texts = await Promise.all(files.map(async file => ({ name: file.name, text: await file.text() })));
    const result = await (await localweb.hostReady).importGames(texts);
    return l.imported(result.added, result.duplicates, result.failed.length);
  });
  const clearReviews = () => run(async () => { await localweb.store.clearReviews(); });
  const offlineText = offline === 'packaged' ? l.offlinePackaged : offline === 'ready' ? l.offlineReady
    : offline === 'unsupported' ? l.offlineUnsupported : l.offlinePartial;
  const size = (bytes: number | undefined) => (bytes === undefined ? '—' : sizeText(bytes));
  const count = (value: number | undefined) => (value === undefined ? '—' : String(value));

  return (
    <div className="page page-home page-settings">
      <nav className="markdown-back">
        <a href="/" onClick={e => { e.preventDefault(); props.navigate('/'); }}>← {t.brand}</a>
      </nav>
      <HomeHeader title={t.settings} />
      <section className="card-panel">
        <div className="field">
          <h2 className="home-block-title">{t.language}</h2>
          <div className="choices" role="group" aria-label={t.language}>
            {LANGUAGES.map(code => (
              <button type="button" key={code} lang={code} aria-pressed={code === language} onClick={() => choose(code)}>
                {LANGUAGE_NAMES[code]}
              </button>
            ))}
          </div>
        </div>
        <div className="field home-ruled">
          <h2 className="home-block-title">{t.theme}</h2>
          <div className="choices" role="group" aria-label={t.theme}>
            {(['day', 'night', 'system'] as const).map(each => (
              <button type="button" key={each} aria-pressed={theme === each} onClick={() => { chooseTheme(each); setTheme(each); }}>
                {each === 'day' ? t.themeDayName : each === 'night' ? t.themeNightName : t.themeSystemName}
              </button>
            ))}
          </div>
        </div>
        <div className="field home-ruled">
          <h2 className="home-block-title">{l.pace}</h2>
          <div className="choices" role="group" aria-label={l.pace}>
            {(['normal', 'fast', 'instant'] as const).map(each => (
              <button type="button" key={each} aria-pressed={pace === each} onClick={() => { setPace(each); void choosePace(each); }}>
                {each === 'normal' ? l.paceNormal : each === 'fast' ? l.paceFast : l.paceInstant}
              </button>
            ))}
          </div>
          <p className="home-block-hint">{l.paceHint}</p>
        </div>
        <div className="field home-ruled settings-sounds" role="group" aria-label={t.sounds}>
          <h2 className="home-block-title">{t.sounds}</h2>
          <SoundSettings host={props.sounds} />
        </div>
        <div className="field home-ruled">
          <h2 className="home-block-title">{l.data}</h2>
          <Row name={l.games}>{count(held?.games)} · {size(held?.library)}</Row>
          <Row name={l.reviews}>{count(held?.reviews)} · {size(held?.reviewBytes)}</Row>
          <Row name={l.tables}>{count(held?.tables)}</Row>
          <div className="settings-actions localweb-actions">
            <button type="button" className="secondary-button" disabled={busy} onClick={() => void exportLibrary()}>{l.exportLibrary}</button>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => void importGames()}>{l.importGames}</button>
            <button type="button" className="secondary-button" disabled={busy || !held?.reviews} onClick={() => void clearReviews()}>{l.clearReviews}</button>
          </div>
          <p className="home-block-hint" role="status">{note}</p>
        </div>
        <div className="field home-ruled">
          <h2 className="home-block-title">{l.engine}</h2>
          <Row name={l.engineModel}>Mikiri {MODEL_RELEASE}</Row>
          <Row name={l.engineWorkers}>{localweb.engine.parallel}</Row>
          <Row name={l.offline}>{offlineText}</Row>
        </div>
        <div className="field home-ruled">
          <h2 className="home-block-title">{l.preflight}</h2>
          <p className="home-block-hint">{l.preflightHint}</p>
          {(checks ?? []).map(check => {
            const [name, value] = checkText(l, check);
            return <Row key={check.key} name={<><span className="localweb-check" data-state={check.state}>{MARKS[check.state]}</span>{name}</>}>{value}</Row>;
          })}
          <div className="settings-actions localweb-actions">
            <button type="button" className="secondary-button" disabled={checking} onClick={() => void preflight()}>
              {checking ? l.preflightRunning : l.preflightRun}
            </button>
          </div>
          {checks !== null && !checking && (
            <p className="home-block-hint localweb-verdict" role="status" data-ready={ready}>{ready ? l.preflightReady : l.preflightNotReady}</p>
          )}
        </div>
        <div className="field">
          <h2 className="home-block-title">{l.about}</h2>
          <p className="home-block-hint">{l.aboutText}</p>
          <Row name={l.unofficial}>
            <a href="https://riichi.miai.moe/" target="_blank" rel="noopener noreferrer">{l.officialSite}</a>
          </Row>
          <Row name={l.interfaceBy}>
            <a href="https://riichi.miai.moe/" target="_blank" rel="noopener noreferrer">Miai Mahjong</a>
            {' · '}
            <a href="https://github.com/nanomena" target="_blank" rel="noopener noreferrer">@nanomena</a>
          </Row>
          <Row name={l.sourceNotes}>
            <a href="https://github.com/nanomena/mikiri" target="_blank" rel="noopener noreferrer">Mikiri</a>
            {' · '}
            <a href="https://github.com/smly/RiichiEnv" target="_blank" rel="noopener noreferrer">RiichiEnv</a>
          </Row>
          <Row name={l.modelLicense}>
            <a href={`${import.meta.env.BASE_URL}models/MODEL-LICENSE.txt`} target="_blank" rel="noopener noreferrer">Miai Model License 1.0</a>
            {' · '}
            <a href={`${import.meta.env.BASE_URL}NOTICE.txt`} target="_blank" rel="noopener noreferrer">NOTICE</a>
          </Row>
          <Row name={l.version}>{__APP_VERSION__}</Row>
          <MiaiLogo />
        </div>
      </section>
    </div>
  );
}
