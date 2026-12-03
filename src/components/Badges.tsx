import { certStatus, spanLevel, type Level, type Tally } from '../lib/alerts';
import type { Person } from '../lib/types';
import { useT } from '../store';
import { Icon } from './Icon';

/** Estado siempre con icono + texto (nunca solo color). */
export function St({ level, children }: { level: Level; children: React.ReactNode }) {
  return (
    <span className={'st ' + level}>
      <Icon name={level === 'ok' ? 'ok' : level === 'warn' ? 'warn' : 'crit'} size={18} />
      <span>{children}</span>
    </span>
  );
}

export function AlertTally({ tally }: { tally?: Tally }) {
  const t = useT();
  if (!tally || (!tally.crit && !tally.warn)) return <St level="ok">{t('noAlerts')}</St>;
  return (
    <span className="row-gap">
      {tally.crit > 0 && <St level="crit">{t('nCrit', { n: tally.crit })}</St>}
      {tally.warn > 0 && <St level="warn">{t('nWarn', { n: tally.warn })}</St>}
    </span>
  );
}

export function CertSummary({ p }: { p: Person }) {
  const t = useT();
  if (!p.certs.length) return <St level="warn">{t('certsNone')}</St>;
  const s = p.certs.map((c) => certStatus(c));
  const expired = s.filter((x) => x.days !== null && x.days < 0).length;
  const soon = s.filter((x) => x.level !== 'ok' && !(x.days !== null && x.days < 0)).length;
  if (expired) return <St level="crit">{t('nExpired', { n: expired })}</St>;
  if (soon) return <St level="warn">{t('nSoon', { n: soon })}</St>;
  return <St level="ok">{t('nValid', { n: p.certs.length })}</St>;
}

export function SpanBadge({ n }: { n: number }) {
  const t = useT();
  const lvl = spanLevel(n);
  return <St level={lvl}>{lvl === 'crit' ? t('spanCrit') : lvl === 'warn' ? t('spanWarn') : n < 6 ? t('spanSmall') : t('spanOk')}</St>;
}

export function BuildingDot({ color, building }: { color: string; building: string }) {
  const t = useT();
  return (
    <span className="bdot">
      <i style={{ background: color }} />
      {building ? `${t('bldg')} ${building}` : t('noBuilding')}
    </span>
  );
}
