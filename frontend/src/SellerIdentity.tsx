/*
 * SellerIdentity.tsx | KU Marketplace | EECS 581
 * Purpose: Validate and display public seller information.
 * Inputs: Seller summary or account session.
 * Outputs: Verification and response statistics.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ApiError, apiBase, authenticatedRequest } from './api';
import type { ListingDetails, Session } from './auth';
import { colors, Icon, u } from './MarketUI';

type Identity = ListingDetails & {
  verifiedKUEmail: boolean;
  joinedMonth?: string;
  responseRate?: number;
  averageResponseSeconds?: number;
};

// Validate optional statistics before formatting. An unanswered inquiry has no first-reply duration.
function checkedIdentity(data: unknown): Identity {
  const info = data as Identity | null;
  const rate = info?.responseRate;
  const seconds = info?.averageResponseSeconds;
  if (!info || typeof info.verifiedKUEmail !== 'boolean' ||
      (info.school != null && typeof info.school !== 'string') ||
      (info.expectedGraduationYear != null && (typeof info.expectedGraduationYear !== 'string' || !/^\d{4}$/.test(info.expectedGraduationYear))) ||
      (info.joinedMonth != null && (typeof info.joinedMonth !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(info.joinedMonth))) ||
      (rate != null && (!Number.isFinite(rate) || rate < 0 || rate > 100)) ||
      (seconds != null && (!Number.isFinite(seconds) || seconds < 0)) ||
      ((rate != null && rate > 0) !== (seconds != null))) {
    throw new Error('Invalid seller details.');
  }
  return info;
}

// A seller can preview their own summary without publishing an active listing.
async function loadIdentity(path: string, signal: AbortSignal, token?: string) {
  if (token) return checkedIdentity(await authenticatedRequest(path, token, undefined, signal));
  const response = await fetch(apiBase + '/api/v1/' + path, { headers: { 'Cache-Control': 'no-cache' }, signal });
  if (!response.ok) throw new ApiError(response.status, 'Seller details are unavailable.');
  return checkedIdentity(await response.json());
}

function duration(seconds: number) {
  if (seconds < 60) return 'Under 1 min';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return minutes + ' min';
  if (minutes < 1440) return Math.floor(minutes / 60) + ' hr' + (minutes % 60 ? ' ' + minutes % 60 + ' min' : '');
  const days = Math.round(minutes / 144) / 10;
  return days + (days === 1 ? ' day' : ' days');
}

function membership(joinedMonth: string) {
  const start = new Date(joinedMonth + '-01T00:00:00Z');
  const month = start.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const now = new Date();
  const months = 12 * (now.getUTCFullYear() - start.getUTCFullYear()) + now.getUTCMonth() - start.getUTCMonth();
  if (months < 1) return 'Joined ' + month;
  const years = Math.floor(months / 12);
  const age = years ? years + (years === 1 ? ' year' : ' years') : months + (months === 1 ? ' month' : ' months');
  return 'Joined ' + month + ' · ' + age + ' ago';
}

function Summary({ path, session, onExpired }: { path: string; session?: Session; onExpired?: () => void }) {
  const [info, setInfo] = useState<Identity | null>();
  const token = session?.token;
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => { controller.abort(); setInfo(null); }, 15000);
    loadIdentity(path, controller.signal, token).then(value => {
      if (!controller.signal.aborted) setInfo(value);
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) onExpired?.();
      else if (!session && error instanceof ApiError && error.status === 404) setInfo({ verifiedKUEmail: false });
      else setInfo(null);
    }).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [path, token, onExpired]);

  const details = info ?? session?.user;
  const month = info?.joinedMonth && membership(info.joinedMonth);
  const rate = info?.responseRate;
  return (
    <View style={{ gap: 8 }}>
      {(info?.verifiedKUEmail || !!month) && (
        <View style={[u.wrap, { alignItems: 'center' }]}>
          {info?.verifiedKUEmail && (
            <View style={[u.row, s.verified]}>
              <Icon name="Shield" size={15} color={colors.blue} />
              <Text style={[u.small, { color: colors.blue }]}>Verified KU email</Text>
            </View>
          )}
          {!!month && <Text style={u.small}>{month}</Text>}
        </View>
      )}
      {!!details?.school && <Text style={u.body}>{details.school}</Text>}
      {!!details?.expectedGraduationYear && <Text style={u.small}>Expected graduation · {details.expectedGraduationYear}</Text>}
      {info === undefined ? <Text style={u.small}>Loading seller details…</Text> :
        info === null ? <Text style={u.small}>Seller stats are unavailable.</Text> :
        rate == null ? <Text style={u.small}>Response stats will appear after the first buyer inquiry.</Text> :
        <View style={[u.wrap, s.stats]}>
          <View style={s.metric}>
            <Text style={u.label}>{rate > 0 && rate < 1 ? '<1' : rate > 99 && rate < 100 ? '>99' : Math.round(rate)}%</Text>
            <Text style={u.small}>Response rate</Text>
          </View>
          <View style={s.metric}>
            <Text style={u.label}>{info.averageResponseSeconds == null ? 'No replies yet' : duration(info.averageResponseSeconds)}</Text>
            <Text style={u.small}>Average first reply</Text>
          </View>
        </View>}
    </View>
  );
}

export function SellerIdentity({ listingId }: { listingId: string }) {
  return <Summary key={listingId} path={'listings/' + encodeURIComponent(listingId) + '/seller-identity'} />;
}

export function OwnSellerIdentity({ session, onExpired }: { session: Session; onExpired: () => void }) {
  return <Summary key={session.user.id} path="me/seller-identity" session={session} onExpired={onExpired} />;
}

const s = StyleSheet.create({
  verified: { backgroundColor: colors.pale, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 12, gap: 4 },
  stats: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 10 },
  metric: { flexGrow: 1, flexBasis: 115, gap: 2 },
});
