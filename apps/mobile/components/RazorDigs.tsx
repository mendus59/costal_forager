import { digPeriod, type RazorClamBeach, type RazorDigDay } from '@costal-forager/core';
import { StyleSheet, Text as RNText, View as RNView } from 'react-native';

import { fmtFt, fmtTime, relativeDay } from '@/lib/format';
import { Text, View } from './Themed';

const STATUS = {
  approved: { bg: '#1b7f4c', fg: '#ffffff', label: 'Approved' },
  tentative: { bg: '#d39b1c', fg: '#1d1400', label: 'Tentative' },
  cancelled: { bg: '#7b8a90', fg: '#ffffff', label: 'Cancelled' },
} as const;

export function DigStatusBadge({ status }: { status: RazorDigDay['status'] }) {
  const c = STATUS[status];
  return (
    <RNView style={[styles.badge, { backgroundColor: c.bg }]}>
      <RNText style={[styles.badgeText, { color: c.fg }]}>{c.label}</RNText>
    </RNView>
  );
}

/** One dig date, possibly at several razor clam beaches. */
export interface DigLine {
  date: string;
  status: RazorDigDay['status'];
  lowAt: string | null;
  lowTideFt: number | null;
  beaches?: RazorClamBeach[];
}

/** Group per-beach digs into one line per date and status, in date order. */
export function groupDigs(digs: readonly RazorDigDay[]): DigLine[] {
  const byKey = new Map<string, DigLine>();
  for (const d of digs) {
    if (d.status === 'cancelled') continue;
    const key = `${d.date}|${d.status}`;
    const line = byKey.get(key);
    if (line) {
      if (!line.beaches!.includes(d.beach)) line.beaches!.push(d.beach);
      line.lowAt ??= d.lowAt;
      line.lowTideFt ??= d.lowTideFt;
    } else {
      byKey.set(key, { date: d.date, status: d.status, lowAt: d.lowAt, lowTideFt: d.lowTideFt, beaches: [d.beach] });
    }
  }
  return [...byKey.values()].sort((a, b) => a.date.localeCompare(b.date) || a.status.localeCompare(b.status));
}

function detail(d: DigLine): string {
  const parts: string[] = [];
  if (d.lowAt) parts.push(`${digPeriod(d.lowAt)} dig`, `low ${fmtTime(new Date(d.lowAt))}`);
  if (d.lowTideFt != null) parts.push(fmtFt(d.lowTideFt));
  return parts.join(' · ');
}

export function RazorDigList({ digs, today, showBeaches }: { digs: DigLine[]; today: string; showBeaches?: boolean }) {
  return (
    <View style={styles.list}>
      {digs.filter((d) => d.date >= today).map((d) => (
        <View key={`${d.date}|${d.status}`} style={styles.row}>
          <View style={styles.main}>
            <Text style={styles.day}>{relativeDay(d.date, today)}</Text>
            <Text muted style={styles.detail}>
              {detail(d)}
            </Text>
            {showBeaches && d.beaches?.length ? <Text style={styles.detail}>{d.beaches.join(', ')}</Text> : null}
          </View>
          <DigStatusBadge status={d.status} />
        </View>
      ))}
    </View>
  );
}

export const DIG_RULES =
  'Razor clams open only on WDFW-approved digs: PM digs noon to midnight, AM digs midnight to noon. Tentative digs wait on toxin tests, which WDFW usually finishes a week or less ahead. Best digging is 1 to 2 hours before low tide.';

const styles = StyleSheet.create({
  list: { marginTop: 6, backgroundColor: 'transparent' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 6, gap: 8, backgroundColor: 'transparent' },
  main: { flexShrink: 1, backgroundColor: 'transparent' },
  day: { fontSize: 15, fontWeight: '600' },
  detail: { fontSize: 13, marginTop: 1 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  badgeText: { fontSize: 12, fontWeight: '700' },
});
