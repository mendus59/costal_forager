import { getSpecies, localDateKey, nextGoodBeachDays, type BeachDay } from '@costal-forager/core';
import { useMemo } from 'react';
import { ActivityIndicator, StyleSheet } from 'react-native';

import { toContext, type Beach } from '@/lib/data';
import { relativeDay } from '@/lib/format';
import { useBeachTides } from '@/lib/hooks';
import { speciesForBeach } from '@/lib/species';
import { useUser } from '@/lib/store';
import { DayScoreLine } from './DayScoreLine';
import { Text, View } from './Themed';

/** How far ahead to look: the tide cache holds about a year. */
export const SEARCH_DAYS = 365;

/**
 * The next good foraging day at a beach for the user's species, hours, days
 * and best seasons, with the DOH status and WDFW season projected forward.
 * `loading` is true until the beach's tides are in.
 */
export function useNextGoodDay(beach: Beach | null | undefined): {
  day: BeachDay | null;
  loading: boolean;
  noSpecies: boolean;
  error: string | null;
} {
  const { favoriteSpecies, prefs } = useUser();
  const tides = useBeachTides(beach);
  const species = useMemo(() => (beach ? speciesForBeach(beach, favoriteSpecies) : []), [beach, favoriteSpecies]);
  const day = useMemo(() => {
    const ctx = beach ? toContext(beach) : null;
    if (!ctx || !tides.data || !species.length) return null;
    const now = new Date();
    const today = localDateKey(now);
    return nextGoodBeachDays(species, ctx, tides.data.tides, prefs, { fromKey: today, days: SEARCH_DAYS, now })[0] ?? null;
  }, [beach, tides.data, species, prefs]);
  return {
    day,
    loading: !tides.data && tides.loading,
    noSpecies: !!beach && species.length === 0,
    error: tides.data ? null : tides.error,
  };
}

const speciesList = (day: BeachDay) => day.picks.map((p) => getSpecies(p.speciesId).plural).join(', ');

/** One line for lists: "Next good day: Sat, Dec 13 · Oysters, Manila clams". */
export function NextGoodDayLine({ beach }: { beach: Beach }) {
  const { day, loading, noSpecies, error } = useNextGoodDay(beach);
  const today = localDateKey(new Date());
  let text: string;
  if (noSpecies) text = 'None of your species live here';
  else if (loading) text = 'Finding the next good day…';
  else if (error) text = 'Tides unavailable';
  else if (!day) text = 'No good day in the next year with your settings';
  else text = `Next good day: ${relativeDay(day.date, today)} · ${speciesList(day)}${day.outsideBestSeason ? ' (off-season)' : ''}`;
  return (
    <Text muted={!day} style={[styles.line, day && styles.lineGood]} numberOfLines={2}>
      {text}
    </Text>
  );
}

/** The headline card section on a beach page. */
export function NextGoodDayCard({ beach }: { beach: Beach }) {
  const { day, loading, noSpecies, error } = useNextGoodDay(beach);
  const today = localDateKey(new Date());
  return (
    <View card>
      <Text style={styles.h2}>Next good foraging day</Text>
      <Text muted style={styles.help}>
        For your species, hours and days, in each species' best season, with the WDFW season and today's DOH status
        carried forward.
      </Text>
      {loading && <ActivityIndicator style={{ marginVertical: 8 }} />}
      {noSpecies && <Text muted style={styles.help}>None of your species live on this kind of beach. Add some in Settings.</Text>}
      {error && <Text muted style={styles.help}>Tides unavailable: {error}</Text>}
      {!loading && !noSpecies && !error && !day && (
        <Text style={styles.big}>No good day in the next year with your settings</Text>
      )}
      {day && (
        <>
          <Text style={styles.big}>{relativeDay(day.date, today)}</Text>
          {day.outsideBestSeason && (
            <Text muted style={styles.help}>
              Nothing in the best season within a year, so this is the next good day outside it.
            </Text>
          )}
          {day.picks.map((s) => (
            <DayScoreLine key={s.speciesId} score={s} />
          ))}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  h2: { fontSize: 18, fontWeight: '700', marginBottom: 4 },
  big: { fontSize: 20, fontWeight: '700', marginTop: 8 },
  help: { fontSize: 12, marginTop: 4 },
  line: { fontSize: 12, marginTop: 6 },
  lineGood: { fontWeight: '600' },
});
