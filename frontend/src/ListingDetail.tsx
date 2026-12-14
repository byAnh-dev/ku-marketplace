/*
 * ListingDetail.tsx | KU Marketplace | EECS 581
 * Purpose: Show a listing with its current seller identity and available actions.
 * Inputs: Listing ID, viewer session and navigation callbacks.
 * Outputs: Details, seller profile and buyer controls.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ApiError, detail, Listing, ownedListing, photoURL } from './api';
import { MakeOffer, ReportListing } from './ListingActions';
import { ListingOffers, OfferLoadError, type SellerOffers } from './OffersScreen';
import { postedLabel } from './dates';
import { Conversation, inbox } from './messaging';
import { Action, asMoney, colors, fonts, Icon, paymentNotice, u } from './MarketUI';
import { MarketplaceStateScreen } from './MarketplaceStateScreen';
import { ProfileAvatar } from './ProfileAvatar';
import { SellerIdentity } from './SellerIdentity';
import { SellerReviews } from './SellerReviews';
import { ShareListing } from './ListingLinks';

type Props = {
  id: string;
  back: () => void;
  ownerToken?: string;
  token?: string;
  onExpired: () => void;
  contact: (listing: Listing, thread?: Conversation) => void;
  own: boolean;
  offers: SellerOffers;
  saving: boolean;
  saveError: string;
  saved: boolean;
  toggle: () => void;
};
export function ListingDetail({ id, back, ownerToken, token, onExpired, contact, own, offers, saving, saveError, saved, toggle }: Props) {
  const [row, setRow] = useState<{ listing: Listing; status?: string }>(),
    [attempt, retry] = useState(0),
    [failure, fail] = useState<number>(),
    [index, setIndex] = useState(0),
    [zoom, setZoom] = useState(false);
  const [contactError, setContactError] = useState(''),
    [checking, setChecking] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const request = useRef<AbortController | null>(null);
  // Reset the gallery when the listing changes. Owner reads also return the edit revision.
  useEffect(() => {
    const a = new AbortController();
    setRow(undefined);
    fail(undefined);
    setIndex(0);
    (ownerToken ? ownedListing(id, ownerToken, a.signal) : detail(id, a.signal).then((listing) => ({ listing })))
      .then((v) => {
        if (!a.signal.aborted) setRow(v);
      })
      .catch((e) => {
        if (a.signal.aborted) return;
        if (e instanceof ApiError && e.status === 401) {
          onExpired();
          return;
        }
        fail(e instanceof ApiError ? e.status : 500);
      });
    return () => {
      a.abort();
      request.current?.abort();
      request.current = null;
    };
  }, [id, ownerToken, attempt, onExpired]);
  async function messageSeller(listing: Listing) {
    if (!token) {
      contact(listing);
      return;
    }
    if (request.current) return;
    const a = new AbortController();
    request.current = a;
    setChecking(true);
    setContactError('');
    try {
      // Reuse the existing buyer thread and prevent sellers from contacting themselves.
      const threads = await inbox(token, a.signal);
      if (a.signal.aborted) return;
      const existing = threads.find((t) => t.listingId === id);
      if (existing && !existing.isBuyer) setContactError('This is your listing. Open Messages to reply to buyers.');
      else contact(listing, existing);
    } catch (e) {
      if (!a.signal.aborted) {
        if (e instanceof ApiError && e.status === 401) onExpired();
        else setContactError(e instanceof Error ? e.message : 'Could not open messages.');
      }
    } finally {
      if (!a.signal.aborted) {
        request.current = null;
        setChecking(false);
      }
    }
  }
  if (failure === 403) return <MarketplaceStateScreen kind="ownershipDenied" onAction={back} />;
  if (failure && failure !== 404) return <MarketplaceStateScreen kind="error" onAction={() => retry((v) => v + 1)} />;
  const item = row?.listing;
  const active = !ownerToken || row?.status === 'active';
  const original = item?.originalPriceCents;
  const longDescription = item && (item.description.length > 180 || item.description.split('\n').length > 4);
  const photos = item?.photoURLs ?? [];
  const backLabel = ownerToken ? 'Back to my listings' : 'Back to marketplace';
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.page}>
      <View style={u.between}>
        <Pressable accessibilityRole="button" accessibilityLabel={backLabel} onPress={back} style={s.control}>
          <Icon name="Back" />
        </Pressable>
        <View style={u.row}>
          {item && !ownerToken && !own && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={(saved ? 'Unsave ' : 'Save ') + item.title}
              disabled={saving}
              onPress={toggle}
              style={s.control}
            >
              <Icon name="Saved" color={saved ? colors.blue : colors.muted} />
            </Pressable>
          )}
          {item && active && <ShareListing id={item.id} title={item.title} />}
        </View>
      </View>
      {!!saveError && <Text accessibilityRole="alert" style={u.error}>{saveError}</Text>}
      {failure === 404 ? (
        <Text style={u.body}>This listing is unavailable. It may have sold or been removed.</Text>
      ) : !item ? (
        <ActivityIndicator accessibilityLabel="Loading listing" />
      ) : (
        <>
          <View style={s.hero}>
            {photos[index] ? (
              <Pressable
                style={u.fill}
                accessibilityRole="button"
                accessibilityLabel="Zoom listing photo"
                onPress={() => setZoom(true)}
              >
                {Platform.OS === 'web' ? <img className="listing-photo" alt="Listing photo" src={photoURL(photos[index])} /> :
                  <Image resizeMode="contain" accessibilityLabel="Listing photo" source={{ uri: photoURL(photos[index]) }} style={s.image} />}
              </Pressable>
            ) : (
              <View style={s.empty}>
                <Icon name="Box" size={44} />
                <Text style={u.small}>No photo</Text>
              </View>
            )}
          </View>
          {photos.length > 1 && (
            <View style={s.dots}>
              {photos.map((_, i) => (
                <Pressable
                  key={i}
                  accessibilityRole="button"
                  accessibilityLabel={'Photo ' + (i + 1)}
                  accessibilityState={{ selected: index === i }}
                  onPress={() => setIndex(i)}
                  style={[s.dot, i === index && s.activeDot]}
                />
              ))}
            </View>
          )}
          <View style={u.between}>
            <Text accessibilityRole="header" style={[u.heading, { flex: 1 }]}>
              {item.title}
            </Text>
            <Text style={s.pill}>{'Status: ' + (row?.status ?? 'Active')}</Text>
          </View>
          <View style={[u.wrap, { alignItems: 'center' }]}>
            <Text style={s.price}>{asMoney(item.priceCents)}</Text>
            {original != null && original > item.priceCents && <>
              <Text style={[u.body, s.original]} accessibilityLabel={'Original price ' + asMoney(original)}>{asMoney(original)}</Text>
              <Text style={[s.pill, s.discount]}>{discountLabel(original, item.priceCents)}</Text>
            </>}
          </View>
          {(ownerToken || own) && (!row?.status || row.status === 'active') && <>
            <OfferLoadError offers={offers} />
            <ListingOffers listing={item} offers={offers} />
          </>}
          <View style={u.wrap}>
            <Text style={s.pill}>{item.category}</Text>
            <Text style={s.pill}>Condition: {item.condition}</Text>
            {!!item.postedAt && <Text style={s.pill}>{postedLabel(item.postedAt)}</Text>}
          </View>
          <View style={u.card}>
            <Text style={u.title}>Description</Text>
            <Text style={u.body} numberOfLines={longDescription && !expanded ? 4 : undefined}>{item.description}</Text>
            {longDescription && <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
              onPress={() => setExpanded(value => !value)} style={{ paddingVertical: 8 }}>
              <Text style={{ color: colors.blue, fontFamily: fonts.bold }}>{expanded ? 'Show less' : 'Read more'}</Text>
            </Pressable>}
            {!!item.featureTags?.length && <View style={u.wrap}>
              {item.featureTags.map(tag => <Text key={tag} style={[s.pill, s.feature]}>{tag}</Text>)}
            </View>}
          </View>
          <View style={[u.card, s.safety]}>
            <View style={u.row}>
              <Icon name="Shield" color={colors.blue} />
              <Text style={u.title}>Campus safety</Text>
            </View>
            <Text style={u.body}>Pickup: {item.pickupArea}</Text>
            <Text style={u.small}>{paymentNotice}</Text>
          </View>
          <View style={u.card}>
            <View style={u.row}>
              <ProfileAvatar name={item.sellerDisplayName} avatarURL={item.sellerAvatarURL} size={56} />
              <View style={s.sellerIdentity}>
                <Text style={u.small}>Seller</Text>
                <Text style={u.title}>{item.sellerDisplayName}</Text>
              </View>
            </View>
            {active && <SellerIdentity listingId={item.id} />}
            {active && <SellerReviews listingId={item.id} />}
            {!ownerToken && !own && token && <MakeOffer listing={item} token={token} onSessionExpired={onExpired} openThread={offers.openThread} />}
            {!ownerToken && !own && (
              <Action
                kind="primary"
                label={token ? 'Message seller' : 'Log in to message seller'}
                onPress={() => messageSeller(item)}
                disabled={checking}
              />
            )}
          </View>
          {!ownerToken && !own && token && (
            <View style={u.card}>
              <ReportListing listing={item} token={token} onSessionExpired={onExpired} />
            </View>
          )}
          {!!contactError && (
            <Text accessibilityRole="alert" style={u.error}>
              {contactError}
            </Text>
          )}
        </>
      )}
      {zoom && !!photos[index] && (
        <Modal visible onRequestClose={() => setZoom(false)}>
          <View style={[u.fill, { backgroundColor: '#111', justifyContent: 'center' }]}>
            <Image
              resizeMode="contain"
              style={{ width: '100%', height: '80%' }}
              source={{ uri: photoURL(photos[index]) }}
            />
            <Action label="Close photo" onPress={() => setZoom(false)} />
          </View>
        </Modal>
      )}
    </ScrollView>
  );
}
// Rounding must never advertise a paid item as completely free.
export function discountLabel(original: number, current: number) {
  const percent = Math.round(100 * (original - current) / original);
  if (percent === 100 && current > 0) return '>99% off';
  return percent ? percent + '% off' : '<1% off';
}

const s = StyleSheet.create({
  page: { paddingHorizontal: 26, paddingTop: 50, paddingBottom: 24, gap: 14 },
  hero: { width: '100%', aspectRatio: 1.055, borderRadius: 20, overflow: 'hidden', backgroundColor: '#f0f3f7' },
  image: { width: '100%', height: '100%' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  control: {
    height: 44,
    width: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
    backgroundColor: '#f2f5f9',
  },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 7 },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#cdd4df' },
  activeDot: { width: 24, backgroundColor: colors.blue },
  price: { fontSize: 26, fontFamily: fonts.bold, color: colors.blue },
  original: { color: colors.muted, textDecorationLine: 'line-through' },
  discount: { backgroundColor: '#e1f6ec', color: '#116442' },
  feature: { backgroundColor: '#f2f5f9', color: colors.ink },
  pill: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    backgroundColor: colors.pale,
    color: colors.blue,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    overflow: 'hidden',
  },
  safety: { backgroundColor: '#f3f7fe' },
  sellerIdentity: { flex: 1, gap: 3 },
});
