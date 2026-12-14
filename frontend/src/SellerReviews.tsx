/*
 * SellerReviews.tsx | KU Marketplace | EECS 581
 * Purpose: Display feedback for a listing’s seller.
 * Inputs: Listing identifier and review response.
 * Outputs: Ratings, comments and loading states.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { apiBase } from './api';
import { Action, colors, u } from './MarketUI';

type Summary = {
  confirmedMeetups: number;
  reviewCount: number;
  averageRating?: number;
  reviews: { rating: number; comment?: string }[];
};

export function SellerReviews({ listingId }: { listingId: string }) {
  return <ReviewList key={listingId} listingId={listingId} />;
}

function ReviewList({ listingId }: { listingId: string }) {
  const [summary, setSummary] = useState<Summary>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    const load = async () => {
      try {
        const response = await fetch(apiBase + '/api/v1/listings/' + encodeURIComponent(listingId) + '/seller-reviews',
          { signal: controller.signal, headers: { 'Cache-Control': 'no-cache' } });
        // An unavailable summary should leave the rest of the listing usable.
        if (response.status === 404) return;
        if (!response.ok) throw new Error();
        const data: Summary = await response.json();
        // Check counts and ratings before presenting them as evidence of past pickups.
        if (!Number.isInteger(data.confirmedMeetups) || data.confirmedMeetups < 0 ||
            !Number.isInteger(data.reviewCount) || data.reviewCount > data.confirmedMeetups ||
            !Array.isArray(data.reviews) || data.reviews.length > data.reviewCount ||
            data.reviews.some(r => !Number.isInteger(r.rating) || r.rating < 1 || r.rating > 5 ||
              (r.comment != null && typeof r.comment !== 'string')) ||
            (data.reviewCount > 0 && !(typeof data.averageRating === 'number' && data.averageRating >= 1 && data.averageRating <= 5))) {
          throw new Error();
        }
        if (!controller.signal.aborted) setSummary(data);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    };
    void load();
    return () => controller.abort();
  }, [listingId, attempt]);

  if (error) return <View style={u.between}>
    <Text style={u.small}>Reviews unavailable</Text>
    <Action label="Retry seller reviews" title="Retry" kind="quiet" onPress={() => setAttempt(n => n + 1)} />
  </View>;
  if (!summary) return null;
  const { confirmedMeetups, reviewCount, averageRating, reviews } = summary;
  return <View style={s.group}>
    <View style={u.wrap}>
      <Text style={u.label}>{reviewCount ?
        '★ ' + averageRating?.toFixed(1) + ' · ' + reviewCount + (reviewCount === 1 ? ' review' : ' reviews') :
        'No reviews yet'}</Text>
      <Text style={u.small}>{confirmedMeetups + (confirmedMeetups === 1 ? ' confirmed meetup' : ' confirmed meetups')}</Text>
    </View>
    {(expanded ? reviews : reviews.slice(0, 1)).map(({ rating, comment }, i) =>
      <View style={s.review} key={i}>
        <Text style={s.rating} accessibilityLabel={rating + ' out of 5 stars'}>
          {'★'.repeat(rating) + '☆'.repeat(5 - rating)}
        </Text>
        {!!comment && <Text style={u.body}>{comment}</Text>}
      </View>)}
    {reviews.length > 1 && <Action kind="quiet" onPress={() => setExpanded(v => !v)}
      label={expanded ? 'Show fewer reviews' : 'Show ' + reviews.length + ' recent reviews'} />}
  </View>;
}

const s = StyleSheet.create({
  group: { gap: 7 },
  review: { gap: 3, padding: 11, borderRadius: 12, backgroundColor: '#f5f8fd' },
  rating: { color: colors.blue, fontSize: 15, letterSpacing: 1 },
});
